// @vitest-environment jsdom
// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { signAtTip } from "./weekly-signer-fixture.ts";
import { from, Subject } from "rxjs";
import { InvalidTxError, type TxEvent } from "polkadot-api";
import { attemptPersonhoodRegistration } from "@features/card/hooks/use-auto-register-personhood.ts";
import { readPersonhoodRegistration, writePersonhoodRegistration } from "@features/card/storage/personhood-registration-store.ts";
import { clearMutationJournal, mutationJournal } from "@features/debug/debug-mutation-journal.ts";
import { stopBackoffMs } from "@features/card/domain/personhood-registration.ts";
import { locks } from "node:worker_threads";
import type * as Individuality from "@humanity/shared/chain/individuality.ts";
import type * as TransactionSubmission from "@humanity/shared/chain/transaction-submission.ts";

const mocks = vi.hoisted(() => ({
  info: vi.fn(),
  getAccountsProvider: vi.fn(),
  readRegistrationEligibility: vi.fn(),
  readCurrentGame: vi.fn(),
  isPersonhoodProduct: vi.fn(() => true),
  watchTransactionSubmission: vi.fn(),
  withScoreParticipant: vi.fn((signer: unknown) => ({ wrapped: signer })),
}));

vi.mock("@humanity/shared/chain/host-api.ts", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getAccountsProvider: mocks.getAccountsProvider,
}));
vi.mock("@humanity/shared/chain/client.ts", () => ({
  getPeopleClient: async () => promotionArgs,
}));
vi.mock("@humanity/shared/identity/game-account.ts", () => ({
  GAME_ACCOUNT_INDEX: 1,
  resolveGameAccount: async () => promotionArgs.candidate,
}));
vi.mock("@humanity/shared/identity/product-domain.ts", () => ({
  isPersonhoodProduct: mocks.isPersonhoodProduct,
  personhoodProductId: () => "peopl.paseo",
}));
vi.mock("@humanity/shared/chain/individuality.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof Individuality>()),
  individualityChain: (_client: unknown, api: unknown) => ({ individuality: api }),
  withScoreParticipant: mocks.withScoreParticipant,
  readRegistrationEligibility: mocks.readRegistrationEligibility,
  readCurrentGame: mocks.readCurrentGame,
}));
vi.mock("@humanity/shared/chain/transaction-submission.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof TransactionSubmission>()),
  watchTransactionSubmission: mocks.watchTransactionSubmission,
}));
vi.mock("@humanity/shared/logging/logger.ts", () => ({
  loggerFor: () => ({ error: vi.fn(), info: mocks.info, warning: vi.fn(), debug: vi.fn() }),
}));


import {
  REGISTER_REFUSED_MESSAGE,
  REGISTER_UNSUPPORTED_MESSAGE,
  registerPersonhood,
} from "@features/card/chain/register-personhood.ts";
import { membershipRingLocation, registerMessage } from "@humanity/shared/chain/individuality.ts";
import type { NetworkConfig } from "@humanity/shared/chain/networks.ts";
import { TransactionSubmissionError } from "@humanity/shared/chain/transaction-submission.ts";

const GENESIS = `0x${"33".repeat(32)}`;
const network = { peopleChain: { genesisHash: GENESIS } } as unknown as NetworkConfig;
/** Alice: any valid SS58 address works as the candidate. */
const CANDIDATE = "5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY";
const CANDIDATE_SIGNER = Object.assign(vi.fn(async () => new Uint8Array()), { publicKey: new Uint8Array(32), signBytes: vi.fn() });
const MEMBER_KEY = new Uint8Array(32).fill(0xab);
const PROOF = new Uint8Array(64).fill(0xcd);
const HANDLE = { dotNsIdentifier: "peopl.paseo", derivationIndex: { tag: "Index", value: 0 } };
const TX = { kind: "score-register" };
const UNSUPPORTED = { tag: "Unsupported", value: undefined };

function result<T>(ok: boolean, value: T) {
  return {
    match: <R>(onOk: (v: T) => R, onErr: (e: T) => R) =>
      Promise.resolve(ok ? onOk(value) : onErr(value)),
  };
}

const peopleKey = () => ({
  handle: HANDLE,
  rings: [membershipRingLocation(network)],
  publicKey: MEMBER_KEY,
});

const register = vi.fn(() => TX);
const finalizedBlock = vi.fn(async () => ({ hash: "finalized", number: 102 }));
const accountNonce = vi.fn(async (_account: string, _options: { at: string }) => 7);
const api = { apis: { AccountNonceApi: { account_nonce: accountNonce } }, tx: { Score: { register } } };
const listRingVrfKeys = vi.fn();
const registerRingVrfKey = vi.fn();
const ringVrfSign = vi.fn();
const provider = { listRingVrfKeys, registerRingVrfKey, ringVrfSign };

const promotionArgs = {
  api,
  client: { getFinalizedBlock: finalizedBlock },
  network,
  candidate: { address: CANDIDATE, signer: CANDIDATE_SIGNER },
} as unknown as Parameters<typeof registerPersonhood>[0];

const run = (onStage?: (stage: string) => void, onBroadcast?: (hash: string) => void) =>
  registerPersonhood({ ...promotionArgs, onStage, onBroadcast });

afterEach(() => vi.useRealTimers());

beforeEach(() => {
  Object.defineProperty(navigator, "locks", { configurable: true, value: locks });
  localStorage.clear();
  clearMutationJournal();
  vi.clearAllMocks();
  finalizedBlock.mockResolvedValue({ hash: "finalized", number: 102 });
  accountNonce.mockReset().mockResolvedValue(7);
  mocks.isPersonhoodProduct.mockReturnValue(true);
  mocks.getAccountsProvider.mockResolvedValue(provider);
  mocks.readCurrentGame.mockReset().mockResolvedValue({ ok: true, value: { tag: "BetweenGames" } });
  mocks.readRegistrationEligibility.mockResolvedValue({
    ok: true,
    value: { participant: {}, personhoodThreshold: 6, readyToRegister: true },
  });
  listRingVrfKeys.mockReturnValue(result(true, [peopleKey()]));
  ringVrfSign.mockReturnValue(result(true, PROOF));
  mocks.watchTransactionSubmission.mockResolvedValue({
    status: "finalized",
    txHash: "0xfeed",
    events: [],
  });
});

describe("registerPersonhood", () => {
  it("signs the candidate's register message and sends key=[32B, 64B] as the participant", async () => {
    await expect(run()).resolves.toEqual({
      kind: "registered",
      confirmed: true,
      txHash: "0xfeed",
      candidate: CANDIDATE,
    });
    const message = ringVrfSign.mock.calls[0]?.[1] as Uint8Array;
    expect(ringVrfSign.mock.calls[0]?.[0]).toBe(HANDLE);
    expect(message).toEqual(registerMessage(CANDIDATE));
    expect(message.length).toBe(50);
    expect(new TextDecoder().decode(message.slice(0, 18))).toBe("pop register using");
    expect(register).toHaveBeenCalledWith({
      key: [`0x${"ab".repeat(32)}`, `0x${"cd".repeat(64)}`],
    });
    const guardedSigner = mocks.withScoreParticipant.mock.calls[0]?.[0];
    expect(guardedSigner).toEqual(expect.objectContaining({ publicKey: CANDIDATE_SIGNER.publicKey }));
    expect(mocks.watchTransactionSubmission.mock.calls[0]?.slice(0, 2)).toEqual([TX, { wrapped: guardedSigner }]);
    expect(registerRingVrfKey).not.toHaveBeenCalled();
  });

  const runningGame = (secondsLeft: number, pendingAttendance = 3, index = 407) => ({
    ok: true, value: {
      tag: "Running", registration: { tag: "Registered" },
      game: { index, phase: "Reporting", nextDeadline: Date.now() / 1000 + secondsLeft, pendingAttendance },
    },
  });

  it.each([[6, 3], [30, 3], [120, 1]])("defers before either signature with %i seconds and %i reports left", async (seconds, pending) => {
    mocks.readCurrentGame.mockResolvedValue(runningGame(seconds, pending));
    await expect(attemptPersonhoodRegistration(CANDIDATE, { source: "auto" })).resolves.toMatchObject({ kind: "deferred" });
    // Read before the host is asked for anything: a deferral costs chain reads only.
    expect(listRingVrfKeys).not.toHaveBeenCalled();
    expect(registerRingVrfKey).not.toHaveBeenCalled();
    expect(ringVrfSign).not.toHaveBeenCalled();
    expect(CANDIDATE_SIGNER).not.toHaveBeenCalled();
    expect(readPersonhoodRegistration(CANDIDATE)).toBeNull();
    expect(mocks.readCurrentGame.mock.calls[0]?.[1].players).toEqual([{ tag: "Account", accountAddress: CANDIDATE }]);
  });

  it("allows a registered candidate with time left in the game", async () => {
    mocks.readCurrentGame.mockResolvedValue(runningGame(120));
    await expect(run()).resolves.toMatchObject({ kind: "registered", confirmed: true });
  });

  it.each(["before approval", "before broadcast"])("checks the game again %s", async (stage) => {
    mocks.readCurrentGame.mockResolvedValueOnce(runningGame(120));
    if (stage === "before broadcast") mocks.readCurrentGame.mockResolvedValueOnce(runningGame(120));
    mocks.readCurrentGame.mockResolvedValue(runningGame(6));
    mocks.watchTransactionSubmission.mockImplementationOnce(async (_tx, signer) => {
      await signAtTip(signer.wrapped, 101, async () => 7);
      return { status: "finalized", txHash: "0xfeed" };
    });
    await expect(attemptPersonhoodRegistration(CANDIDATE, { source: "auto" })).resolves.toMatchObject({ kind: "deferred" });
    expect(CANDIDATE_SIGNER).toHaveBeenCalledTimes(stage === "before approval" ? 0 : 1);
    expect(readPersonhoodRegistration(CANDIDATE)).toBeNull();
  });

  it.each(["before approval", "after approval"])("records a failed game read %s as a retryable error", async (stage) => {
    mocks.readCurrentGame.mockResolvedValueOnce(runningGame(120));
    if (stage === "after approval") mocks.readCurrentGame.mockResolvedValueOnce(runningGame(120));
    mocks.readCurrentGame.mockResolvedValue({ ok: false, error: new Error("game RPC unavailable") });
    const { watchTransactionSubmission } = await vi.importActual<typeof TransactionSubmission>(
      "@humanity/shared/chain/transaction-submission.ts",
    );
    mocks.watchTransactionSubmission.mockImplementationOnce((_tx, signer, options, watch) =>
      watchTransactionSubmission({
        createSubmitAndWatch: () => from(signAtTip(signer.wrapped, 101, async () => 7).then((): TxEvent => ({
          type: "broadcasted", txHash: "0xfeed",
        }))),
      }, signer, options, watch),
    );
    await expect(attemptPersonhoodRegistration(CANDIDATE, { source: "auto" }))
      .resolves.toMatchObject({ kind: "failed", detail: expect.stringContaining("game RPC unavailable") });
    expect(CANDIDATE_SIGNER).toHaveBeenCalledTimes(stage === "before approval" ? 0 : 1);
    expect(mutationJournal().at(-1)?.outcome).toBe("failed");
    expect(readPersonhoodRegistration(CANDIDATE)).toMatchObject({ status: "stopped", notIncluded: true, retrySoon: true });
    expect(readPersonhoodRegistration(CANDIDATE)?.nonce).toBeUndefined();
  });

  it("defers when the game moves on at signing, through the real watcher's wrapped signer error", async () => {
    mocks.readCurrentGame.mockResolvedValueOnce(runningGame(120));
    mocks.readCurrentGame.mockResolvedValue(runningGame(120, 3, 408));
    const { watchTransactionSubmission } = await vi.importActual<typeof TransactionSubmission>(
      "@humanity/shared/chain/transaction-submission.ts",
    );
    mocks.watchTransactionSubmission.mockImplementationOnce((_tx, signer, options, watch) =>
      watchTransactionSubmission({
        createSubmitAndWatch: () => from(signAtTip(signer.wrapped, 101, async () => 7).then((): TxEvent => ({
          type: "broadcasted", txHash: "0xfeed",
        }))),
      }, signer, options, watch),
    );
    await expect(attemptPersonhoodRegistration(CANDIDATE, { source: "auto" })).resolves.toMatchObject({ kind: "deferred" });
    expect(CANDIDATE_SIGNER).not.toHaveBeenCalled();
    expect(readPersonhoodRegistration(CANDIDATE)).toBeNull();
  });

  async function broadcastPromotion() {
    const events = new Subject<TxEvent>();
    const watching = Promise.withResolvers<void>();
    const { watchTransactionSubmission } = await vi.importActual<typeof TransactionSubmission>(
      "@humanity/shared/chain/transaction-submission.ts",
    );
    mocks.watchTransactionSubmission.mockImplementationOnce(async (_tx, signer, options, watch) => {
      await signAtTip(signer.wrapped, 101, async () => 7);
      const result = watchTransactionSubmission({ createSubmitAndWatch: () => events }, signer, options, watch);
      watching.resolve();
      return result;
    });
    const promotion = attemptPersonhoodRegistration(CANDIDATE, { source: "auto" });
    await watching.promise;
    const txHash = "0xfeed";
    events.next({ type: "broadcasted", txHash });
    const include = () => events.next({
      type: "inBestBlock", txHash, ok: true, events: [], block: { hash: "0xbeef", number: 42, index: 0 },
    });
    return { promotion, events, include, txHash };
  }

  it.each([
    ...["Stale", "Future", "BadProof", "Payment"].map((type) =>
      [type, new InvalidTxError({ type: "Invalid", value: { type } })] as const),
    ["broadcast capacity", new Error("Max # of broadcasted transactions has been reached")],
  ] as const)("replaces the broadcast receipt with a failure after %s", async (_label, error) => {
    const { promotion, events } = await broadcastPromotion();
    expect(readPersonhoodRegistration(CANDIDATE)).toMatchObject({ status: "sent", nonce: 7 });
    events.error(error);
    await expect(promotion).resolves.toMatchObject({ kind: "failed" });
    expect(readPersonhoodRegistration(CANDIDATE)).toMatchObject({ status: "stopped", kind: "failed", notIncluded: true });
    // Only a rejection a fresh signature can clear skips the growing backoff.
    const stored = readPersonhoodRegistration(CANDIDATE);
    expect(stored?.status === "stopped" ? stored.retrySoon : "not stopped")
      .toBe(_label === "BadProof" || _label === "Payment" ? undefined : true);
    expect(readPersonhoodRegistration(CANDIDATE)?.nonce).toBeUndefined();
    expect(mutationJournal().at(-1)?.outcome).toBe("failed");
  });

  it("keeps the growing backoff for a rejection a re-sign cannot clear", async () => {
    writePersonhoodRegistration(CANDIDATE, {
      status: "stopped", kind: "failed", attempts: 3, candidate: CANDIDATE, at: Date.now() - 600_000, nonce: 6,
    });
    const { promotion, events } = await broadcastPromotion();
    events.error(new InvalidTxError({ type: "Invalid", value: { type: "BadProof" } }));
    await promotion;
    const stored = readPersonhoodRegistration(CANDIDATE);
    expect(stored).toMatchObject({ status: "stopped", notIncluded: true, attempts: 4, nonce: 6 });
    expect(stored).not.toHaveProperty("retrySoon");
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(stored!.at + stopBackoffMs(4) - 1);
    await expect(attemptPersonhoodRegistration(CANDIDATE, { source: "auto" })).resolves.toMatchObject({ kind: "not-ready" });
    vi.setSystemTime(stored!.at + stopBackoffMs(4));
    await expect(attemptPersonhoodRegistration(CANDIDATE, { source: "auto" })).resolves.toMatchObject({ kind: "registered" });
  });

  it("retries a definitive rejection after ten seconds even with earlier failures", async () => {
    writePersonhoodRegistration(CANDIDATE, {
      status: "stopped", kind: "failed", attempts: 3, candidate: CANDIDATE, at: Date.now() - 600_000, nonce: 6,
    });
    const { promotion, events } = await broadcastPromotion();
    events.error(new InvalidTxError({ type: "Invalid", value: { type: "Stale" } }));
    await promotion;
    const stored = readPersonhoodRegistration(CANDIDATE);
    expect(stored).toMatchObject({ status: "stopped", notIncluded: true, attempts: 4, nonce: 6 });
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(stored!.at + 9_999);
    await expect(attemptPersonhoodRegistration(CANDIDATE, { source: "auto" })).resolves.toMatchObject({ kind: "not-ready" });
    vi.setSystemTime(stored!.at + 10_000);
    await expect(attemptPersonhoodRegistration(CANDIDATE, { source: "auto" })).resolves.toMatchObject({ kind: "registered" });
  });

  it("treats a pre-broadcast validity rejection as failed", async () => {
    const { watchTransactionSubmission } = await vi.importActual<typeof TransactionSubmission>(
      "@humanity/shared/chain/transaction-submission.ts",
    );
    mocks.watchTransactionSubmission.mockImplementationOnce((_tx, signer, options, watch) => {
      const events = new Subject<TxEvent>();
      const result = watchTransactionSubmission({ createSubmitAndWatch: () => events }, signer, options, watch);
      events.error(new InvalidTxError({ type: "Invalid", value: { type: "Stale" } }));
      return result;
    });
    await expect(attemptPersonhoodRegistration(CANDIDATE, { source: "auto" })).resolves.toMatchObject({ kind: "failed" });
    expect(readPersonhoodRegistration(CANDIDATE)).toMatchObject({ status: "stopped", kind: "failed" });
  });

  it.each([
    ["disconnected", new Error("subscription dropped")], ["dropped", { type: "Dropped" }],
    ["usurped", { event: "usurped", value: "0xother" }], ["untyped invalid", { type: "Invalid" }],
  ] as const)("keeps the receipt and nonce for an uncertain report: %s", async (_label, error) => {
    const { promotion, events, txHash } = await broadcastPromotion();
    events.error(error);
    await expect(promotion).resolves.toMatchObject({ kind: "registered", confirmed: false });
    expect(readPersonhoodRegistration(CANDIDATE)).toMatchObject({ status: "sent", txHash, nonce: 7 });
  });

  it.each([["Stale", true], ["BadProof", undefined]] as const)(
    "settles a retracted inclusion rejected as %s with the matching retry hint", async (type, retrySoon) => {
      const { promotion, events, include, txHash } = await broadcastPromotion();
      include();
      await promotion;
      events.next({ type: "notInBestBlock", txHash });
      events.error(new InvalidTxError({ type: "Invalid", value: { type } }));
      await vi.waitFor(() => expect(readPersonhoodRegistration(CANDIDATE)?.status).toBe("stopped"));
      const stored = readPersonhoodRegistration(CANDIDATE);
      expect(stored).toMatchObject({ kind: "failed", notIncluded: true });
      expect(stored?.status === "stopped" ? stored.retrySoon : "not stopped").toBe(retrySoon);
    });

  it("releases a retracted inclusion only after the terminal pool rejection", async () => {
    const { promotion, events, include, txHash } = await broadcastPromotion();
    include();
    await promotion;
    events.next({ type: "notInBestBlock", txHash });
    expect(readPersonhoodRegistration(CANDIDATE)?.status).toBe("sent");
    events.error(new InvalidTxError({ type: "Invalid", value: { type: "Stale" } }));
    await vi.waitFor(() => expect(readPersonhoodRegistration(CANDIDATE)?.status).toBe("stopped"));
    expect(readPersonhoodRegistration(CANDIDATE)?.nonce).toBeUndefined();
  });

  it("settles a retracted promotion after a weekly submission held the lock for two minutes", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    const { promotion, events, include, txHash } = await broadcastPromotion();
    include();
    await promotion;
    const lockName = "humanity.game-account-submit." + CANDIDATE;
    const acquired = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const weekly = locks.request(lockName, () => { acquired.resolve(); return release.promise; });
    try {
      await acquired.promise;
      events.next({ type: "notInBestBlock", txHash });
      events.error(new InvalidTxError({ type: "Invalid", value: { type: "Stale" } }));
      await vi.advanceTimersByTimeAsync(120_001);
      expect(readPersonhoodRegistration(CANDIDATE)?.status).toBe("sent");
    } finally {
      release.resolve();
      await weekly;
    }
    await locks.request(lockName, () => {});
    expect(readPersonhoodRegistration(CANDIDATE)).toMatchObject({ status: "stopped", kind: "failed" });
    expect(readPersonhoodRegistration(CANDIDATE)?.nonce).toBeUndefined();
  });

  it.each(["direct finality", "after inclusion"])("keeps the growing dispatch-failure backoff across reloads: %s", async (path) => {
    writePersonhoodRegistration(CANDIDATE, {
      status: "stopped", kind: "failed", attempts: 1, candidate: CANDIDATE, at: Date.now() - 60_000, nonce: 6,
    });
    const { promotion, events, txHash } = await broadcastPromotion();
    const failure = { txHash, ok: false as const, dispatchError: { type: "Other", value: undefined }, events: [], block: { hash: "0xbeef", number: 42, index: 0 } };
    if (path === "after inclusion") {
      events.next({ ...failure, type: "inBestBlock" });
      await promotion;
    }
    events.next({ ...failure, type: "finalized" });
    await promotion;
    await locks.request("humanity.game-account-submit." + CANDIDATE, () => {});
    const stored = readPersonhoodRegistration(CANDIDATE);
    expect(stored).toMatchObject({ status: "stopped", kind: "failed", attempts: 2, nonce: 7 });
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(stored!.at + 29_999);
    await expect(attemptPersonhoodRegistration(CANDIDATE, { source: "auto" })).resolves.toMatchObject({ kind: "not-ready" });
    expect(mocks.watchTransactionSubmission).toHaveBeenCalledOnce();
    vi.setSystemTime(stored!.at + 30_000);
    await expect(attemptPersonhoodRegistration(CANDIDATE, { source: "auto" })).resolves.toMatchObject({ kind: "registered" });
  });

  it("releases the account on best-block inclusion before finality", async () => {
    const { promotion, events, include } = await broadcastPromotion();
    const acquired = vi.fn();
    const next = locks.request("humanity.game-account-submit." + CANDIDATE, acquired);
    try {
      expect((await locks.query()).pending?.map((lock) => lock.name)).toContain("humanity.game-account-submit." + CANDIDATE);
      expect(mocks.info).toHaveBeenCalledWith(expect.any(String), { submissionSecondsLeft: expect.any(Number) });
      include();
      await vi.waitFor(() => expect(acquired).toHaveBeenCalledOnce());
    } finally {
      events.complete();
      await Promise.all([promotion, next]);
    }
  });

  it("keeps only a sent receipt when a promotion disappears from the best chain", async () => {
    const { promotion, events, include, txHash } = await broadcastPromotion();
    try {
      include();
      events.next({ type: "notInBestBlock", txHash });
      await vi.waitFor(() => expect(mutationJournal().map((entry) => entry.outcome)).toEqual(["submitted", "unknown"]));
      expect(readPersonhoodRegistration(CANDIDATE)).toMatchObject({ status: "sent", txHash });
      await expect(promotion).resolves.toMatchObject({ kind: "registered", confirmed: false, txHash });
    } finally {
      events.complete();
      await promotion;
    }
  });

  it("hands the signed promotion nonce to the next tab in the membership receipt", async () => {
    const { promotion, events, include, txHash } = await broadcastPromotion();
    include();
    await promotion;
    events.complete();
    expect(readPersonhoodRegistration(CANDIDATE)).toMatchObject({ status: "sent", txHash, nonce: 7 });
  });

  it.each(["removed", "finalized"])("holds a failed best-block dispatch until its outcome is known: %s", async (outcome) => {
    const { promotion, events, txHash } = await broadcastPromotion();
    const failure = { txHash, ok: false as const, dispatchError: { type: "Other", value: undefined }, events: [], block: { hash: "0xbeef", number: 42, index: 0 } };
    try {
      events.next({ ...failure, type: "inBestBlock" });
      await promotion;
      expect(readPersonhoodRegistration(CANDIDATE)).toMatchObject({ status: "sent", txHash });
      expect(mutationJournal().at(-1)?.outcome).toBe("unknown");
      if (outcome === "removed") {
        events.next({ type: "notInBestBlock", txHash });
        vi.spyOn(Date, "now").mockReturnValue(Date.now() + 11_000);
        await expect(attemptPersonhoodRegistration(CANDIDATE, { source: "auto" })).resolves.toMatchObject({ kind: "not-ready" });
        expect(readPersonhoodRegistration(CANDIDATE)).toMatchObject({ status: "sent", txHash });
      } else {
        events.next({ ...failure, type: "finalized" });
        await vi.waitFor(() => expect(readPersonhoodRegistration(CANDIDATE)).toMatchObject({ status: "stopped", kind: "failed", nonce: 7 }));
        expect(mutationJournal().at(-1)?.outcome).toBe("failed");
      }
    } finally { events.complete(); vi.restoreAllMocks(); }
  });

  it("asks the chain first, and sends nothing for a candidate it has nothing to register for", async () => {
    mocks.readRegistrationEligibility.mockResolvedValue({
      ok: true,
      value: { participant: {}, personhoodThreshold: 6, readyToRegister: false },
    });
    await expect(run()).resolves.toMatchObject({ kind: "not-ready" });
    expect(mocks.readRegistrationEligibility.mock.calls[0]?.[1]).toEqual({
      registrant: { tag: "Account", accountAddress: CANDIDATE },
    });
    expect(listRingVrfKeys).not.toHaveBeenCalled();
    expect(ringVrfSign).not.toHaveBeenCalled();
    expect(mocks.watchTransactionSubmission).not.toHaveBeenCalled();
  });

  it("does not send blind when the eligibility read fails", async () => {
    mocks.readRegistrationEligibility.mockResolvedValue({ ok: false, error: new Error("rpc") });
    // Nothing was asked or signed: a quiet stop, not a spent attempt.
    await expect(run()).resolves.toEqual({ kind: "read-failed", detail: expect.stringContaining("rpc") });
    expect(listRingVrfKeys).not.toHaveBeenCalled();
    expect(mocks.watchTransactionSubmission).not.toHaveBeenCalled();
  });

  it("reports a failed game read before the host is asked as a read failure and keeps the receipt", async () => {
    writePersonhoodRegistration(CANDIDATE, {
      status: "stopped", kind: "failed", attempts: 2, candidate: CANDIDATE, at: Date.now() - 600_000, nonce: 6,
    });
    const before = readPersonhoodRegistration(CANDIDATE);
    mocks.readCurrentGame.mockResolvedValue({ ok: false, error: new Error("game RPC unavailable") });
    await expect(attemptPersonhoodRegistration(CANDIDATE, { source: "auto" }))
      .resolves.toMatchObject({ kind: "read-failed", detail: expect.stringContaining("game RPC unavailable") });
    expect(listRingVrfKeys).not.toHaveBeenCalled();
    expect(readPersonhoodRegistration(CANDIDATE)).toEqual(before);
  });

  it("clears an expired hold that never signed once the chain has nothing to register", async () => {
    writePersonhoodRegistration(CANDIDATE, { status: "sending", candidate: CANDIDATE, at: Date.now() - 600_001 });
    mocks.readRegistrationEligibility.mockResolvedValue({
      ok: true, value: { participant: {}, personhoodThreshold: 6, readyToRegister: false },
    });
    await expect(attemptPersonhoodRegistration(CANDIDATE, { source: "auto" })).resolves.toMatchObject({ kind: "not-ready" });
    expect(readPersonhoodRegistration(CANDIDATE)).toBeNull();
  });

  it("keeps an expired hold that carries a signed nonce when the chain has nothing to register", async () => {
    const hold = { status: "sending" as const, candidate: CANDIDATE, at: Date.now() - 600_001, nonce: 7 };
    writePersonhoodRegistration(CANDIDATE, hold);
    mocks.readRegistrationEligibility.mockResolvedValue({
      ok: true, value: { participant: {}, personhoodThreshold: 6, readyToRegister: false },
    });
    await attemptPersonhoodRegistration(CANDIDATE, { source: "auto" });
    expect(readPersonhoodRegistration(CANDIDATE)).toEqual(hold);
  });

  it("mints the people key at index 0 when the host holds none, then uses it", async () => {
    listRingVrfKeys
      .mockReturnValueOnce(result(true, []))
      .mockReturnValue(result(true, [peopleKey()]));
    registerRingVrfKey.mockReturnValue(result(true, MEMBER_KEY));
    await expect(run()).resolves.toMatchObject({ kind: "registered" });
    expect(registerRingVrfKey).toHaveBeenCalledWith(0, membershipRingLocation(network));
  });

  it("reports an Unsupported host (native iOS) without minting or sending", async () => {
    listRingVrfKeys.mockReturnValue(result(false, UNSUPPORTED));
    await expect(run()).resolves.toMatchObject({
      kind: "unsupported-host",
      reason: REGISTER_UNSUPPORTED_MESSAGE,
    });
    expect(registerRingVrfKey).not.toHaveBeenCalled();
    expect(ringVrfSign).not.toHaveBeenCalled();
    expect(mocks.watchTransactionSubmission).not.toHaveBeenCalled();
  });

  it("reports Unsupported from ringVrfSign as an unsupported host too", async () => {
    ringVrfSign.mockReturnValue(result(false, { tag: "Unsupported" }));
    await expect(run()).resolves.toMatchObject({ kind: "unsupported-host" });
    expect(mocks.watchTransactionSubmission).not.toHaveBeenCalled();
  });

  it("reports a declined signature as refused, and sends nothing", async () => {
    ringVrfSign.mockReturnValue(result(false, { tag: "Rejected" }));
    await expect(run()).resolves.toMatchObject({
      kind: "refused",
      reason: REGISTER_REFUSED_MESSAGE,
    });
    expect(mocks.watchTransactionSubmission).not.toHaveBeenCalled();
  });

  it("reports a declined transaction signature as refused", async () => {
    mocks.watchTransactionSubmission.mockRejectedValue(
      new TransactionSubmissionError("signing", "safe", "user cancelled"),
    );
    await expect(run()).resolves.toMatchObject({ kind: "refused", detail: "user cancelled" });
  });

  it("never touches the host from a deploy that is not the personhood product", async () => {
    mocks.isPersonhoodProduct.mockReturnValue(false);
    await expect(run()).resolves.toMatchObject({ kind: "not-personhood-product" });
    expect(mocks.getAccountsProvider).not.toHaveBeenCalled();
  });

  it("hands the broadcast hash to the receipt store before returning an unconfirmed promotion", async () => {
    const broadcast = Promise.withResolvers<string>();
    const disconnected = Promise.withResolvers<void>();
    mocks.watchTransactionSubmission.mockImplementationOnce(async (_tx, _signer, _options, watch) => {
      watch.onBroadcast("0xbeef");
      await disconnected.promise;
      return { status: "unknown", txHash: "0xbeef", detail: "timeout" };
    });
    const promotion = run(undefined, broadcast.resolve);
    expect(await broadcast.promise).toBe("0xbeef");
    disconnected.resolve();
    await expect(promotion).resolves.toMatchObject({ kind: "registered", confirmed: false, txHash: "0xbeef" });
  });

  it("fails on a signature of the wrong width rather than spending the allowance", async () => {
    ringVrfSign.mockReturnValue(result(true, new Uint8Array(96)));
    await expect(run()).resolves.toMatchObject({ kind: "failed" });
    expect(register).not.toHaveBeenCalled();
  });
});
