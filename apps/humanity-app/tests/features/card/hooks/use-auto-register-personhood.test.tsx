// @vitest-environment jsdom
// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/** The home sends `Score.register` by itself once the card clears the
 *  threshold — never twice at once: not on a re-render, a remount, or a
 *  reload mid-flight. A stop is retried by itself in the same launch once
 *  its backoff runs out, and the home never shows why it stopped.
 *
 *  The same hook restores a suspended Membership (`Score.register` with no
 *  key), under the same record and backoff, and only when the standing's
 *  guard says to send: suspended by the score, the score qualifying, a seat
 *  among the players, the game read, and no sign-up window open. */
import { locks } from "node:worker_threads";
import { createElement, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  registerPersonhood: vi.fn(),
  restoreMembership: vi.fn(),
  resolveGameAccount: vi.fn(),
  loggerInfo: vi.fn(),
  loggerError: vi.fn(),
}));

vi.mock("@features/card/chain/register-personhood.ts", () => ({
  registerPersonhood: mocks.registerPersonhood,
  restoreMembership: mocks.restoreMembership,
}));
vi.mock("@humanity/shared/identity/game-account.ts", () => ({
  GAME_ACCOUNT_INDEX: 1,
  resolveGameAccount: mocks.resolveGameAccount,
}));
vi.mock("@humanity/shared/logging/logger.ts", () => ({
  loggerFor: () => ({ info: mocks.loggerInfo, error: mocks.loggerError, warning: vi.fn(), debug: vi.fn() }),
}));
vi.mock("@humanity/shared/chain/client.ts", () => ({
  getPeopleClient: vi.fn(() => Promise.resolve({ api: {}, client: {}, network: {} })),
}));
vi.mock("@features/debug/debug-mutation-journal.ts", () => ({ recordMutation: vi.fn() }));

import {
  attemptPersonhoodRegistration,
  FINISHING_MEMBERSHIP_NOTE,
  WAITING_FOR_RING_NOTE,
  resetAutoRegisterPersonhoodForTests,
  useAutoRegisterPersonhood,
} from "@features/card/hooks/use-auto-register-personhood.ts";
import { SENT_SETTLE_MS, stopBackoffMs } from "@features/card/domain/personhood-registration.ts";
import {
  readPersonhoodRegistration,
  writePersonhoodRegistration,
} from "@features/card/storage/personhood-registration-store.ts";
import type { HumanityCardResult } from "@humanity/shared/card/read-humanity-card.ts";
import type { HumanityCardState } from "@humanity/shared/card/humanity-card-state.ts";
import type { CurrentGameResult } from "@features/card/domain/current-game.ts";
import { OUT, read, state, stateOf } from "../../../support/card-states.ts";
import {
  registrationDiagnostics,
  resetRegistrationDiagnosticsForTests,
} from "@features/card/chain/registration-diagnostics.ts";

const OWNER = "5Owner";
const CANDIDATE = "5Candidate";

function card(cardState: HumanityCardState, participantKey: "account" | "person" = "account"): HumanityCardResult {
  return {
    kind: "card",
    accountAddress: OWNER,
    participantKey,
    state: cardState,
    playerIdentities: { accountAddress: CANDIDATE },
  } as unknown as HumanityCardResult;
}
/** Cleared the threshold, the key not sent yet. */
const ready = () => card(state.finishingRegister());
/** A candidate at `score` of a threshold of 6: at 6 the card is finishing. */
const candidate = (score: number) => card(state.candidate(score, 6));

const NOW_SECONDS = () => Math.floor(Date.now() / 1000);
/** Between games: no sign-up window is open. */
const BETWEEN_GAMES: CurrentGameResult = { kind: "no-game", gameIndex: 42, nextGame: null };
/** A game whose sign-up is open for another hour. */
const signUpOpen = (): CurrentGameResult => ({
  kind: "game",
  gameIndex: 43,
  gameDateSeconds: NOW_SECONDS() + 7_200,
  registrationEndsSeconds: NOW_SECONDS() + 3_600,
  playEndsSeconds: NOW_SECONDS() + 7_500,
  airdropsScheduled: 0,
  phase: { label: "registration", nextDeadlineSeconds: NOW_SECONDS() + 3_600, secondsRemaining: 3_600 },
  nextGame: null,
  registered: false,
  liteSignUp: null,
});
/** The same game once its sign-up has shut. */
const signUpShut = (): CurrentGameResult => {
  const game = signUpOpen();
  if (game.kind !== "game") return game;
  return { ...game, registrationEndsSeconds: NOW_SECONDS() - 60, phase: { ...game.phase, label: "shuffle" } };
};

let client: QueryClient;
const wrapper = ({ children }: { children: ReactNode }) =>
  createElement(QueryClientProvider, { client }, children);

beforeEach(() => {
  Object.defineProperty(navigator, "locks", { configurable: true, value: locks });
  client = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  window.localStorage.clear();
  resetAutoRegisterPersonhoodForTests();
  mocks.registerPersonhood.mockReset();
  mocks.restoreMembership.mockReset();
  mocks.resolveGameAccount.mockReset();
  mocks.loggerInfo.mockReset();
  mocks.loggerError.mockReset();
  resetRegistrationDiagnosticsForTests();
  mocks.resolveGameAccount.mockResolvedValue({ address: CANDIDATE, signer: {} });
});

afterEach(() => {
  client.clear();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("useAutoRegisterPersonhood", () => {
  it("stops before submitting when the promotion receipt cannot be written", async () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("quota exceeded"); });
    mocks.registerPersonhood.mockResolvedValue({ kind: "registered", confirmed: false, txHash: "0xbeef", candidate: CANDIDATE });
    const outcome = await attemptPersonhoodRegistration(OWNER, { source: "auto" });
    expect(mocks.registerPersonhood).not.toHaveBeenCalled();
    expect(outcome.kind).toBe("threw");
  });

  it.each(["getItem", "setItem"] as const)("reports one terminal issue when receipt %s fails", async (method) => {
    vi.spyOn(Storage.prototype, method).mockImplementation(() => { throw new Error("receipt unavailable"); });
    expect((await attemptPersonhoodRegistration(OWNER, { source: "auto" })).kind).toBe("threw");
    expect(mocks.loggerError).toHaveBeenCalledTimes(1);
    expect(mocks.loggerError).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ detail: expect.stringContaining("receipt") }));
  });

  it("waits for a capable host without rearming promotion every ten seconds", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    Object.defineProperty(navigator, "locks", { configurable: true, value: undefined });
    mocks.registerPersonhood.mockResolvedValue({ kind: "not-ready", detail: "pending" });
    const { result, rerender } = renderHook(() => useAutoRegisterPersonhood(ready(), true), { wrapper });
    await waitFor(() => expect(result.current).toContain("supported"));
    await act(() => vi.advanceTimersByTimeAsync(31_000));
    expect(mocks.resolveGameAccount.mock.calls.length).toBeLessThanOrEqual(1);
    expect(mocks.registerPersonhood).not.toHaveBeenCalled();
    Object.defineProperty(navigator, "locks", { configurable: true, value: locks });
    rerender();
    await waitFor(() => expect(mocks.registerPersonhood).toHaveBeenCalledOnce());
  });

  it("releases the account when a promotion stalls and ignores its late result", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    const entered = Promise.withResolvers<void>();
    const response = Promise.withResolvers<{ kind: string; confirmed: boolean; txHash: string }>();
    mocks.registerPersonhood.mockImplementation(() => { entered.resolve(); return response.promise; });
    const promotion = attemptPersonhoodRegistration(OWNER, { source: "auto" });
    await entered.promise;
    const weekly = vi.fn();
    const next = locks.request("humanity.game-account-submit." + CANDIDATE, weekly);
    expect((await locks.query()).held?.map((lock) => lock.name)).toContain("humanity.game-account-submit." + CANDIDATE);
    await vi.advanceTimersByTimeAsync(120_001);
    expect(await promotion).toMatchObject({ kind: "threw" });
    await next;
    expect(weekly).toHaveBeenCalledOnce();
    response.resolve({ kind: "registered", confirmed: true, txHash: "late" });
    await vi.advanceTimersByTimeAsync(0);
    expect(readPersonhoodRegistration(OWNER)?.status).toBe("sending");
  });

  it("rechecks the promotion under the account lock before a second tab can sign", async () => {
    const outcome = { kind: "registered", confirmed: false, txHash: "0xbeef", candidate: CANDIDATE };
    mocks.registerPersonhood.mockResolvedValue(outcome);
    await Promise.all([
      attemptPersonhoodRegistration(OWNER, { source: "auto" }),
      attemptPersonhoodRegistration(OWNER, { source: "manual" }),
    ]);
    expect(mocks.registerPersonhood).toHaveBeenCalledTimes(1);
    expect(readPersonhoodRegistration(OWNER)).toMatchObject({ status: "sent", txHash: "0xbeef" });
  });

  it("persists the broadcast hash while the membership watcher is still running", async () => {
    const lost = Promise.withResolvers<{ kind: string; txHash: string; confirmed: boolean; candidate: string }>();
    mocks.registerPersonhood.mockImplementation(({ onBroadcast }) => {
      onBroadcast?.("0xbeef");
      return lost.promise;
    });
    renderHook(() => useAutoRegisterPersonhood(ready(), true), { wrapper });
    await waitFor(() => expect(mocks.registerPersonhood).toHaveBeenCalledOnce());
    try {
      expect(readPersonhoodRegistration(OWNER)).toMatchObject({ status: "sent", candidate: CANDIDATE, txHash: "0xbeef" });
    } finally {
      await act(async () => lost.resolve({ kind: "registered", confirmed: false, txHash: "0xbeef", candidate: CANDIDATE }));
    }
  });

  it("fires once when the card clears the threshold, whatever re-renders follow", async () => {
    mocks.registerPersonhood.mockResolvedValue({
      kind: "registered",
      confirmed: true,
      txHash: "0x1",
      candidate: CANDIDATE,
    });
    const invalidate = vi.spyOn(client, "invalidateQueries");
    const { rerender, unmount } = renderHook(({ c }) => useAutoRegisterPersonhood(c, true), {
      wrapper,
      initialProps: { c: ready() },
    });
    await waitFor(() => expect(mocks.registerPersonhood).toHaveBeenCalledTimes(1));
    rerender({ c: ready() });
    rerender({ c: ready() });
    await waitFor(() =>
      expect(invalidate).toHaveBeenCalledWith({ queryKey: ["chain", "humanity-card"] }),
    );
    unmount();
    renderHook(() => useAutoRegisterPersonhood(ready(), true), { wrapper });
    await Promise.resolve();
    expect(mocks.registerPersonhood).toHaveBeenCalledTimes(1);
    expect(mocks.registerPersonhood.mock.calls[0]?.[0]).toMatchObject({
      candidate: { address: CANDIDATE },
    });
    expect(readPersonhoodRegistration(OWNER)).toMatchObject({ status: "sent", txHash: "0x1" });
  });

  it("fires for a candidate at the threshold, and never below it", async () => {
    mocks.registerPersonhood.mockResolvedValue({ kind: "not-ready", detail: "x" });
    const below = renderHook(() => useAutoRegisterPersonhood(candidate(5), true), { wrapper });
    await Promise.resolve();
    expect(mocks.registerPersonhood).not.toHaveBeenCalled();
    expect(below.result.current).toBeNull();
    below.unmount();
    renderHook(() => useAutoRegisterPersonhood(candidate(6), true), { wrapper });
    await waitFor(() => expect(mocks.registerPersonhood).toHaveBeenCalledTimes(1));
  });

  it("says nothing once the chain answers there is nothing to send", async () => {
    mocks.registerPersonhood.mockResolvedValue({ kind: "not-ready", detail: "no participant" });
    const { result } = renderHook(() => useAutoRegisterPersonhood(ready(), true), { wrapper });
    await waitFor(() => expect(mocks.registerPersonhood).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(result.current).toBeNull());
    expect(readPersonhoodRegistration(OWNER)).toBeNull();
  });

  it("says the wait can take a while once the key is queued for the ring", async () => {
    // Recognised by the score, so there is nothing left to send, and the
    // ring is what the person is waiting on: finishing by its ring step.
    const queued = card(state.finishingRing());
    const { result } = renderHook(() => useAutoRegisterPersonhood(queued, true), { wrapper });
    await Promise.resolve();
    expect(result.current).toBe(WAITING_FOR_RING_NOTE);
    expect(mocks.registerPersonhood).not.toHaveBeenCalled();
    expect(readPersonhoodRegistration(OWNER)).toBeNull();
  });

  it("never fires for a member", async () => {
    const { result } = renderHook(
      () => useAutoRegisterPersonhood(card(state.member()), true),
      { wrapper },
    );
    await Promise.resolve();
    expect(mocks.registerPersonhood).not.toHaveBeenCalled();
    expect(result.current).toBeNull();
  });

  it("retries a stop by itself in the same launch, and only says it is finishing", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ["setTimeout", "clearTimeout", "Date"] });
    mocks.registerPersonhood
      .mockResolvedValueOnce({ kind: "failed", reason: "f", detail: "RPC error: subscription dropped" })
      .mockResolvedValueOnce({ kind: "registered", confirmed: true, txHash: "0x3", candidate: CANDIDATE });
    const { result } = renderHook(() => useAutoRegisterPersonhood(ready(), true), { wrapper });
    await waitFor(() =>
      expect(readPersonhoodRegistration(OWNER)).toMatchObject({ status: "stopped", attempts: 1 }),
    );
    expect(result.current).toBe(FINISHING_MEMBERSHIP_NOTE);
    expect(mocks.registerPersonhood).toHaveBeenCalledTimes(1);

    await act(() => vi.advanceTimersByTimeAsync(stopBackoffMs(1)));
    await waitFor(() =>
      expect(readPersonhoodRegistration(OWNER)).toMatchObject({ status: "sent", txHash: "0x3" }),
    );
    expect(mocks.registerPersonhood).toHaveBeenCalledTimes(2);
    expect(result.current).toBe(FINISHING_MEMBERSHIP_NOTE);
  });

  it("holds a stop for its backoff, then retries it without a relaunch", async () => {
    const at = 1_000_000;
    writePersonhoodRegistration(OWNER, {
      status: "stopped",
      candidate: CANDIDATE,
      at,
      kind: "refused",
      attempts: 1,
    });
    const now = vi.spyOn(Date, "now").mockReturnValue(at + stopBackoffMs(1) - 1);
    const hook = renderHook(() => useAutoRegisterPersonhood(ready(), true), { wrapper });
    await Promise.resolve();
    expect(mocks.registerPersonhood).not.toHaveBeenCalled();
    expect(hook.result.current).toBe(FINISHING_MEMBERSHIP_NOTE);

    now.mockReturnValue(at + stopBackoffMs(1));
    mocks.registerPersonhood.mockResolvedValue({ kind: "refused", reason: "r", detail: "d" });
    hook.rerender();
    await waitFor(() => expect(mocks.registerPersonhood).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect(readPersonhoodRegistration(OWNER)).toMatchObject({ status: "stopped", attempts: 2 }),
    );
  });

  it("does not resend after a reload while a registration is on its way", async () => {
    const at = 5_000_000;
    writePersonhoodRegistration(OWNER, { status: "sending", candidate: CANDIDATE, at });
    vi.spyOn(Date, "now").mockReturnValue(at + SENT_SETTLE_MS - 1);
    const { result } = renderHook(() => useAutoRegisterPersonhood(ready(), true), { wrapper });
    await Promise.resolve();
    expect(mocks.registerPersonhood).not.toHaveBeenCalled();
    expect(result.current).toBe(FINISHING_MEMBERSHIP_NOTE);
  });

  it("keeps a sent record when the chain says there is nothing left to send", async () => {
    const at = 5_000_000;
    writePersonhoodRegistration(OWNER, { status: "sent", candidate: CANDIDATE, at, txHash: "0x9" });
    vi.spyOn(Date, "now").mockReturnValue(at + SENT_SETTLE_MS);
    mocks.registerPersonhood.mockResolvedValue({ kind: "not-ready", detail: "recognised" });
    renderHook(() => useAutoRegisterPersonhood(ready(), true), { wrapper });
    await waitFor(() => expect(mocks.registerPersonhood).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect(readPersonhoodRegistration(OWNER)).toEqual({
        status: "sent",
        candidate: CANDIDATE,
        at,
        txHash: "0x9",
      }),
    );
  });

  it("shows the finishing line while the registration is in flight", async () => {
    const { promise, resolve } = Promise.withResolvers<unknown>();
    mocks.registerPersonhood.mockImplementationOnce(() => promise);
    const { result } = renderHook(() => useAutoRegisterPersonhood(ready(), true), { wrapper });
    await waitFor(() => expect(result.current).toBe(FINISHING_MEMBERSHIP_NOTE));
    resolve({ kind: "registered", confirmed: false, txHash: "0x2", candidate: CANDIDATE });
    await waitFor(() =>
      expect(readPersonhoodRegistration(OWNER)).toMatchObject({ status: "sent" }),
    );
    expect(result.current).toBe(FINISHING_MEMBERSHIP_NOTE);
  });
  it("logs each gate decision once per change of inputs, not per render", async () => {
    const gateLines = () =>
      mocks.loggerInfo.mock.calls.filter(([message]) => String(message).startsWith("stage gate"));
    const { rerender } = renderHook(({ c, live }) => useAutoRegisterPersonhood(c, live), {
      wrapper,
      initialProps: { c: candidate(4), live: false },
    });
    rerender({ c: candidate(4), live: false });
    await Promise.resolve();
    expect(gateLines().map(([, props]) => (props as { kind: string }).kind)).toEqual(["not-live"]);
    rerender({ c: candidate(4), live: true });
    rerender({ c: candidate(4), live: true });
    await waitFor(() => expect(gateLines()).toHaveLength(2));
    const notReady = gateLines()[1]?.[1] as { kind: string; detail: string };
    expect(notReady.kind).toBe("not-ready");
    expect(notReady.detail).toContain("candidate, score 4/6");
    expect(notReady.detail).toContain(`card plays as ${CANDIDATE}`);
    expect(registrationDiagnostics().gate?.kind).toBe("not-ready");
    expect(mocks.registerPersonhood).not.toHaveBeenCalled();
  });

  it("records the run's stages and outcome for the panel, and logs the configured index", async () => {
    mocks.registerPersonhood.mockImplementationOnce(async ({ onStage }: { onStage: (s: string) => void }) => {
      onStage("sign: ringVrfSign");
      return { kind: "refused", reason: "r", detail: "PermissionDenied" };
    });
    renderHook(() => useAutoRegisterPersonhood(ready(), true), { wrapper });
    await waitFor(() => expect(registrationDiagnostics().run?.outcome).not.toBeNull());
    expect(registrationDiagnostics().run).toMatchObject({
      source: "auto",
      stages: ["sign: ringVrfSign"],
      outcome: { kind: "refused", detail: "PermissionDenied" },
    });
    const candidateLine = mocks.loggerInfo.mock.calls.find(([message]) =>
      String(message).startsWith("stage candidate"),
    );
    expect(candidateLine?.[1]).toMatchObject({ index: 1, candidate: CANDIDATE, relation: "same account" });
  });
  it("fires once when two mounted homes see the threshold in the same render", async () => {
    mocks.registerPersonhood.mockResolvedValue({ kind: "not-ready", detail: "x" });
    renderHook(
      () => {
        useAutoRegisterPersonhood(ready(), true);
        useAutoRegisterPersonhood(ready(), true);
      },
      { wrapper },
    );
    await waitFor(() => expect(mocks.registerPersonhood).toHaveBeenCalledTimes(1));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(mocks.registerPersonhood).toHaveBeenCalledTimes(1);
  });

  it("never fires off a best-block overlay: the gate reads the finalized card only", async () => {
    // PrizePage hands the hook the FINALIZED card (HumanityCardQuery.finalizedData),
    // so a candidate whose deciding game is scored at best but not finalized
    // stays candidate here and no Score.register goes out ahead of finality.
    // The displayed card would already be finishing via the overlay.
    const finalized = candidate(3); // score 3 of 6: below the threshold
    renderHook(() => useAutoRegisterPersonhood(finalized, true), { wrapper });
    await Promise.resolve();
    expect(mocks.registerPersonhood).not.toHaveBeenCalled();
  });
});

describe("useAutoRegisterPersonhood, the restore", () => {
  const restoring = () => card(state.restoring());
  const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

  it("restores a suspended member whose score qualifies and who holds a seat, between sign-up windows", async () => {
    mocks.restoreMembership.mockResolvedValue({ kind: "registered", confirmed: true, txHash: "0xre", candidate: CANDIDATE });
    const invalidate = vi.spyOn(client, "invalidateQueries");
    const { result, rerender } = renderHook(() => useAutoRegisterPersonhood(restoring(), true, BETWEEN_GAMES), { wrapper });
    await waitFor(() => expect(mocks.restoreMembership).toHaveBeenCalledTimes(1));
    rerender();
    // The restore carries no key: the first registration's send is never the one that goes.
    expect(mocks.registerPersonhood).not.toHaveBeenCalled();
    expect(mocks.restoreMembership.mock.calls[0]?.[0]).toMatchObject({ candidate: { address: CANDIDATE } });
    // The send reads the game itself, at the block it reads the standing: none is handed in.
    expect(mocks.restoreMembership.mock.calls[0]?.[0]).not.toHaveProperty("game");
    await waitFor(() => expect(readPersonhoodRegistration(OWNER)).toMatchObject({ status: "sent", txHash: "0xre" }));
    await waitFor(() => expect(invalidate).toHaveBeenCalledWith({ queryKey: ["chain", "humanity-card"] }));
    expect(mocks.restoreMembership).toHaveBeenCalledTimes(1);
    // The home's title says the Membership is being restored: no line beside it.
    expect(result.current).toBeNull();
  });

  it("sends once a game's sign-up has shut, and never while it is open", async () => {
    mocks.restoreMembership.mockResolvedValue({ kind: "not-ready", detail: "x" });
    const { rerender } = renderHook(({ game }) => useAutoRegisterPersonhood(restoring(), true, game), {
      wrapper,
      initialProps: { game: signUpOpen() },
    });
    await settle();
    expect(mocks.restoreMembership).not.toHaveBeenCalled();
    expect(registrationDiagnostics().gate).toMatchObject({ kind: "not-ready", detail: expect.stringContaining("sign-up-window") });

    rerender({ game: signUpShut() });
    await waitFor(() => expect(mocks.restoreMembership).toHaveBeenCalledTimes(1));
  });

  it.each([
    ["the game is unread", () => restoring(), undefined],
    ["the game read failed", () => restoring(), null],
    ["the seat is out of the games", () => card(state.restoring({ seat: OUT })), BETWEEN_GAMES],
    ["the score still needs games", () => card(state.suspended()), BETWEEN_GAMES],
    ["the score row sits under the person's alias", () => card(state.restoring(), "person"), BETWEEN_GAMES],
    ["the Membership was removed", () => card(state.removed()), BETWEEN_GAMES],
  ] as const)("sends nothing while %s", async (_label, cardOf, game) => {
    const { result } = renderHook(() => useAutoRegisterPersonhood(cardOf(), true, game), { wrapper });
    await settle();
    expect(mocks.restoreMembership).not.toHaveBeenCalled();
    // And never the first registration: a removed person's key would be refused over and over.
    expect(mocks.registerPersonhood).not.toHaveBeenCalled();
    expect(registrationDiagnostics().gate?.kind).toBe("not-ready");
    expect(readPersonhoodRegistration(OWNER)).toBeNull();
    expect(result.current).toBeNull();
  });

  it("never sends for a removed person who took a seat again, whatever their new score", async () => {
    // The key stays suspended in the ring: the standing is removed, not finishing.
    const reseated = card(stateOf(read.candidate({ row: { score: 10, reachedPersonhood: true }, ring: "suspended" })));
    expect(reseated).toMatchObject({ state: { stage: "removed" } });
    renderHook(() => useAutoRegisterPersonhood(reseated, true, BETWEEN_GAMES), { wrapper });
    await settle();
    expect(mocks.registerPersonhood).not.toHaveBeenCalled();
    expect(mocks.restoreMembership).not.toHaveBeenCalled();
  });

  it("writes the first registration's record on a stop, and retries after the same backoff", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ["setTimeout", "clearTimeout", "Date"] });
    mocks.restoreMembership
      .mockResolvedValueOnce({ kind: "failed", reason: "f", detail: "RPC error: subscription dropped" })
      .mockResolvedValueOnce({ kind: "registered", confirmed: true, txHash: "0xre2", candidate: CANDIDATE });
    renderHook(() => useAutoRegisterPersonhood(restoring(), true, BETWEEN_GAMES), { wrapper });
    await waitFor(() =>
      expect(readPersonhoodRegistration(OWNER)).toMatchObject({ status: "stopped", kind: "failed", attempts: 1, candidate: CANDIDATE }),
    );
    expect(mocks.restoreMembership).toHaveBeenCalledTimes(1);

    await act(() => vi.advanceTimersByTimeAsync(stopBackoffMs(1) - 1_000));
    expect(mocks.restoreMembership).toHaveBeenCalledTimes(1);
    await act(() => vi.advanceTimersByTimeAsync(1_000));
    await waitFor(() => expect(readPersonhoodRegistration(OWNER)).toMatchObject({ status: "sent", txHash: "0xre2" }));
    expect(mocks.restoreMembership).toHaveBeenCalledTimes(2);
  });

  it("holds the restore while a registration record says one is on its way", async () => {
    const at = 5_000_000;
    writePersonhoodRegistration(OWNER, { status: "sending", candidate: CANDIDATE, at });
    vi.spyOn(Date, "now").mockReturnValue(at + SENT_SETTLE_MS - 1);
    renderHook(() => useAutoRegisterPersonhood(restoring(), true, BETWEEN_GAMES), { wrapper });
    await Promise.resolve();
    expect(mocks.restoreMembership).not.toHaveBeenCalled();
    expect(registrationDiagnostics().gate?.kind).toBe("holding");
  });

  it("records the restore's run for the panel as the registration's is", async () => {
    mocks.restoreMembership.mockImplementationOnce(async ({ onStage }: { onStage: (s: string) => void }) => {
      onStage("eligibility: reading the standing");
      return { kind: "not-ready", detail: "participant is member" };
    });
    renderHook(() => useAutoRegisterPersonhood(restoring(), true, BETWEEN_GAMES), { wrapper });
    await waitFor(() => expect(registrationDiagnostics().run?.outcome).not.toBeNull());
    expect(registrationDiagnostics().run).toMatchObject({
      source: "auto",
      stages: ["eligibility: reading the standing"],
      outcome: { kind: "not-ready" },
    });
    // Nothing was sent: no record is left behind.
    expect(readPersonhoodRegistration(OWNER)).toBeNull();
  });

  it("asks for a supported wallet when the host cannot send the restore", async () => {
    Object.defineProperty(navigator, "locks", { configurable: true, value: undefined });
    const { result } = renderHook(() => useAutoRegisterPersonhood(restoring(), true, BETWEEN_GAMES), { wrapper });
    await waitFor(() => expect(result.current).toBe("Open Humanity in a supported wallet to restore your Membership."));
    expect(mocks.restoreMembership).not.toHaveBeenCalled();
  });

  it("never restores from a fixture page", async () => {
    renderHook(() => useAutoRegisterPersonhood(restoring(), false, BETWEEN_GAMES), { wrapper });
    await settle();
    expect(mocks.restoreMembership).not.toHaveBeenCalled();
  });
});
