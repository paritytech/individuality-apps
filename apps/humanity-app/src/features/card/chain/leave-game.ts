// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Leaving the game the chain holds the player for: `Game.unregister()`,
 * sent at the tap of a skip or an opt-out in Take a break?, while that
 * game's sign-up is still open.
 *
 * Signed as the restore is: by the game account, the signer wrapped in
 * `withScoreParticipant`, under the account's submission lock. Unlike the
 * restore it pays its fee (no `Pays::No`), so the participant origin keeps
 * what it spent of the account's allowance, and a transaction of the account
 * in the next block or so is refused (`Payment`); the lock is held a little
 * longer once it went out (`ALLOWANCE_RECOVERY_MS`), so a restore, a claim or
 * a sign-up of this app waits behind it. It is final for that game:
 * the chain takes no second sign-up for it, the game still counts as a miss,
 * and the draw entries stay. It is the last of the account's transactions
 * (`packages/individuality-standing/AGENTS.md`, "The account's transactions,
 * in order"): it is not retried by itself, and the player is there to try
 * again.
 *
 * The chain is asked again first, at the best block: the game the home holds
 * may have shut or moved on since the panel opened, and a player no longer
 * registered sends nothing.
 */
import { unregisterTx, type UnregisterApi } from "@individuality/standing/chain";
import type { PolkadotClient } from "polkadot-api";

import { getPeopleClient, type PeopleApi } from "@humanity/shared/chain/client.ts";
import { describeError } from "@humanity/shared/chain/error-detail.ts";
import { individualityChain, readCurrentGame, withScoreParticipant } from "@humanity/shared/chain/individuality.ts";
import {
  submissionDetail,
  TransactionSubmissionError,
  watchTransactionSubmission,
} from "@humanity/shared/chain/transaction-submission.ts";
import { resolveGameAccount, type GameAccount } from "@humanity/shared/identity/game-account.ts";
import { loggerFor } from "@humanity/shared/logging/logger.ts";

import { guardedAccountSigner, withGameAccountSubmission } from "./game-account-submission.ts";

const logger = loggerFor("card", "leave-game");

const SIGNING_TIMEOUT_MS = 60_000;
const FINALITY_TIMEOUT_MS = 120_000;

/**
 * How long the account's submission lock stays held after a leave went out.
 * The participant origin's allowance has no headroom: the next transaction is
 * valid only once the usage is back at zero, and it recovers three cents a
 * relay block (`ACCOUNT_PARTICIPANT_RECOVERY`, individuality-community
 * runtimes/next-people-paseo/src/lib.rs), while `Game.unregister` uses well
 * under one (its weight and its length, at `WeightToFee` and a millicent a
 * byte). Two relay blocks, with room.
 */
export const ALLOWANCE_RECOVERY_MS = 15_000;

export type LeaveGameOutcome =
  /** In a block: the chain no longer holds the player for the game. */
  | { kind: "left"; txHash: string }
  /** Re-read first: the chain does not hold the player for that game with its sign-up open. */
  | { kind: "not-held"; detail: string }
  | { kind: "failed"; detail: string };

/** Whether the game the chain runs at `best` is `gameIndex`, in its sign-up, with the player on its list. */
async function heldFor(
  client: PolkadotClient,
  api: PeopleApi,
  account: string,
  gameIndex: number,
  signal: AbortSignal,
): Promise<string | null> {
  const [best] = await client.getBestBlocks();
  if (best === undefined) return "the chain named no best block";
  const pinned = { getFinalizedBlock: async () => best, getBestBlocks: async () => [best], getUnsafeApi: () => client.getUnsafeApi() };
  const read = await readCurrentGame(individualityChain(pinned, api), {
    signal,
    players: [{ tag: "Account", accountAddress: account }],
  });
  if (!read.ok) throw new Error(`the game could not be read: ${describeError(read.error)}`);
  const game = read.value;
  if (game.tag !== "Running" || game.game.index !== gameIndex) return `the chain runs no game ${gameIndex} now`;
  if (game.game.phase !== "Registration") return `game ${gameIndex} is past its sign-up (${game.game.phase})`;
  if (game.registration.tag !== "Registered") return `${account} is not on game ${gameIndex}'s list (${game.registration.tag})`;
  return null;
}

async function submit(
  candidate: GameAccount, client: PolkadotClient, signal: AbortSignal, onBroadcast: () => void,
): Promise<string> {
  // The typed descriptors may predate the call: it is built on the unsafe API's shape.
  const tx = unregisterTx(client.getUnsafeApi() as unknown as UnregisterApi<Parameters<typeof watchTransactionSubmission>[0]>);
  const submission = await watchTransactionSubmission(
    tx,
    withScoreParticipant(guardedAccountSigner(candidate.signer, signal)),
    {},
    {
      settleOn: "bestBlock",
      signingTimeoutMs: SIGNING_TIMEOUT_MS,
      // the home says its own line (LEAVE_GAME_FAILED); these only travel to the log
      signingFailureMessage: "Game.unregister was not signed",
      finalityFailureMessage: "Game.unregister failed on chain",
      finalityTimeoutMs: FINALITY_TIMEOUT_MS,
      onBroadcast: (txHash) => {
        onBroadcast();
        logger.info("Game.unregister broadcast: {txHash}", { txHash });
      },
    },
  );
  logger.info("Game.unregister {status} {txHash}", { status: submission.status, txHash: submission.txHash });
  // Never seen in a block: it may still land, or not. It is no leave until the
  // chain says so; the game is read again, and a player it still holds is
  // offered the leave again.
  if (submission.status === "unknown") throw new Error(`Game.unregister ${submission.txHash} was not seen in a block: ${submission.detail}`);
  return submission.txHash;
}

async function leaveUnderLock(
  candidate: GameAccount, gameIndex: number, signal: AbortSignal, onBroadcast: () => void,
): Promise<LeaveGameOutcome> {
  const { api, client } = await getPeopleClient();
  const notHeld = await heldFor(client, api, candidate.address, gameIndex, signal);
  if (notHeld !== null) {
    logger.info("Game.unregister not sent: {detail}", { detail: notHeld });
    return { kind: "not-held", detail: notHeld };
  }
  return { kind: "left", txHash: await submit(candidate, client, signal, onBroadcast) };
}

/** Takes the player off `gameIndex`'s list, if the chain still holds them for it with its sign-up open. Never throws. */
export async function leaveGame(gameIndex: number): Promise<LeaveGameOutcome> {
  try {
    const candidate = await resolveGameAccount();
    if (candidate == null) return { kind: "failed", detail: "the game account did not resolve" };
    // The answer comes as soon as the chain gave it; the lock is held on
    // after a broadcast while the allowance recovers.
    const answered = Promise.withResolvers<LeaveGameOutcome>();
    const held = withGameAccountSubmission(candidate.address, async (signal) => {
      let broadcast = false;
      try {
        const outcome = await leaveUnderLock(candidate, gameIndex, signal, () => { broadcast = true; });
        answered.resolve(outcome);
        return outcome;
      } catch (error) {
        answered.reject(error);
        throw error;
      } finally {
        if (broadcast) await new Promise((resolve) => setTimeout(resolve, ALLOWANCE_RECOVERY_MS));
      }
    });
    // Its outcome travels through `answered`; a lock that never came, through the race.
    held.catch(() => undefined);
    return await Promise.race([answered.promise, held]);
  } catch (error) {
    const detail =
      error instanceof TransactionSubmissionError ? error.detail : submissionDetail(error) || describeError(error);
    logger.error("Game.unregister stopped: {detail}", { detail });
    return { kind: "failed", detail };
  }
}
