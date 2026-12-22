// @vitest-environment jsdom
// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/** The home's standing in the weekly games follows what storage holds: a
 *  choice shows once it is saved, and one that was not saved never looks
 *  like it was. */
import { createElement, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ read: vi.fn(), write: vi.fn() }));
vi.mock("@features/card/chain/participation-read.ts", () => ({
  readParticipationRecords: mocks.read,
  writeParticipationAct: mocks.write,
}));

import { PARTICIPATION_SAVE_FAILED, participationGame, useParticipation } from "@features/card/hooks/use-participation.ts";
import type { CurrentGameResult } from "@features/card/domain/current-game.ts";

const NOW_S = Math.floor(Date.now() / 1000);
const REGISTERED: CurrentGameResult = {
  kind: "game",
  gameIndex: 7,
  gameDateSeconds: NOW_S + 3_600,
  registrationEndsSeconds: NOW_S + 3_500,
  playEndsSeconds: NOW_S + 3_900,
  airdropsScheduled: 0,
  phase: { label: "registration", nextDeadlineSeconds: NOW_S + 3_500, secondsRemaining: 3_500 },
  registered: true,
  liteSignUp: null,
};

function setup(game: CurrentGameResult | null = REGISTERED, seated?: boolean | null) {
  const client = new QueryClient();
  const wrapper = ({ children }: { children: ReactNode }) => createElement(QueryClientProvider, { client }, children);
  return renderHook(() => useParticipation(true, game, seated), { wrapper });
}

afterEach(cleanup);
beforeEach(() => {
  mocks.read.mockReset().mockResolvedValue({ jollity: { tookPartAt: 5 }, humanity: null });
  mocks.write.mockReset();
});

describe("useParticipation", () => {
  it("is unknown until both records are read, then where they say", async () => {
    const hook = setup();
    expect(hook.result.current.standing).toEqual({ state: "unknown" });
    await waitFor(() => expect(hook.result.current.standing).toEqual({ state: "taking-part", game: "registered" }));
  });

  it("reads a seat in Game.Players with no act on record as taking part by the seat alone, and no seat as new", async () => {
    mocks.read.mockResolvedValue({ jollity: null, humanity: null });
    const seated = setup({ kind: "no-game", gameIndex: 6, nextGame: null }, true);
    await waitFor(() => expect(seated.result.current.standing).toEqual({ state: "taking-part", game: "none", bySeat: true }));
    cleanup();
    for (const seat of [false, null, undefined]) {
      const hook = setup({ kind: "no-game", gameIndex: 6, nextGame: null }, seat);
      await waitFor(() => expect(hook.result.current.standing).toEqual({ state: "new" }));
      cleanup();
    }
  });

  it("keeps the standing it knew through a later read that fails, and writes by none of it", async () => {
    const hook = setup();
    await waitFor(() => expect(hook.result.current.standing).toEqual({ state: "taking-part", game: "registered" }));
    mocks.read.mockResolvedValue({ jollity: undefined, humanity: undefined });
    await waitFor(() => expect(mocks.read).toHaveBeenCalledTimes(2), { timeout: 3_000 });
    expect(hook.result.current.standing).toEqual({ state: "taking-part", game: "registered" });
    mocks.write.mockRejectedValue(new Error("The participation records are not read yet."));
    act(() => void hook.result.current.act("opt-out"));
    await waitFor(() => expect(mocks.write).toHaveBeenCalledWith("opt-out", { jollity: undefined, humanity: undefined }));
  });

  it("turns to opted out, still on the list, once the opt-out is saved", async () => {
    mocks.write.mockImplementation(async () => {
      mocks.read.mockResolvedValue({ jollity: { tookPartAt: 5 }, humanity: { choice: "out", at: 6 } });
      return { choice: "out", at: 6 };
    });
    const hook = setup();
    await waitFor(() => expect(hook.result.current.standing.state).toBe("taking-part"));
    let saved: Promise<boolean> | undefined;
    act(() => void (saved = hook.result.current.act("opt-out")));
    await expect(saved).resolves.toBe(true);
    await waitFor(() => expect(hook.result.current.standing).toEqual({ state: "opted-out-held" }));
    expect(mocks.write).toHaveBeenCalledWith("opt-out", { jollity: { tookPartAt: 5 }, humanity: null });
    expect(hook.result.current.error).toBeNull();
  });

  it("keeps the standing it has and says so when the opt-out was not saved", async () => {
    mocks.write.mockRejectedValue(new Error("storage full"));
    const hook = setup();
    await waitFor(() => expect(hook.result.current.standing.state).toBe("taking-part"));
    let saved: Promise<boolean> | undefined;
    act(() => void (saved = hook.result.current.act("opt-out")));
    await expect(saved).resolves.toBe(false);
    await waitFor(() => expect(hook.result.current.error).toBe(PARTICIPATION_SAVE_FAILED));
    expect(hook.result.current.standing).toEqual({ state: "taking-part", game: "registered" });
    expect(hook.result.current.acting).toBe(false);
  });

  it("turns back to taking part once the way back in is saved", async () => {
    mocks.read.mockResolvedValue({ jollity: null, humanity: { choice: "out", at: 6 } });
    mocks.write.mockImplementation(async () => {
      mocks.read.mockResolvedValue({ jollity: null, humanity: { choice: "in", at: 7 } });
      return { choice: "in", at: 7 };
    });
    const hook = setup({ ...REGISTERED, registered: false } as CurrentGameResult);
    await waitFor(() => expect(hook.result.current.standing).toEqual({ state: "opted-out" }));
    act(() => void hook.result.current.act("take-part"));
    await waitFor(() => expect(hook.result.current.standing).toEqual({ state: "taking-part", game: "signing" }));
  });
});

describe("a skip", () => {
  it("shows once it is saved, and ends without a write once the chain runs the game after it", async () => {
    mocks.write.mockImplementation(async () => {
      mocks.read.mockResolvedValue({ jollity: { tookPartAt: 5 }, humanity: { choice: "skip", at: 6, game: 7 } });
      return { choice: "skip", at: 6, game: 7 };
    });
    const hook = setup();
    await waitFor(() => expect(hook.result.current.standing.state).toBe("taking-part"));
    act(() => void hook.result.current.act({ skip: 7 }));
    await waitFor(() => expect(hook.result.current.standing).toEqual({ state: "skipping-held" }));
    expect(mocks.write).toHaveBeenCalledWith({ skip: 7 }, { jollity: { tookPartAt: 5 }, humanity: null });
    const after = setup({ ...REGISTERED, gameIndex: 8, registered: false } as CurrentGameResult);
    await waitFor(() => expect(after.result.current.standing).toEqual({ state: "taking-part", game: "signing" }));
  });
});

describe("participationGame", () => {
  it("reads the running game from its registration until its play ends", () => {
    expect(participationGame(REGISTERED, NOW_S)).toEqual({ index: 7, registered: true, open: true });
    expect(participationGame(REGISTERED, NOW_S + 3_600)).toEqual({ index: 7, registered: true, open: false });
    expect(participationGame(REGISTERED, NOW_S + 3_900)).toBeNull();
    expect(participationGame({ kind: "no-game", gameIndex: 6, nextGame: null } as CurrentGameResult, NOW_S)).toBeNull();
  });
});
