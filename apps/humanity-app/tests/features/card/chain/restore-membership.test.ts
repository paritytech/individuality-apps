// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/** The restore asks the chain itself before it sends: the standing at the
 *  best block. Nothing the caller holds decides. It goes as soon as that
 *  standing allows, a sign-up window open or not, and never alongside a
 *  sign-up: it marks itself on its way for the chat worker first, then reads
 *  the sign-up records of every surface, and sends only while none is on
 *  its way (the two share the account's fee-free allowance, one at a time). */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { HUMANITY_RESTORE_KEY, RESTORE_SENDING_TTL_MS, liveRestoreMark, type JSONStorage } from "@individuality/shared-records";
import type { ChainStanding } from "@individuality/standing";
import type * as StandingChain from "@individuality/standing/chain";
import type * as HostApi from "@humanity/shared/chain/host-api.ts";
import type * as Individuality from "@humanity/shared/chain/individuality.ts";
import type * as TransactionSubmission from "@humanity/shared/chain/transaction-submission.ts";

const mocks = vi.hoisted(() => ({
  readChainStanding: vi.fn(),
  readCurrentGame: vi.fn(),
  readSignUpOnItsWay: vi.fn(),
  individualityChain: vi.fn((client: unknown, api: unknown) => ({ client, individuality: api })),
  watchTransactionSubmission: vi.fn(),
  isPersonhoodProduct: vi.fn(() => true),
  stored: new Map<string, unknown>(),
  writeFails: false,
  writeHangs: false,
  /** Lets the writes held by `writeHangs` go, failing, so the store's queue moves on. */
  hung: [] as (() => void)[],
}));

vi.mock("@individuality/standing/chain", async (importOriginal) => ({
  ...(await importOriginal<typeof StandingChain>()),
  readChainStanding: mocks.readChainStanding,
}));
vi.mock("@humanity/shared/chain/individuality.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof Individuality>()),
  individualityChain: mocks.individualityChain,
  readCurrentGame: mocks.readCurrentGame,
  withScoreParticipant: (signer: unknown) => ({ wrapped: signer }),
}));
vi.mock("@humanity/shared/chain/transaction-submission.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof TransactionSubmission>()),
  watchTransactionSubmission: mocks.watchTransactionSubmission,
}));
vi.mock("@humanity/shared/chain/host-api.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof HostApi>()),
  getHostLocalStorage: async (): Promise<JSONStorage> => ({
    readJSON: async (key) => mocks.stored.get(key) ?? null,
    writeJSON: async (key, value) => {
      if (mocks.writeFails) throw new Error("storage refused the write");
      if (mocks.writeHangs) return new Promise<void>((_resolve, reject) => mocks.hung.push(() => reject(new Error("let go"))));
      mocks.stored.set(key, value);
    },
  }),
}));
vi.mock("@features/card/chain/game-registration-read.ts", () => ({
  readSignUpOnItsWay: mocks.readSignUpOnItsWay,
}));
vi.mock("@humanity/shared/identity/product-domain.ts", () => ({
  isPersonhoodProduct: mocks.isPersonhoodProduct,
  personhoodProductId: () => "peopl.paseo",
}));
vi.mock("@humanity/shared/logging/logger.ts", () => ({
  loggerFor: () => ({ error: vi.fn(), info: vi.fn(), warning: vi.fn(), debug: vi.fn() }),
}));

import { restoreMembership } from "@features/card/chain/register-personhood.ts";

const CANDIDATE = "5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY";
const BEST = { hash: "0xbe57", number: 500, parent: "0xbe56" };
const GENESIS = "0x9e0e5";
/** The restore's mark for the chat worker, as the worker reads it. */
const mark = () => liveRestoreMark(mocks.stored.get(HUMANITY_RESTORE_KEY), { genesis: GENESIS, account: CANDIDATE }, Date.now());
const TX = { kind: "score-register-none" };
const register = vi.fn(() => TX);
const getBestBlocks = vi.fn(async () => [BEST]);
const args = {
  api: { tx: { Score: { register } } },
  client: { getBestBlocks, getUnsafeApi: () => ({}) },
  network: { peopleChain: { genesisHash: GENESIS } },
  candidate: { address: CANDIDATE, signer: {} },
} as unknown as Parameters<typeof restoreMembership>[0];


/** Suspended by the score, the score at the threshold, seated among the players: the restore is ready. */
const suspendedReady = (seat: ChainStanding["seat"] = { list: "players", registration: "NotRegistered" }) => ({
  standing: {
    at: { hash: BEST.hash, number: BEST.number, timestampMs: Date.now() },
    row: {
      participant: {
        score: 6,
        streak: { tag: "Attended", count: 1 },
        attendanceHistory: 0b1111_1100,
        reachedPersonhood: false,
        hasEverReachedPersonhood: true,
        recognition: "Suspended",
        newlyRecognized: false,
        lastAttendedGame: 6,
      },
      tenureGames: 4,
    },
    seat,
    ring: null,
  } satisfies ChainStanding,
  tier: { personhoodThreshold: 6, absence: { allowedMisses: 1, window: 2 } },
});

beforeEach(() => {
  vi.clearAllMocks();
  mocks.isPersonhoodProduct.mockReturnValue(true);
  getBestBlocks.mockResolvedValue([BEST]);
  mocks.readChainStanding.mockResolvedValue(suspendedReady());
  mocks.readSignUpOnItsWay.mockResolvedValue(false);
  mocks.stored.clear();
  mocks.writeFails = false;
  mocks.writeHangs = false;
  mocks.watchTransactionSubmission.mockResolvedValue({ status: "finalized", txHash: "0xre", events: [] });
});

describe("restoreMembership", () => {
  it("reads the standing at the best block and sends Score.register with no key, a game or none", async () => {
    await expect(restoreMembership(args)).resolves.toEqual({ kind: "registered", confirmed: true, txHash: "0xre", candidate: CANDIDATE });

    expect(mocks.readChainStanding).toHaveBeenCalledWith(args.client, { account: CANDIDATE, at: { hash: BEST.hash, number: BEST.number }, ring: "skip" });
    // the sign-up window is not the restore's to wait on: no game is read at all
    expect(mocks.readCurrentGame).not.toHaveBeenCalled();
    expect(register).toHaveBeenCalledWith({});
    expect(mocks.watchTransactionSubmission).toHaveBeenCalledTimes(1);
  });

  it("marks itself on its way before it reads the sign-ups, and leaves the mark sent once out", async () => {
    let markWhenRead: unknown = undefined;
    mocks.readSignUpOnItsWay.mockImplementation(async () => {
      markWhenRead = mark();
      return false;
    });
    mocks.watchTransactionSubmission.mockImplementation(async (_tx, _signer, _extra, options: { onBroadcast?: (hash: string) => void }) => {
      options.onBroadcast?.("0xre");
      return { status: "finalized", txHash: "0xre", events: [] };
    });

    await expect(restoreMembership(args)).resolves.toMatchObject({ kind: "registered" });

    expect(markWhenRead).toMatchObject({ account: CANDIDATE, phase: "sending" });
    // the worker holds its sign-up a few blocks more, while the allowance recovers
    expect(mark()).toMatchObject({ account: CANDIDATE, phase: "sent" });
  });

  it("waits while a sign-up of any surface is on its way, and takes its mark back", async () => {
    mocks.readSignUpOnItsWay.mockResolvedValue(true);
    await expect(restoreMembership(args)).resolves.toEqual({ kind: "not-ready", detail: expect.stringContaining("waits on sign-up") });
    expect(mocks.watchTransactionSubmission).not.toHaveBeenCalled();
    expect(mark()).toBeNull();
  });

  it("waits while the sign-up records cannot be read", async () => {
    mocks.readSignUpOnItsWay.mockResolvedValue(null);
    await expect(restoreMembership(args)).resolves.toEqual({ kind: "not-ready", detail: expect.stringContaining("waits on sign-up-unread") });
    expect(mocks.watchTransactionSubmission).not.toHaveBeenCalled();
    expect(mark()).toBeNull();
  });

  it("sends nothing, and marks nothing, for a seat archived since the card was read: parked, it takes games first", async () => {
    mocks.readChainStanding.mockResolvedValue(suspendedReady({ list: "archived", archivedSince: 400 }));
    await expect(restoreMembership(args)).resolves.toEqual({ kind: "not-ready", detail: expect.stringContaining("needs-games") });
    expect(mocks.readSignUpOnItsWay).not.toHaveBeenCalled();
    expect(mocks.watchTransactionSubmission).not.toHaveBeenCalled();
    expect(mocks.stored.has(HUMANITY_RESTORE_KEY)).toBe(false);
  });

  it("sends nothing when the mark cannot be written: the chat could not see it", async () => {
    mocks.writeFails = true;
    await expect(restoreMembership(args)).resolves.toMatchObject({ kind: "failed" });
    expect(mocks.readSignUpOnItsWay).not.toHaveBeenCalled();
    expect(mocks.watchTransactionSubmission).not.toHaveBeenCalled();
  });

  it("takes the mark back when nothing went out, and keeps it once the restore was broadcast", async () => {
    mocks.watchTransactionSubmission.mockRejectedValueOnce(new Error("signer gone"));
    await expect(restoreMembership(args)).resolves.toMatchObject({ kind: "failed" });
    expect(mark()).toBeNull();

    mocks.watchTransactionSubmission.mockImplementationOnce(async (_tx, _signer, _extra, options: { onBroadcast?: (hash: string) => void }) => {
      options.onBroadcast?.("0xre");
      throw new Error("dropped after broadcast");
    });
    await expect(restoreMembership(args)).resolves.toMatchObject({ kind: "failed" });
    expect(mark()).toMatchObject({ phase: "sent" });
  });

  it("sends nothing when host storage never answers the mark, and holds nothing up past a few seconds", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      mocks.writeHangs = true;
      const restored = restoreMembership(args);
      await vi.advanceTimersByTimeAsync(5_000);
      // the clear of a mark that may still land is bounded as well
      await vi.advanceTimersByTimeAsync(5_000);
      await expect(restored).resolves.toMatchObject({ kind: "failed", detail: expect.stringContaining("restore mark") });
      expect(mocks.readSignUpOnItsWay).not.toHaveBeenCalled();
      expect(mocks.watchTransactionSubmission).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
      for (const letGo of mocks.hung.splice(0)) letGo();
    }
  });

  it("keeps the mark of a restore that went out as the page stopped it", async () => {
    const stopped = new AbortController();
    const onBroadcast = vi.fn();
    mocks.watchTransactionSubmission.mockImplementationOnce(async (_tx, _signer, _extra, options: { onBroadcast?: (hash: string) => void }) => {
      stopped.abort();
      options.onBroadcast?.("0xre");
      throw new Error("the watch was stopped");
    });
    const signer = Object.assign(vi.fn(), { publicKey: new Uint8Array(32), signBytes: vi.fn() });
    const candidate = { ...args.candidate, signer } as unknown as typeof args.candidate;
    await expect(restoreMembership({ ...args, candidate, signal: stopped.signal, onBroadcast })).rejects.toThrow();
    await vi.waitFor(() => expect(mark()).toMatchObject({ phase: "sent" }));
    // the page heard nothing of it, but the chat's sign-up still waits on it
    expect(onBroadcast).not.toHaveBeenCalled();
    expect(mark()).toMatchObject({ phase: "sent" });
  });

  it("holds the chat's sign-up for minutes at most, should Humanity stop mid-send", async () => {
    mocks.watchTransactionSubmission.mockImplementation(() => new Promise(() => undefined));
    void restoreMembership(args);
    await vi.waitFor(() => expect(mark()).toMatchObject({ phase: "sending" }));
    const stored = mocks.stored.get(HUMANITY_RESTORE_KEY);
    expect(liveRestoreMark(stored, { genesis: GENESIS, account: CANDIDATE }, Date.now() + RESTORE_SENDING_TTL_MS + 1)).toBeNull();
  });

  it("never sends from a deploy that is not the personhood product", async () => {
    mocks.isPersonhoodProduct.mockReturnValue(false);
    await expect(restoreMembership(args)).resolves.toMatchObject({ kind: "not-personhood-product" });
    expect(getBestBlocks).not.toHaveBeenCalled();
  });
});
