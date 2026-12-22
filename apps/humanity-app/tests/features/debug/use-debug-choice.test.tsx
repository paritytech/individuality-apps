// @vitest-environment jsdom
// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/** A debug scenario is a standing and the choice that goes with it: while
 *  one is picked the home reads the scenario's choice, an act from the home
 *  moves the simulated choice and writes nothing, and another scenario starts
 *  from its own choice again. */
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ scenario: null as string | null, listeners: new Set<() => void>() }));

vi.mock("@humanity/shared/config/debug-panel.ts", () => ({ DEBUG_PANEL: true }));
vi.mock("@features/debug/debug-store.ts", async () => {
  const { useSyncExternalStore } = await import("react");
  return {
    useDebugStore: <T,>(select: (state: { scenario: string | null }) => T) =>
      useSyncExternalStore(
        (listener: () => void) => {
          mocks.listeners.add(listener);
          return () => mocks.listeners.delete(listener);
        },
        () => select({ scenario: mocks.scenario }),
      ),
  };
});

import type { ParticipationControl } from "@features/card/hooks/use-participation.ts";
import { DEBUG_SCENARIOS, scenarioChoice } from "@features/debug/debug-scenarios.ts";
import { useDebugChoice } from "@features/debug/use-debug-choice.ts";
import { TAKING_PART } from "../../support/card-states.ts";

function pick(scenario: string | null) {
  act(() => {
    mocks.scenario = scenario;
    for (const listener of mocks.listeners) listener();
  });
}

const stored = vi.fn();
const control: ParticipationControl = { standing: TAKING_PART, act: stored, acting: true, error: "We couldn\u2019t save that. Try again." };

beforeEach(() => {
  mocks.scenario = null;
  stored.mockReset();
});
afterEach(cleanup);

describe("useDebugChoice", () => {
  it("hands the stored choice through while the card is read from the chain", () => {
    const { result } = renderHook(() => useDebugChoice(control));
    expect(result.current).toBe(control);
  });

  it.each(DEBUG_SCENARIOS.map(({ id }) => id))("reads the choice of %s while it is picked", (id) => {
    mocks.scenario = id;
    const { result } = renderHook(() => useDebugChoice(control));
    expect(result.current.standing).toEqual(scenarioChoice(id));
    // The simulated choice is never saving, and never failed to save.
    expect(result.current).toMatchObject({ acting: false, error: null });
  });

  it("moves the simulated choice on an act, and writes nothing", () => {
    mocks.scenario = "at-risk-skipping";
    const { result } = renderHook(() => useDebugChoice(control));
    expect(result.current.standing).toEqual({ state: "skipping" });

    act(() => void result.current.act("take-part"));
    expect(result.current.standing).toEqual({ state: "taking-part", game: "none" });
    act(() => void result.current.act("opt-out"));
    expect(result.current.standing).toEqual({ state: "opted-out" });
    act(() => void result.current.act({ skip: 44 }));
    expect(result.current.standing).toEqual({ state: "skipping" });
    expect(stored).not.toHaveBeenCalled();
  });

  it("starts from the next scenario's own choice, whatever was acted in the one before", () => {
    mocks.scenario = "member";
    const { result } = renderHook(() => useDebugChoice(control));
    act(() => void result.current.act("opt-out"));
    expect(result.current.standing).toEqual({ state: "opted-out" });

    pick("member-skipping");
    expect(result.current.standing).toEqual(scenarioChoice("member-skipping"));
    pick("at-risk");
    expect(result.current.standing).toEqual(scenarioChoice("at-risk"));
  });

  it("goes back to the stored choice, and its acts, when the panel reads from the chain again", () => {
    mocks.scenario = "member-opted-out";
    const { result } = renderHook(() => useDebugChoice(control));
    expect(result.current.standing).toEqual({ state: "opted-out" });

    pick(null);
    expect(result.current).toBe(control);
    void result.current.act("take-part");
    expect(stored).toHaveBeenCalledWith("take-part");
  });
});
