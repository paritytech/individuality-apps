// @vitest-environment jsdom
// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { locks } from "node:worker_threads";
import type * as Individuality from "@humanity/shared/chain/individuality.ts";
import type * as TransactionSubmission from "@humanity/shared/chain/transaction-submission.ts";

const mocks = vi.hoisted(() => ({
  getAccountsProvider: vi.fn(),
  promotionRecord: vi.fn(),
  readRegistrationEligibility: vi.fn(),
  isPersonhoodProduct: vi.fn(() => true),
  watchTransactionSubmission: vi.fn(),
  withScoreParticipant: vi.fn((signer: unknown) => ({ wrapped: signer })),
}));

vi.mock("@humanity/shared/chain/host-api.ts", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getAccountsProvider: mocks.getAccountsProvider,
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
}));
vi.mock("@humanity/shared/chain/transaction-submission.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof TransactionSubmission>()),
  watchTransactionSubmission: mocks.watchTransactionSubmission,
}));
vi.mock("@humanity/shared/logging/logger.ts", () => ({
  loggerFor: () => ({ error: vi.fn(), info: vi.fn(), warning: vi.fn(), debug: vi.fn() }),
}));

vi.mock("@features/card/storage/personhood-registration-store.ts", () => ({ readPersonhoodRegistration: mocks.promotionRecord }));
vi.mock("@features/card/chain/communication-key.ts", () => ({ communicationIdentifier: async () => new Uint8Array(65) }));
vi.mock("@features/card/chain/game-registration-read.ts", () => ({ readBlockingGameRegistration: async () => null, ownGameRegistration: { write: async () => {} } }));

import {
  REGISTER_REFUSED_MESSAGE,
  REGISTER_UNSUPPORTED_MESSAGE,
  registerPersonhood,
} from "@features/card/chain/register-personhood.ts";
import { pendingWeeklySubmission } from "@features/card/chain/pending-weekly-submission.ts";
import { membershipPromotionSettled } from "@features/card/chain/membership-settlement.ts";
import { renewGameRegistration } from "@features/card/chain/renew-game-registration.ts";
import type { GameRegistrationCapabilities } from "@parity/product-sdk-individuality";
import type { SignUpFlowChain } from "@individuality/sign-up";
import { membershipRingLocation, registerMessage } from "@humanity/shared/chain/individuality.ts";
import type { NetworkConfig } from "@humanity/shared/chain/networks.ts";
import { TransactionSubmissionError } from "@humanity/shared/chain/transaction-submission.ts";

const GENESIS = `0x${"33".repeat(32)}`;
const network = { peopleChain: { genesisHash: GENESIS } } as unknown as NetworkConfig;
/** Alice: any valid SS58 address works as the candidate. */
const CANDIDATE = "5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY";
const CANDIDATE_SIGNER = { publicKey: new Uint8Array(32), signBytes: vi.fn(), signTx: vi.fn() };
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
  vi.clearAllMocks();
  finalizedBlock.mockResolvedValue({ hash: "finalized", number: 102 });
  accountNonce.mockReset().mockResolvedValue(7);
  mocks.promotionRecord.mockReset().mockReturnValue(null);
  mocks.isPersonhoodProduct.mockReturnValue(true);
  mocks.getAccountsProvider.mockResolvedValue(provider);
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
  it.each(["finalized", "unknown"] as const)("waits for membership before preparing the draw proof when the watcher returns %s", async (status) => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    const scoreSigned = Promise.withResolvers<void>();
    const includeScore = Promise.withResolvers<void>();
    const signed: [string, number][] = [];
    let nonce = 7;
    let recognition = "candidate";
    mocks.watchTransactionSubmission.mockImplementationOnce(async (tx, _signer, _opts, watch) => {
      expect(tx).toBe(TX);
      signed.push(["Score.register", nonce]);
      watch.onBroadcast("0xfeed");
      scoreSigned.resolve();
      if (status === "unknown") return { status, txHash: "0xfeed", detail: "watch disconnected" };
      await includeScore.promise;
      return { status: "finalized", txHash: "0xfeed" };
    });
    const membershipStage = vi.fn();
    const queriedRecognition = Promise.withResolvers<void>();
    const promotion = run(membershipStage, (txHash) => {
      mocks.promotionRecord.mockReturnValue({ status: "sent", txHash, candidate: CANDIDATE, at: Date.now() });
      mocks.readRegistrationEligibility.mockImplementation(async () => {
        queriedRecognition.resolve();
        return { ok: true, value: { participant: { recognition: recognition === "member" ? "Recognized" : "NotRecognized" } } };
      });
    });
    await scoreSigned.promise;

    const ends = Math.floor(Date.now() / 1000) + 60;
    const seat = { open: true, path: "returning", requirement: { gameIndex: 344 } };
    const signer = Object.assign(vi.fn(), { publicKey: new Uint8Array(32), signBytes: vi.fn() });
    const prepared: string[] = [];
    const chain = {
      game: async () => ({ index: 344, state: { type: "Registration" }, registration_ends: ends }),
      seat: async () => seat,
      player: async () => ({ registered: false }),
      register: async (caps: GameRegistrationCapabilities) => {
        // The SDK chooses the draw proof for the current recognition.
        prepared.push(recognition);
        const tx = { proofFor: recognition };
        const result = await caps.submit(tx as never, signer, { waitFor: "finalized" });
        return result.ok ? result : { ...result, error: result.code };
      },
    } as unknown as SignUpFlowChain;
    const capabilities = {
      account: { address: CANDIDATE },
      submit: async (tx: { proofFor: string }) => {
        const signedNonce = nonce;
        signed.push(["Game.sign_up_with_account", signedNonce]);
        await promotion;
        if (signedNonce !== nonce) return { ok: false, code: "Invalid.Stale" };
        if (tx.proofFor !== recognition) return { ok: false, code: "InvalidAirdropVrfVariantForRecognition" };
        return { ok: true };
      },
    } as unknown as GameRegistrationCapabilities;
    const renewal = renewGameRegistration(chain, capabilities,
      { owner: "owner", index: 344, ends, signal: new AbortController().signal }, async () => true, async () => {},
      (signal) => membershipPromotionSettled(promotionArgs.client, promotionArgs.api, "owner", CANDIDATE, signal),
      pendingWeeklySubmission(promotionArgs, CANDIDATE));
    // Allow the renewal to start before the block includes the promotion.
    if (status === "unknown") {
      expect(await promotion).toMatchObject({ confirmed: false, txHash: "0xfeed" });
      await queriedRecognition.promise;
      await new Promise<void>((resolve) => setImmediate(resolve));
      await vi.advanceTimersByTimeAsync(2_001);
      await new Promise<void>((resolve) => setImmediate(resolve));
      expect(prepared).toEqual([]);
      expect(mocks.readRegistrationEligibility.mock.calls.length).toBeGreaterThanOrEqual(3);
    }
    recognition = "member";
    nonce++;
    includeScore.resolve();
    expect(await promotion).toMatchObject({ confirmed: status === "finalized", txHash: "0xfeed" });
    expect(membershipStage).toHaveBeenCalledWith("broadcast Score.register 0xfeed; waiting for finality");
    await vi.advanceTimersByTimeAsync(2_001);
    expect(await renewal).toBe("registered");
    expect(prepared).toEqual(["member"]);
    expect(signed).toEqual([["Score.register", 7], ["Game.sign_up_with_account", 8]]);
  });

  it.each(["finalized", "disconnected", "expired", "rejected"] as const)(
    "queues promotion after cancelling a broadcast weekly registration whose watcher is %s", async (status) => {
      vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
      const broadcast = Promise.withResolvers<void>();
      const endWatch = Promise.withResolvers<void>();
      const controller = new AbortController();
      const signed: [string, number][] = [];
      let nonce = 7;
      let expiresAt = 0;
      accountNonce.mockImplementation(async () => nonce);
      const ends = Math.floor(Date.now() / 1000) + 300;
      const seat = { open: true, path: "returning", requirement: { gameIndex: 344 } };
      const signer = Object.assign(async (_payload: object, opts: { nonce: number; mortality?: { at: { number: number }; period: number } }) => {
        if (opts.mortality) expiresAt = opts.mortality.at.number + opts.mortality.period;
        signed.push(["weekly", opts.nonce]);
        return "signed";
      }, { publicKey: new Uint8Array(32), signBytes: vi.fn() });
      const host = {
        account: { address: CANDIDATE },
        submit: async (_tx: object, sign: typeof signer, options: { onBroadcast(): void }) => {
          // PAPI supplies an empty extension list and a pinned best block to the real signer.
          await sign({ context: { bestBlockHash: "best", bestBlockHeight: 100 }, extensions: [] }, { nonce });
          options.onBroadcast();
          broadcast.resolve();
          await endWatch.promise;
          if (status === "disconnected" || status === "expired") return { ok: false, code: "Timeout", landingUnknown: true };
          if (status === "rejected") return { ok: false, code: "Invalid.Payment" };
          nonce++;
          return { ok: true };
        },
      };
      const chain = {
        game: async () => ({ index: 344, state: { type: "Registration" }, registration_ends: ends }),
        seat: async () => seat,
        player: async () => ({ registered: false }),
        register: async (caps: typeof host, _id: Uint8Array, options: { onBroadcast(): void }) =>
          caps.submit(TX, signer, options),
      } as unknown as SignUpFlowChain;
      const renewal = renewGameRegistration(chain, host as unknown as GameRegistrationCapabilities,
        { owner: "owner", index: 344, ends, signal: controller.signal }, async () => true, async () => {}, async () => true,
        pendingWeeklySubmission(promotionArgs, CANDIDATE));
      await broadcast.promise;
      mocks.watchTransactionSubmission.mockImplementationOnce(async () => {
        signed.push(["promotion", nonce]);
        return { status: "finalized", txHash: "0xfeed" };
      });
      const queued = Promise.withResolvers<void>();
      const promotion = run((stage) => { if (stage.startsWith("submit:")) queued.resolve(); });
      await queued.promise;
      controller.abort();
      try {
        expect(await renewal).toBe("unknown");
        await new Promise<void>((resolve) => setImmediate(resolve));
        expect(signed).toEqual([["weekly", 7]]);
        endWatch.resolve();
        if (status === "disconnected" || status === "expired") {
          expect(expiresAt).toBeGreaterThan(100);
          finalizedBlock.mockResolvedValue({ hash: "finalized", number: expiresAt - 1 });
          await new Promise<void>((resolve) => setImmediate(resolve));
          await vi.advanceTimersByTimeAsync(2_001);
          expect(accountNonce).toHaveBeenCalledWith(CANDIDATE, expect.objectContaining({ at: "finalized" }));
          expect(signed).toEqual([["weekly", 7]]);
          if (status === "expired") finalizedBlock.mockResolvedValue({ hash: "next", number: expiresAt });
          else nonce++;
          await vi.advanceTimersByTimeAsync(2_001);
        }
        await expect(promotion).resolves.toMatchObject({ confirmed: true, txHash: "0xfeed" });
        expect(signed).toEqual([["weekly", 7], ["promotion", status === "rejected" || status === "expired" ? 7 : 8]]);
      } finally {
        endWatch.resolve();
      }
    },
  );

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
    expect(mocks.withScoreParticipant).toHaveBeenCalledWith(CANDIDATE_SIGNER);
    expect(mocks.watchTransactionSubmission.mock.calls[0]?.slice(0, 2)).toEqual([
      TX,
      { wrapped: CANDIDATE_SIGNER },
    ]);
    expect(registerRingVrfKey).not.toHaveBeenCalled();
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
    await expect(run()).resolves.toMatchObject({ kind: "failed" });
    expect(mocks.watchTransactionSubmission).not.toHaveBeenCalled();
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
