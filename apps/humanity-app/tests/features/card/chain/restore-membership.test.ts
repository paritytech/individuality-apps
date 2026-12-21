// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/** The restore asks the chain itself before it sends: the standing and the
 *  game the chain runs, both at one best block. Nothing the caller holds
 *  decides, so a game persisted days ago, with no sign-up window open in it,
 *  can never send a restore into a window that has opened since. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ChainStanding } from "@individuality/standing";
import type * as StandingChain from "@individuality/standing/chain";
import type * as Individuality from "@humanity/shared/chain/individuality.ts";
import type * as TransactionSubmission from "@humanity/shared/chain/transaction-submission.ts";

const mocks = vi.hoisted(() => ({
  readChainStanding: vi.fn(),
  readCurrentGame: vi.fn(),
  individualityChain: vi.fn((client: unknown, api: unknown) => ({ client, individuality: api })),
  watchTransactionSubmission: vi.fn(),
  isPersonhoodProduct: vi.fn(() => true),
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
const TX = { kind: "score-register-none" };
const register = vi.fn(() => TX);
const getBestBlocks = vi.fn(async () => [BEST]);
const args = {
  api: { tx: { Score: { register } } },
  client: { getBestBlocks, getUnsafeApi: () => ({}) },
  network: {},
  candidate: { address: CANDIDATE, signer: {} },
} as unknown as Parameters<typeof restoreMembership>[0];

const nowSeconds = () => Math.floor(Date.now() / 1000);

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

const durations = { registration: 300, shuffle: 210, postShuffleMargin: 90, reporting: 360, playerProcess: 60 };
const betweenGames = () => ({ ok: true, value: { tag: "BetweenGames", at: { blockHash: BEST.hash, blockNumber: BEST.number }, lastGameIndex: 6, upcoming: [], durations } });
/** A game whose sign-up closes `closesIn` seconds from now. */
const runningGame = (phase: string, closesIn: number) => ({
  ok: true,
  value: {
    tag: "Running",
    at: { blockHash: BEST.hash, blockNumber: BEST.number },
    game: {
      index: 7,
      phase,
      nextDeadline: nowSeconds() + closesIn,
      registrationEnds: nowSeconds() + closesIn,
      shuffleDeadline: nowSeconds() + closesIn + 210,
      gamePlayTime: nowSeconds() + closesIn + 300,
      reportingEnds: nowSeconds() + closesIn + 900,
      maxGroupSize: 5,
      rounds: 3,
      playerCount: null,
      pendingAttendance: 0,
      airdropsScheduled: 0,
    },
    registration: { tag: "NotRegistered" },
    upcoming: [],
    durations,
  },
});

beforeEach(() => {
  vi.clearAllMocks();
  mocks.isPersonhoodProduct.mockReturnValue(true);
  getBestBlocks.mockResolvedValue([BEST]);
  mocks.readChainStanding.mockResolvedValue(suspendedReady());
  mocks.readCurrentGame.mockResolvedValue(betweenGames());
  mocks.watchTransactionSubmission.mockResolvedValue({ status: "finalized", txHash: "0xre", events: [] });
});

describe("restoreMembership", () => {
  it("reads the standing and the game at one best block, and sends Score.register with no key between sign-up windows", async () => {
    await expect(restoreMembership(args)).resolves.toEqual({ kind: "registered", confirmed: true, txHash: "0xre", candidate: CANDIDATE });

    expect(mocks.readChainStanding).toHaveBeenCalledWith(args.client, { account: CANDIDATE, at: { hash: BEST.hash, number: BEST.number }, ring: "skip" });
    // the game read is the SDK's, with every block it asks for pinned to the same one
    const pinned = mocks.individualityChain.mock.calls[0]?.[0] as { getFinalizedBlock(): Promise<unknown>; getBestBlocks(): Promise<unknown[]> };
    await expect(pinned.getFinalizedBlock()).resolves.toBe(BEST);
    await expect(pinned.getBestBlocks()).resolves.toEqual([BEST]);
    expect(mocks.readCurrentGame.mock.calls[0]?.[1]).toMatchObject({ players: [{ tag: "Account", accountAddress: CANDIDATE }] });
    expect(register).toHaveBeenCalledWith({});
    expect(mocks.watchTransactionSubmission).toHaveBeenCalledTimes(1);
  });

  it("is not moved by a game its caller holds: with a window open on the chain it sends nothing", () => {
    // a persisted game with no window open, as a cold start hands one over
    const withGame: Parameters<typeof restoreMembership>[0] = { ...args, ...({ game: { kind: "none", lastIndex: 6, next: null } } as object) };
    expect(Object.keys(withGame)).toContain("game");
    mocks.readCurrentGame.mockResolvedValue(runningGame("Registration", 600));
    return expect(restoreMembership(withGame)).resolves.toMatchObject({ kind: "not-ready" });
  });

  it("sends nothing while the chain's own game has its sign-up window open, whatever the home last saw", async () => {
    mocks.readCurrentGame.mockResolvedValue(runningGame("Registration", 600));
    await expect(restoreMembership(args)).resolves.toEqual({
      kind: "not-ready",
      detail: expect.stringContaining("waits on sign-up-window"),
    });
    expect(register).not.toHaveBeenCalled();
    expect(mocks.watchTransactionSubmission).not.toHaveBeenCalled();
  });

  it("sends once the sign-up has shut, while the game is played", async () => {
    mocks.readCurrentGame.mockResolvedValue(runningGame("Shuffle", -30));
    await expect(restoreMembership(args)).resolves.toMatchObject({ kind: "registered" });
  });

  it("judges the window by the chain's clock, not the phone's: a phone running fast sends nothing into a window still open", async () => {
    // the window shuts two minutes after the block the standing was read at
    mocks.readCurrentGame.mockResolvedValue(runningGame("Registration", 120));
    const fast = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 3 * 60_000);
    try {
      await expect(restoreMembership(args)).resolves.toEqual({ kind: "not-ready", detail: expect.stringContaining("waits on sign-up-window") });
      expect(mocks.watchTransactionSubmission).not.toHaveBeenCalled();
    } finally {
      fast.mockRestore();
    }
  });

  it("sends once the chain's block is past the window, whatever the phone's clock says", async () => {
    // the window shut a minute before the block, on a phone running slow
    mocks.readCurrentGame.mockResolvedValue(runningGame("Registration", -60));
    const slow = vi.spyOn(Date, "now").mockReturnValue(Date.now() - 3 * 60_000);
    try {
      await expect(restoreMembership(args)).resolves.toMatchObject({ kind: "registered" });
    } finally {
      slow.mockRestore();
    }
  });

  it("sends nothing when the game cannot be read", async () => {
    mocks.readCurrentGame.mockResolvedValue({ ok: false, error: new Error("rpc down") });
    await expect(restoreMembership(args)).resolves.toEqual({ kind: "not-ready", detail: expect.stringContaining("waits on game-unread") });
    expect(mocks.watchTransactionSubmission).not.toHaveBeenCalled();
  });

  it("sends nothing for a seat archived since the card was read", async () => {
    mocks.readChainStanding.mockResolvedValue(suspendedReady({ list: "archived", archivedSince: 400 }));
    await expect(restoreMembership(args)).resolves.toEqual({ kind: "not-ready", detail: expect.stringContaining("no-seat") });
    expect(mocks.watchTransactionSubmission).not.toHaveBeenCalled();
  });

  it("never sends from a deploy that is not the personhood product", async () => {
    mocks.isPersonhoodProduct.mockReturnValue(false);
    await expect(restoreMembership(args)).resolves.toMatchObject({ kind: "not-personhood-product" });
    expect(getBestBlocks).not.toHaveBeenCalled();
  });
});
