// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/** Leaving a game at the tap of a skip or an opt-out: `Game.unregister()`,
 *  signed as the restore is, and only once the chain says, at the best
 *  block, that it still holds the player for that game with its sign-up
 *  open. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type * as Individuality from "@humanity/shared/chain/individuality.ts";
import type * as TransactionSubmission from "@humanity/shared/chain/transaction-submission.ts";

const mocks = vi.hoisted(() => ({
  readCurrentGame: vi.fn(),
  watchTransactionSubmission: vi.fn(),
  resolveGameAccount: vi.fn(),
  unregister: vi.fn(() => ({ kind: "game-unregister" })),
  lock: null as Promise<unknown> | null,
}));

vi.mock("@humanity/shared/chain/individuality.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof Individuality>()),
  individualityChain: (client: unknown) => ({ client }),
  readCurrentGame: mocks.readCurrentGame,
  withScoreParticipant: (signer: unknown) => ({ wrapped: signer }),
}));
vi.mock("@humanity/shared/chain/transaction-submission.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof TransactionSubmission>()),
  watchTransactionSubmission: mocks.watchTransactionSubmission,
}));
vi.mock("@humanity/shared/chain/client.ts", () => ({
  getPeopleClient: async () => ({
    api: {},
    client: { getBestBlocks: async () => [BEST], getUnsafeApi: () => ({ tx: { Game: { unregister: mocks.unregister } } }) },
  }),
}));
vi.mock("@humanity/shared/identity/game-account.ts", () => ({ resolveGameAccount: mocks.resolveGameAccount }));
vi.mock("@features/card/chain/game-account-submission.ts", () => ({
  withGameAccountSubmission: (_account: string, submit: (signal: AbortSignal) => Promise<unknown>) =>
    (mocks.lock = submit(new AbortController().signal)),
  guardedAccountSigner: (signer: unknown) => signer,
}));
vi.mock("@humanity/shared/logging/logger.ts", () => ({
  loggerFor: () => ({ error: vi.fn(), info: vi.fn(), warning: vi.fn(), debug: vi.fn() }),
}));

import { ALLOWANCE_RECOVERY_MS, leaveGame } from "@features/card/chain/leave-game.ts";

const BEST = { hash: "0xbe57", number: 500, parent: "0xbe56" };
const ACCOUNT = "5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY";

const running = (phase = "Registration", registration = "Registered", index = 7) => ({
  ok: true,
  value: { tag: "Running", game: { index, phase }, registration: { tag: registration }, upcoming: [] },
});

beforeEach(() => {
  vi.clearAllMocks();
  mocks.resolveGameAccount.mockResolvedValue({ address: ACCOUNT, signer: { sign: true } });
  mocks.readCurrentGame.mockResolvedValue(running());
  mocks.watchTransactionSubmission.mockResolvedValue({ status: "bestBlock", txHash: "0xun", events: [] });
});

describe("leaveGame", () => {
  it("sends Game.unregister on the participant origin while the chain holds the player for the game in its sign-up", async () => {
    await expect(leaveGame(7)).resolves.toEqual({ kind: "left", txHash: "0xun" });
    expect(mocks.readCurrentGame.mock.calls[0]?.[1]).toMatchObject({ players: [{ tag: "Account", accountAddress: ACCOUNT }] });
    expect(mocks.unregister).toHaveBeenCalledWith();
    const [tx, signer, , options] = mocks.watchTransactionSubmission.mock.calls[0] ?? [];
    expect(tx).toEqual({ kind: "game-unregister" });
    expect(signer).toEqual({ wrapped: { sign: true } });
    expect(options).toMatchObject({ settleOn: "bestBlock" });
  });

  it.each([
    ["past its sign-up", running("Shuffle")],
    ["not on its list", running("Registration", "NotRegistered")],
    ["already off its list", running("Registration", "Unregistered")],
    ["about another game", running("Registration", "Registered", 8)],
    ["between games", { ok: true, value: { tag: "BetweenGames", lastGameIndex: 7, upcoming: [] } }],
  ])("sends nothing for a game %s", async (_label, read) => {
    mocks.readCurrentGame.mockResolvedValue(read);
    await expect(leaveGame(7)).resolves.toMatchObject({ kind: "not-held" });
    expect(mocks.watchTransactionSubmission).not.toHaveBeenCalled();
  });

  it("stops, never throwing, when the game cannot be read, the account does not resolve, or the chain refuses it", async () => {
    mocks.readCurrentGame.mockResolvedValueOnce({ ok: false, error: new Error("rpc down") });
    await expect(leaveGame(7)).resolves.toMatchObject({ kind: "failed" });
    mocks.resolveGameAccount.mockResolvedValueOnce(null);
    await expect(leaveGame(7)).resolves.toMatchObject({ kind: "failed" });
    mocks.watchTransactionSubmission.mockRejectedValueOnce(new Error("Payment"));
    await expect(leaveGame(7)).resolves.toMatchObject({ kind: "failed", detail: expect.stringContaining("Payment") });
  });

  it("is no leave while the chain has not shown it in a block", async () => {
    mocks.watchTransactionSubmission.mockResolvedValueOnce({ status: "unknown", txHash: "0xun", detail: "the stream closed" });
    await expect(leaveGame(7)).resolves.toMatchObject({ kind: "failed", detail: expect.stringContaining("the stream closed") });
  });

  it("answers at once, and holds the account's lock while the allowance the leave spent recovers", async () => {
    vi.useFakeTimers();
    try {
      mocks.watchTransactionSubmission.mockImplementationOnce(async (_tx, _signer, _extra, options: { onBroadcast: (hash: string) => void }) => {
        options.onBroadcast("0xun");
        return { status: "bestBlock", txHash: "0xun", events: [] };
      });
      await expect(leaveGame(7)).resolves.toEqual({ kind: "left", txHash: "0xun" });
      let released = false;
      void mocks.lock?.then(() => { released = true; });
      await vi.advanceTimersByTimeAsync(ALLOWANCE_RECOVERY_MS - 1);
      expect(released).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      expect(released).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("holds nothing when nothing went out", async () => {
    mocks.readCurrentGame.mockResolvedValue(running("Shuffle"));
    await leaveGame(7);
    await expect(mocks.lock).resolves.toMatchObject({ kind: "not-held" });
  });
});
