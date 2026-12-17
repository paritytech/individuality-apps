// @vitest-environment jsdom
// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/** Register runs Jollity's sign-up flow from the home: the flow is told which
 *  game is open and whether the account is in it, the seat is prepared in the
 *  background, a tap goes through the flow, and what this product cannot
 *  carry (no host sign-up, a name it cannot link) is handed to Jollity. */
import { createElement, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GameRegistrationError } from "@humanity/shared/chain/individuality.ts";
import { SeatUnfundedError } from "@individuality/sign-up";

const mocks = vi.hoisted(() => ({
  createGameSignUp: vi.fn(),
  renew: vi.fn(),
  recordMutation: vi.fn(),
  readGameRegistration: vi.fn(),
}));

vi.mock("@humanity/shared/chain/connection.ts", () => ({ isInHost: () => true }));

vi.mock("@features/card/chain/game-registration-read.ts", () => ({
  readBlockingGameRegistration: mocks.readGameRegistration,
}));

vi.mock("@features/card/chain/game-sign-up.ts", () => ({
  createGameSignUp: mocks.createGameSignUp,
}));
vi.mock("@features/debug/debug-mutation-journal.ts", () => ({ recordMutation: mocks.recordMutation }));
vi.mock("@humanity/shared/logging/logger.ts", () => ({
  loggerFor: () => ({ info: vi.fn(), error: vi.fn(), warning: vi.fn(), debug: vi.fn() }),
}));

import { useRegisterForGame } from "@features/card/hooks/use-register-for-game.ts";
import type { CurrentGameResult } from "@features/card/domain/current-game.ts";

const ENDS = Math.floor(Date.now() / 1000) + 1_500;
const SEAT = "5DIM2Seat";

function openGame(registered = false): CurrentGameResult {
  return {
    kind: "game",
    gameIndex: 7,
    gameDateSeconds: 2_000,
    registrationEndsSeconds: ENDS,
    playEndsSeconds: 2_600,
    airdropsScheduled: 0,
    phase: { label: "registration", nextDeadlineSeconds: 1_500, secondsRemaining: 300 },
    registered,
    liteSignUp: null,
  };
}

/** A sign-up flow that records what the hook asks of it. */
function fakeFlow() {
  const changes = new Set<() => void>();
  const seatInputs = new Set<() => void>();
  const state = {
    phase: "idle" as string,
    waitingOn: null as "name" | "bind" | null,
    signingUp: false,
    registered: false,
  };
  const flow = {
    register: vi.fn(() => Promise.resolve()),
    cancelRegister: vi.fn(),
    readSeat: vi.fn(() => Promise.resolve({ seat: { path: "free", ready: false }, funds: {}, bindReady: false })),
    requestBind: vi.fn(),
    requestName: vi.fn(),
    phase: () => state.phase,
    waitingOn: () => state.waitingOn,
    signingUp: () => state.signingUp,
    optimistic: () => ({ registered: state.registered, game: 7 }),
    registration: () => null,
    setRegistration: vi.fn(),
    setSlot: vi.fn(),
    newSlot: vi.fn(),
    confirmRegistered: vi.fn(),
    onChange: (listener: () => void) => {
      changes.add(listener);
      return () => changes.delete(listener);
    },
    onSeatInput: (listener: () => void) => {
      seatInputs.add(listener);
      return () => seatInputs.delete(listener);
    },
  };
  return {
    flow,
    state,
    changed: () => changes.forEach((listener) => listener()),
    seatInput: () => seatInputs.forEach((listener) => listener()),
  };
}

function setup(options: { account?: string; renew?: typeof mocks.renew; name?: string | null; signUp?: "none"; attended?: number; game?: CurrentGameResult; initialization?: Promise<void> } = {}) {
  const fake = fakeFlow();
  const account = options.account ?? SEAT;
  let name = options.name ?? null;
  mocks.createGameSignUp.mockImplementation(async () => {
    await options.initialization;
    return options.signUp === "none" ? null : { account, registrationKey: account, canRegister: async () => true, renew: options.renew ?? mocks.renew, flow: fake.flow, nameOutcome: () => name };
  });
  const client = new QueryClient();
  const invalidate = vi.spyOn(client, "invalidateQueries");
  const handOff = vi.fn();
  const wrapper = ({ children }: { children: ReactNode }) =>
    createElement(QueryClientProvider, { client }, children);
  const hook = renderHook(
    ({ game }: { game: CurrentGameResult }) => useRegisterForGame(account, game, handOff, options.attended, null, "owner"),
    { wrapper, initialProps: { game: options.game ?? openGame() } },
  );
  return { ...fake, hook, handOff, invalidate, setName: (next: string | null) => (name = next) };
}

describe("useRegisterForGame", () => {
  afterEach(cleanup);
  beforeEach(() => {
    mocks.renew.mockReset().mockResolvedValue("registered");
    mocks.createGameSignUp.mockReset();
    mocks.recordMutation.mockReset();
    mocks.readGameRegistration.mockReset().mockResolvedValue(null);
  });

  it("starts one renewal on opening each returning player's card without a Register tap", async () => {
    for (const account of ["first-seat", "second-seat"]) {
      const renew = vi.fn().mockResolvedValue("registered");
      const visit = setup({ account, renew, attended: 6, name: "already-linked" });
      await waitFor(() => expect(renew).toHaveBeenCalledOnce());
      visit.hook.rerender({ game: openGame(true) });
      expect(visit.flow.register).not.toHaveBeenCalled();
      expect(renew.mock.calls[0]![0]).toMatchObject({ index: 7 });
      visit.hook.unmount();
    }
  });

  it("shows Register after a lost confirmation and never automatically retries in the visit", async () => {
    mocks.renew.mockResolvedValue("unknown");
    const { hook, flow } = setup({ attended: 6, name: "already-linked" });
    await waitFor(() => expect(hook.result.current.error).toContain("Tap Register"));
    hook.rerender({ game: openGame() });
    expect(hook.result.current.registering).toBe(false);
    await act(async () => hook.result.current.register());
    expect(flow.register).toHaveBeenCalledOnce();
    expect(mocks.renew).toHaveBeenCalledOnce();
  });

  it("remembers the attempt across a temporary loss of the game and retries on the next visit", async () => {
    mocks.renew.mockResolvedValue("failed");
    const { hook } = setup({ attended: 6 });
    await waitFor(() => expect(mocks.renew).toHaveBeenCalledOnce());
    const { signal } = mocks.renew.mock.lastCall![0];
    hook.rerender({ game: { kind: "no-game", gameIndex: 7, nextGame: null } });
    hook.rerender({ game: openGame() });
    expect(mocks.renew).toHaveBeenCalledOnce();
    act(() => window.dispatchEvent(new Event("pagehide")));
    expect(signal.aborted).toBe(true);
    act(() => window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true })));
    await waitFor(() => expect(mocks.renew).toHaveBeenCalledTimes(2));
  });

  it.each(["visibilitychange", "pagehide"])("aborts an active renewal on %s", async (event) => {
    const response = Promise.withResolvers<string>();
    mocks.renew.mockReturnValueOnce(response.promise);
    const { hook } = setup({ attended: 6 });
    await waitFor(() => expect(mocks.renew).toHaveBeenCalledOnce());
    const { signal } = mocks.renew.mock.lastCall![0];
    expect(signal.aborted).toBe(false);
    const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    try {
      act(() => (event === "pagehide" ? window : document).dispatchEvent(new Event(event)));
      expect(signal.aborted).toBe(true);
      hook.unmount();
      response.resolve("failed");
    } finally { visibility.mockRestore(); }
  });

  it.each(["ready", "handoff", "changed"] as const)("retains one tap during initialization: %s", async (outcome) => {
    const init = Promise.withResolvers<void>();
    const { hook, flow, handOff } = setup({ initialization: init.promise, signUp: outcome === "handoff" ? "none" : undefined });
    act(() => { hook.result.current.register(); hook.result.current.register(); });
    expect(hook.result.current.registeringLabel).toBe("Checking your place…");
    if (outcome === "changed") hook.rerender({ game: { ...openGame(), gameIndex: 8 } as CurrentGameResult });
    await act(async () => init.resolve());
    expect(flow.register).toHaveBeenCalledTimes(outcome === "ready" ? 1 : 0);
    expect(handOff).toHaveBeenCalledTimes(outcome === "handoff" ? 1 : 0);
  });

  it.each(["same batch", "after handoff"] as const)("keeps the expired tap handed off when setup answers %s", async (when) => {
    vi.useFakeTimers();
    const init = Promise.withResolvers<void>();
    try {
      const { hook, handOff, flow } = setup({ initialization: init.promise, attended: 6 });
      act(() => hook.result.current.register());
      await act(async () => {
        vi.advanceTimersByTime(15_000);
        if (when === "same batch") init.resolve();
      });
      await act(async () => init.resolve());
      expect(handOff).toHaveBeenCalledOnce();
      expect(flow.register).not.toHaveBeenCalled();
      expect(mocks.renew).not.toHaveBeenCalled();
      await act(async () => hook.result.current.register());
      expect(flow.register).toHaveBeenCalledOnce();
      expect(handOff).toHaveBeenCalledOnce();
    } finally { vi.useRealTimers(); }
  });

  it("leaves renewal to the next visit if setup answers past its deadline before the timer runs", async () => {
    vi.useFakeTimers();
    const init = Promise.withResolvers<void>();
    try {
      setup({ initialization: init.promise, attended: 6 });
      vi.setSystemTime(Date.now() + 15_001);
      await act(async () => init.resolve());
      expect(mocks.renew).not.toHaveBeenCalled();
      await act(async () => window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true })));
      expect(mocks.renew).toHaveBeenCalledOnce();
    } finally { vi.useRealTimers(); }
  });

  it("hands off the timed-out tap once and uses a recovered host for the next visit", async () => {
    vi.useFakeTimers();
    const init = Promise.withResolvers<void>();
    try {
      const { hook, handOff, flow } = setup({ initialization: init.promise });
      act(() => hook.result.current.register());
      await act(() => vi.advanceTimersByTimeAsync(15_000));
      expect(handOff).toHaveBeenCalledOnce();
      await act(async () => init.resolve());
      expect(flow.register).not.toHaveBeenCalled();
      act(() => window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true })));
      await act(async () => hook.result.current.register());
      expect(flow.register).toHaveBeenCalledOnce();
      expect(handOff).toHaveBeenCalledOnce();
    } finally { vi.useRealTimers(); }
  });

  it.each([
    ["missed last game", 5, openGame()],
    ["already registered", 6, openGame(true)],
    ["registration unknown", 6, { ...openGame(), registered: null }],
    ["registration expired", 6, { ...openGame(), registrationEndsSeconds: 1 }],
  ] as const)("leaves the seat alone when %s", async (_why, attended, game) => {
    const { flow } = setup({ attended, game, name: "linked" });
    await waitFor(() => expect(flow.setSlot).toHaveBeenCalled());
    expect(mocks.renew).not.toHaveBeenCalled();
  });

  it("uses a tap to refresh an unknown seat before it will sign", async () => {
    const { flow, hook, invalidate } = setup({ game: { ...openGame(), registered: null } as CurrentGameResult });
    await waitFor(() => expect(flow.setSlot).toHaveBeenCalled());
    await act(async () => hook.result.current.register());
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["chain", "current-game"] });
    expect(flow.register).not.toHaveBeenCalled();
  });

  it("starts one flow for the game account and tells it the open game", async () => {
    const { flow } = setup();
    await waitFor(() => expect(flow.setSlot).toHaveBeenCalled());
    expect(mocks.createGameSignUp).toHaveBeenCalledWith(SEAT, "owner", expect.any(Function));
    expect(flow.setSlot).toHaveBeenLastCalledWith(7, { index: 7, registrationEnds: ENDS, gamePlayTime: 2_000 });
    expect(flow.newSlot).toHaveBeenCalledWith(7);
  });

  it("shows the ticket status only for the current game while its proof is being prepared", async () => {
    const { flow, hook } = setup();
    await waitFor(() => expect(flow.setSlot).toHaveBeenCalled());
    const onTicketWait = mocks.createGameSignUp.mock.lastCall![2];
    act(() => onTicketWait(7));
    expect(hook.result.current.registering).toBe(true);
    expect(hook.result.current.registeringLabel).toBe("Getting your ticket ready…");
    act(() => onTicketWait(6));
    expect(hook.result.current.registeringLabel).toBeNull();
    act(() => onTicketWait(null));
    expect(hook.result.current.registeringLabel).toBeNull();
  });

  it("prepares the seat while registration is open: the name link, and the bind of an unbound free seat", async () => {
    const { flow } = setup();
    await waitFor(() => expect(flow.requestBind).toHaveBeenCalled());
    expect(flow.requestName).toHaveBeenCalled();
  });

  it("tells the flow once the chain holds the account", async () => {
    const { flow, hook } = setup();
    await waitFor(() => expect(flow.setSlot).toHaveBeenCalled());
    hook.rerender({ game: openGame(true) });
    expect(flow.confirmRegistered).toHaveBeenCalled();
  });

  it("shows a queued tap and drops it when the current game gains a seat", async () => {
    const record = Promise.withResolvers<null>();
    mocks.readGameRegistration.mockReturnValueOnce(record.promise);
    const { hook, flow } = setup();
    await waitFor(() => expect(flow.setSlot).toHaveBeenCalled());
    act(() => hook.result.current.register());
    expect(hook.result.current.registering).toBe(true);
    hook.rerender({ game: openGame(true) });
    await act(async () => record.resolve(null));
    expect(flow.register).not.toHaveBeenCalled();
    expect(hook.result.current.registering).toBe(false);
  });

  it("signs up through the flow on a tap", async () => {
    const { flow, hook, handOff } = setup();
    await waitFor(() => expect(flow.setSlot).toHaveBeenCalled());
    await act(async () => hook.result.current.register());
    expect(flow.register).toHaveBeenCalledTimes(1);
    expect(handOff).not.toHaveBeenCalled();
    expect(mocks.recordMutation).not.toHaveBeenCalled();
  });

  it("refreshes the game read once the sign-up is on the wire", async () => {
    const { flow, state, changed, invalidate } = setup();
    await waitFor(() => expect(flow.setSlot).toHaveBeenCalled());
    state.registered = true;
    act(() => changed());
    expect(mocks.recordMutation).not.toHaveBeenCalled();
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["chain", "current-game"] });
  });

  it("says the seat is getting ready while the flow waits on it", async () => {
    const { flow, state, changed, hook } = setup();
    await waitFor(() => expect(flow.setSlot).toHaveBeenCalled());
    state.phase = "waiting-seat";
    state.signingUp = true;
    act(() => changed());
    expect(hook.result.current.registering).toBe(true);
    expect(hook.result.current.registeringLabel).toBe("Getting your seat ready…");
  });

  it("hands a tap to Jollity when this product cannot link the name", async () => {
    const { flow, hook, handOff } = setup({ name: "unfunded" });
    await waitFor(() => expect(flow.setSlot).toHaveBeenCalled());
    await act(async () => hook.result.current.register());
    expect(handOff).toHaveBeenCalledTimes(1);
    expect(flow.register).not.toHaveBeenCalled();
  });

  it("hands a waiting tap to Jollity once the name turns out unlinkable from here", async () => {
    const { flow, state, seatInput, hook, handOff, setName } = setup();
    const pending = Promise.withResolvers<void>();
    flow.register.mockReturnValueOnce(pending.promise);
    await waitFor(() => expect(flow.setSlot).toHaveBeenCalled());
    await act(async () => hook.result.current.register());
    state.signingUp = true;
    state.phase = "waiting-seat";
    state.waitingOn = "name";
    setName("unfunded");
    act(() => seatInput());
    pending.resolve();
    expect(flow.cancelRegister).toHaveBeenCalled();
    expect(handOff).toHaveBeenCalledTimes(1);
  });

  it("hands the tap to Jollity when this host cannot sign the game account up", async () => {
    const { hook, handOff } = setup({ signUp: "none" });
    await waitFor(() => expect(mocks.createGameSignUp).toHaveBeenCalled());
    await act(async () => {});
    await act(async () => hook.result.current.register());
    expect(handOff).toHaveBeenCalledTimes(1);
  });

  it("explains a manual decline and keeps Register available", async () => {
    const { flow, hook, state } = setup();
    await waitFor(() => expect(flow.setSlot).toHaveBeenCalled());
    flow.register.mockImplementationOnce(async () => {
      state.phase = "refused";
      throw new GameRegistrationError("sign", "SigningRejected", { retryable: false });
    });
    await act(async () => hook.result.current.register());
    expect(hook.result.current.error).toBe("You cancelled the approval.");
    expect(hook.result.current.registering).toBe(false);
    await act(async () => hook.result.current.register());
    expect(flow.register).toHaveBeenCalledTimes(2);
  });

  it("words a tap the flow refuses", async () => {
    const { flow, hook } = setup();
    flow.register.mockRejectedValueOnce(new SeatUnfundedError(10n, 1n));
    await waitFor(() => expect(flow.setSlot).toHaveBeenCalled());
    await act(async () => hook.result.current.register());
    expect(hook.result.current.error).toBe("Your game account can't cover this sign-up right now.");
  });
});
