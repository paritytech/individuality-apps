// @vitest-environment jsdom
// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/** The card read holds no choice and no seat path; the home derives the
 *  standing again with both. The choice moves the seat between playing and
 *  sitting out, and the seat path, read only for a seat that is out of the
 *  games, says whether this account can take a seat again. */
import { createElement, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ readSeatPath: vi.fn() }));
vi.mock("@features/card/chain/seat-path-read.ts", () => ({ readSeatPath: mocks.readSeatPath }));

import { useHomeCardState } from "@features/card/hooks/use-home-card-state.ts";
import type { ResolvedHumanityCard } from "@humanity/shared/card/humanity-card-data.ts";
import {
  AT,
  cardOf,
  CHOICE_UNKNOWN,
  NO_CHOICE,
  OPTED_OUT,
  OUT,
  read,
  REMOVABLE,
  SKIPPING,
  TAKING_PART,
} from "../../../support/card-states.ts";

let client: QueryClient;
const wrapper = ({ children }: { children: ReactNode }) => createElement(QueryClientProvider, { client }, children);
const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  mocks.readSeatPath.mockReset();
  mocks.readSeatPath.mockResolvedValue(null);
  // The removal clock runs from the read's own block.
  vi.spyOn(Date, "now").mockReturnValue(AT.timestampMs);
});
afterEach(() => {
  cleanup();
  client.clear();
  vi.restoreAllMocks();
});

describe("useHomeCardState", () => {
  it("seats the player by their choice, where the card read's own state has none to go by", () => {
    const card = cardOf(read.member());
    expect(card.state).toMatchObject({ seat: "sitting-out", why: "choice-unread" });
    const { result, rerender } = renderHook(({ choice }) => useHomeCardState(card, choice), {
      wrapper,
      initialProps: { choice: TAKING_PART },
    });
    expect(result.current).toMatchObject({ stage: "member", seat: "playing" });
    rerender({ choice: SKIPPING });
    expect(result.current).toMatchObject({ seat: "sitting-out", why: "skipping" });
    rerender({ choice: OPTED_OUT });
    expect(result.current).toMatchObject({ seat: "sitting-out", why: "opted-out" });
    // No act on record on a seat in Game.Players: the seat takes part (the participation's `seated`).
    rerender({ choice: NO_CHOICE });
    expect(result.current).toMatchObject({ seat: "playing" });
    rerender({ choice: CHOICE_UNKNOWN });
    expect(result.current).toMatchObject({ seat: "sitting-out", why: "choice-unread" });
  });

  it("keeps the same state object while neither the card nor what the choice says changes", () => {
    const card = cardOf(read.atRisk());
    const { result, rerender } = renderHook(({ choice }) => useHomeCardState(card, choice), {
      wrapper,
      initialProps: { choice: { ...TAKING_PART } },
    });
    const first = result.current;
    // The hook that reads the choice hands back a new object on every render.
    rerender({ choice: { ...TAKING_PART } });
    expect(result.current).toBe(first);
  });

  it("never reads the seat path for a seat among the players, or for none", async () => {
    for (const card of [cardOf(read.member()), cardOf(read.suspended()), cardOf(read.fresh()), cardOf(read.removed())]) {
      renderHook(() => useHomeCardState(card, TAKING_PART), { wrapper });
    }
    await settle();
    expect(mocks.readSeatPath).not.toHaveBeenCalled();
  });

  it.each([
    ["free", "open"],
    ["returning", "open"],
    // every route the SDK names is a way back; only an account it rules out has none
    ["deposit", "open"],
    ["unfunded", "open"],
    ["ineligible", "closed"],
  ] as const)("reads the seat path for a seat that is out: %s is a way back that is %s", async (path, comeBack) => {
    mocks.readSeatPath.mockResolvedValue(path);
    const card = cardOf(read.member({ row: { score: 0 }, seat: OUT }));
    const { result } = renderHook(() => useHomeCardState(card, TAKING_PART), { wrapper });
    // Unread, the standing claims nothing either way.
    expect(result.current).toMatchObject({ stage: "member", seat: "out", comeBack: null });
    await waitFor(() => expect(result.current).toMatchObject({ seat: "out", comeBack }));
    expect(mocks.readSeatPath).toHaveBeenCalledWith(card.playerIdentities.accountAddress);
  });

  it("reads it for a candidate and a suspended member who are out, and for a seat that can be removed", async () => {
    mocks.readSeatPath.mockResolvedValue("ineligible");
    const cards = [
      cardOf(read.candidate({ row: { score: 0 }, seat: OUT })),
      cardOf(read.suspended({ row: { score: 10 }, seat: OUT })),
      cardOf(read.member({ row: { score: 0 }, seat: REMOVABLE })),
    ];
    for (const card of cards) {
      const { result, unmount } = renderHook(() => useHomeCardState(card, TAKING_PART), { wrapper });
      await waitFor(() => expect(result.current).toMatchObject({ comeBack: "closed" }));
      unmount();
    }
    expect(cards.map((card) => card.state.stage)).toEqual(["candidate", "suspended", "member"]);
  });

  it("claims nothing when the seat path cannot be read", async () => {
    const card = cardOf(read.member({ row: { score: 0 }, seat: OUT }));
    const { result } = renderHook(() => useHomeCardState(card, TAKING_PART), { wrapper });
    await waitFor(() => expect(mocks.readSeatPath).toHaveBeenCalledTimes(1));
    await settle();
    expect(result.current).toMatchObject({ seat: "out", comeBack: null });
  });

  it("asks nothing of the host on a page that is not live", async () => {
    const card = cardOf(read.member({ row: { score: 0 }, seat: OUT }));
    const { result } = renderHook(() => useHomeCardState(card, TAKING_PART, false), { wrapper });
    await settle();
    expect(mocks.readSeatPath).not.toHaveBeenCalled();
    expect(result.current).toMatchObject({ seat: "out", comeBack: null });
  });

  it("turns a seat that is out into one that can be removed as the clock passes the delay", () => {
    const card = cardOf(read.member({ row: { score: 0 }, seat: OUT }));
    expect(renderHook(() => useHomeCardState(card, TAKING_PART, false), { wrapper }).result.current).toMatchObject({ seat: "out" });
    // 900 blocks of six seconds remain; one more than that has passed.
    vi.spyOn(Date, "now").mockReturnValue(AT.timestampMs + 901 * 6_000);
    const later = cardOf(read.member({ row: { score: 0 }, seat: OUT, tenureGames: 4 }));
    expect(renderHook(() => useHomeCardState(later, TAKING_PART, false), { wrapper }).result.current).toMatchObject({ seat: "removable" });
  });

  it("keeps the state a card carries when it holds no snapshot to derive from", () => {
    const { snapshot: _none, ...bare } = cardOf(read.member());
    const { result } = renderHook(() => useHomeCardState(bare as ResolvedHumanityCard, TAKING_PART), { wrapper });
    expect(result.current).toBe(bare.state);
  });
});
