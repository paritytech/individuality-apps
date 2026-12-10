// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Full-personhood registration: `Score.register(Some((memberKey, proof)))`.
 *
 * The last step from a score that reached the threshold to a member of the
 * people ring. Older iOS wallets sent this themselves; now the personhood
 * product does,
 * which is the only party a host lets mint and sign with the full person key.
 *
 * Three parties, kept apart on purpose:
 * - the CANDIDATE game account (`resolveGameAccount`) is the origin: the
 *   pallet reads `Score.Participants[Account(signer)]` and nothing else, so it
 *   signs, rides the fee-free `ScoreAsParticipant` extension, and is the
 *   account the proof of ownership names;
 * - our own `people` ring-VRF key (index 0, `peopl.<tld>`) is the member key;
 * - `registerMessage(candidate)` — 50 raw bytes — is what that key signs.
 *
 * Every way this stops is a typed outcome: a host that cannot do ring-VRF
 * (the native iOS host answers `Unsupported`) is a state the home explains,
 * not an error string anybody parses.
 */
import type { PeopleApi } from "@humanity/shared/chain/client.ts";
import type { PolkadotClient } from "polkadot-api";

import {
  getAccountsProvider,
  toHex,
  type AccountsProvider,
  type RegisteredRingVrfKey,
} from "@humanity/shared/chain/host-api.ts";
import {
  individualityChain,
  membershipRingLocation,
  readCurrentGame,
  readRegistrationEligibility,
  registerMessage,
  registerPersonhoodTx,
  withScoreParticipant,
} from "@humanity/shared/chain/individuality.ts";
import { describeError, hostError } from "@humanity/shared/chain/error-detail.ts";
import type { NetworkConfig } from "@humanity/shared/chain/networks.ts";
import { ringIdentifier } from "@humanity/shared/chain/ring-membership.ts";
import {
  submissionDetail,
  TransactionSubmissionError,
  TransactionPoolRejection,
  watchTransactionSubmission,
} from "@humanity/shared/chain/transaction-submission.ts";
import type { GameAccount } from "@humanity/shared/identity/game-account.ts";
import {
  declaresRing,
  isUnsupportedByHost,
  registerPersonhoodRingKey,
} from "@humanity/shared/identity/personhood-ring-key.ts";
import {
  isPersonhoodProduct,
  personhoodProductId,
} from "@humanity/shared/identity/product-domain.ts";
import { loggerFor } from "@humanity/shared/logging/logger.ts";
import { withTimeout } from "@humanity/shared/utils/with-timeout.ts";

import { signedAccountNonce } from "./promotion-nonce.ts";
import { SIGNING_MARGIN_MS, guardedAccountSigner } from "./game-account-submission.ts";

const logger = loggerFor("card", "register-personhood");

/** Per host registry call; a dropped call must not hang the button. */
const HOST_TIMEOUT_MS = 10_000;
const GAME_READ_TIMEOUT_MS = 10_000;
/** The signature may wait on the person approving it in the wallet. */
const SIGN_TIMEOUT_MS = 60_000;
const SIGNING_TIMEOUT_MS = 60_000;
const FINALITY_TIMEOUT_MS = 120_000;
const MEMBER_KEY_BYTES = 32;
const PROOF_BYTES = 64;

/** Plain copy for each stop; the technical cause travels as `detail`. */
const REGISTER_FAILURE_MESSAGE =
  "We couldn't finish making you a member. Try again shortly.";
export const REGISTER_UNSUPPORTED_MESSAGE =
  "Your Polkadot app can't finish this yet. Update it and try again.";
export const REGISTER_REFUSED_MESSAGE =
  "Your Polkadot app didn't approve this. Try again when you're ready.";
const REGISTER_UNAVAILABLE_MESSAGE =
  "Finishing your membership isn't available from here.";
const FINALITY_FAILURE_MESSAGE =
  "We couldn't confirm your membership. Try again shortly.";

export interface RegisterPersonhoodArgs {
  api: PeopleApi;
  client: PolkadotClient;
  network: NetworkConfig;
  /** The candidate game account: origin, signer, and the account the proof
   *  of ownership names. Resolved by the caller, which keys its
   *  never-twice record by it. */
  candidate: GameAccount;
  /** Called with a short line as each stage starts, for a live readout
   *  (the debug panel). The same facts also go to the log. */
  signal?: AbortSignal;
  onStage?: (stage: string) => void;
  onSigning?: (nonce: number) => void;
  onFinalized?: (result: { txHash: string; ok: boolean }) => void;
  onPoolRejectionAfterInclusion?: (txHash: string, rejection: TransactionPoolRejection) => void;
  onBroadcast?: (txHash: string) => void;
}

export type RegisterPersonhoodOutcome =
  /** Only a finalized dispatch is confirmed. After broadcast or best-block
   *  inclusion the receipt stays sent and the card reads the chain. */
  | { kind: "registered"; confirmed: boolean; txHash: string; candidate: string }
  /** Re-read before sending: the chain has nothing to register for this
   *  candidate (already recognised, suspended, or below the threshold). */
  | { kind: "not-ready"; detail: string }
  /** The game is about to change phase, is processing or cancelling, or
   *  changed under the attempt, so it waits for the chain to move on. Nothing
   *  was sent: deferred before the host was asked for anything, or at the
   *  account signer before the signed bytes were released. Between games a
   *  candidate registers at once. */
  | { kind: "deferred"; detail: string }
  /** A chain read failed before the host was asked for anything: nothing
   *  was signed or sent, so it is a quiet stop, not a spent attempt. */
  | { kind: "read-failed"; detail: string }
  /** The host has no ring-VRF registry or signer (native iOS today). */
  | { kind: "unsupported-host"; reason: string; detail: string }
  /** This deploy is not `peopl` (a preview under another label): it must never mint the key. */
  | { kind: "not-personhood-product"; reason: string; detail: string }
  /** The host or the person declined a key, signature or transaction. */
  | { kind: "refused"; reason: string; detail: string }
  | {
      kind: "failed";
      reason: string;
      detail: string;
      /** Nothing consumed the signed nonce: the next attempt may reuse it. */
      notIncluded?: true;
      /** A fresh attempt soon can succeed (a stale nonce, a full pool, a
       *  failed read), so the caller skips its growing backoff. */
      retrySoon?: true;
    };

type Stop = Exclude<RegisterPersonhoodOutcome, { kind: "registered" | "not-ready" | "deferred" | "read-failed" }>;

/** A stop that never reached the chain and is worth trying again shortly. */
function notIncluded(detail: string, retrySoon: boolean): RegisterPersonhoodOutcome {
  return { ...stop("failed", detail), notIncluded: true, ...(retrySoon ? { retrySoon: true as const } : {}) };
}

function stop<Kind extends Stop["kind"]>(kind: Kind, detail: string) {
  const reason =
    kind === "unsupported-host"
      ? REGISTER_UNSUPPORTED_MESSAGE
      : kind === "not-personhood-product"
        ? REGISTER_UNAVAILABLE_MESSAGE
        : kind === "refused"
          ? REGISTER_REFUSED_MESSAGE
          : REGISTER_FAILURE_MESSAGE;
  // A deploy that is not the personhood product never may send this: worth
  // seeing in the panel, but not an error.
  if (kind === "not-personhood-product") {
    logger.warning("Score.register skipped ({kind}): {detail}", { kind, detail });
  } else {
    logger.error("Score.register stopped ({kind}): {detail}", { kind, detail });
  }
  return { kind, reason, detail };
}

type KeyListing =
  | { kind: "listed"; key: RegisteredRingVrfKey | undefined }
  | { kind: "unsupported"; detail: string }
  | { kind: "refused"; detail: string };

async function listPeopleKey(
  provider: AccountsProvider,
  network: NetworkConfig,
): Promise<KeyListing> {
  const owner = personhoodProductId(network);
  const ring = membershipRingLocation(network);
  return withTimeout(
    provider.listRingVrfKeys(owner, "PublicKey").match<KeyListing>(
      (keys) => {
        const key = keys.find((entry) => declaresRing(entry, ring, ringIdentifier("people")));
        logger.info(
          "stage list-key: {owner} holds {total} ring-VRF key(s), people key {found}",
          { owner, total: keys.length, found: key == null ? "absent" : "present" },
        );
        return { kind: "listed", key };
      },
      (error) =>
        isUnsupportedByHost(error)
          ? { kind: "unsupported", detail: `listRingVrfKeys: ${hostError(error)}` }
          : { kind: "refused", detail: `listRingVrfKeys: ${hostError(error)}` },
    ),
    HOST_TIMEOUT_MS,
    "the host never answered listRingVrfKeys",
  );
}

class GameReadFailed extends Error {
  constructor(cause: unknown) {
    super(`Could not check the current game: ${describeError(cause)}`, { cause });
  }
}

class GameChanging extends Error {
  constructor() {
    super("The current game is changing. Membership will be checked again shortly.");
  }
}

/** Eligibility is independent of weekly sign-up. A candidate can promote
 * between games. During a game, the seat and deadline share a finalized block. */
async function readSigningGame(
  chain: ReturnType<typeof individualityChain<PeopleApi, PolkadotClient>>, candidate: string, signal: AbortSignal,
): Promise<number | null> {
  const read = await withTimeout(readCurrentGame(chain, {
    players: [{ tag: "Account", accountAddress: candidate }], signal,
  }), GAME_READ_TIMEOUT_MS, "the current game did not answer");
  signal.throwIfAborted();
  if (!read.ok) throw read.error;
  if (read.value.tag === "BetweenGames") return null;
  const { game, registration } = read.value;
  if (registration.tag === "Unknown" || registration.tag === "Unchecked") {
    throw new Error("Could not check the candidate's game seat");
  }
  // Reporting can also end early when the last attendance is resolved.
  const lastReport = game.phase === "Reporting" && (game.pendingAttendance === 0 ||
    (game.pendingAttendance === 1 && registration.tag === "Registered"));
  if (lastReport || game.nextDeadline == null || !Number.isFinite(game.nextDeadline) ||
      game.nextDeadline * 1000 <= Date.now() + SIGNING_MARGIN_MS) throw new GameChanging();
  return game.index;
}

/**
 * Mint (or reuse) our full person key, sign the candidate's register message
 * with it, and send `Score.register` from the candidate account.
 */
export async function registerPersonhood({
  api,
  client,
  network,
  candidate,
  signal = new AbortController().signal,
  onPoolRejectionAfterInclusion,
  onStage,
  onSigning,
  onFinalized,
  onBroadcast,
}: RegisterPersonhoodArgs): Promise<RegisterPersonhoodOutcome> {
  if (!isPersonhoodProduct()) {
    return stop(
      "not-personhood-product",
      `this deploy is not ${personhoodProductId(network)}; it may not mint the full person key`,
    );
  }
  try {
    const provider = await getAccountsProvider();
    if (provider == null) {
      return stop("unsupported-host", "no host accounts provider");
    }

    onStage?.(`candidate ${candidate.address}`);
    logger.info("stage candidate: registering {candidate}", {
      candidate: candidate.address,
    });

    // Asked every time, not trusted from the card: the card may be a cached
    // read, and a registration that already landed must never be re-sent.
    onStage?.("eligibility: reading Score.Participants");
    const chain = individualityChain(client, api);
    const eligibility = await readRegistrationEligibility(chain, {
      registrant: { tag: "Account", accountAddress: candidate.address },
    });
    if (!eligibility.ok) {
      return { kind: "read-failed", detail: `eligibility read failed: ${describeError(eligibility.error)}` };
    }
    if (!eligibility.value.readyToRegister) {
      const participant = eligibility.value.participant;
      const detail =
        participant == null
          ? `Score has no participant ${candidate.address}`
          : `participant ${candidate.address} is not ready to register ` +
            `(threshold ${eligibility.value.personhoodThreshold})`;
      logger.info("stage eligibility: nothing to send; {detail}", { detail });
      return { kind: "not-ready", detail };
    }
    logger.info("stage eligibility: ready to register at threshold {threshold}", {
      threshold: eligibility.value.personhoodThreshold,
    });

    // Checked before the host is asked for anything, so a deferral costs
    // only chain reads, and again at signing (the guarded signer below).
    let initialGame: number | null | undefined;
    const checkGame = async () => {
      const game = await readSigningGame(chain, candidate.address, signal).catch((error: unknown) => {
        signal.throwIfAborted();
        if (error instanceof GameChanging) throw error;
        throw new GameReadFailed(error);
      });
      if (initialGame !== undefined && game !== initialGame) throw new GameChanging();
      initialGame = game;
    };
    onStage?.("game: reading the current game phase");
    try {
      await checkGame();
    } catch (error) {
      if (error instanceof GameReadFailed) return { kind: "read-failed", detail: error.message };
      throw error;
    }

    onStage?.("list-key: listing the people ring-VRF key");
    signal.throwIfAborted();
    let listing = await listPeopleKey(provider, network);
    if (listing.kind === "unsupported") return stop("unsupported-host", listing.detail);
    if (listing.kind === "refused") return stop("refused", listing.detail);
    if (listing.key == null) {
      onStage?.("register-key: minting the people key (index 0)");
      signal.throwIfAborted();
      const minted = await withTimeout(
        registerPersonhoodRingKey(provider, network, "people"),
        HOST_TIMEOUT_MS,
        "the host did not register the people key in time",
      );
      logger.info("stage register-key: {outcome}", {
        outcome:
          minted.kind === "registered"
            ? `registered ${minted.key}`
            : minted.kind === "refused"
              ? `refused: ${minted.detail}`
              : "skipped: not the personhood product",
      });
      if (minted.kind === "not-personhood-product") {
        return stop("not-personhood-product", "registerPersonhoodRingKey gate closed");
      }
      if (minted.kind === "refused") return stop("refused", minted.detail);
      listing = await listPeopleKey(provider, network);
      if (listing.kind === "unsupported") return stop("unsupported-host", listing.detail);
      if (listing.kind === "refused") return stop("refused", listing.detail);
    }
    const key = listing.key;
    if (key == null) {
      return stop("failed", "registered the people key but the host still lists none for the ring");
    }
    if (key.publicKey == null || key.publicKey.length !== MEMBER_KEY_BYTES) {
      return stop(
        "failed",
        `host disclosed ${key.publicKey?.length ?? "no"} public-key bytes for the people key`,
      );
    }
    const memberKey = key.publicKey;

    const message = registerMessage(candidate.address);
    onStage?.("sign: ringVrfSign over registerMessage(candidate)");
    logger.info("stage sign: ringVrfSign over {bytes} message bytes for {candidate}", {
      bytes: message.length,
      candidate: candidate.address,
    });
    type Signed =
      | { kind: "signed"; signature: Uint8Array }
      | { kind: "unsupported"; detail: string }
      | { kind: "refused"; detail: string };
    signal.throwIfAborted();
    const signed = await withTimeout(
      provider.ringVrfSign(key.handle, message).match<Signed>(
        (signature) => ({ kind: "signed", signature }),
        (error) =>
          isUnsupportedByHost(error)
            ? { kind: "unsupported", detail: `ringVrfSign: ${hostError(error)}` }
            : { kind: "refused", detail: `ringVrfSign: ${hostError(error)}` },
      ),
      SIGN_TIMEOUT_MS,
      "the host never answered ringVrfSign",
    );
    if (signed.kind === "unsupported") return stop("unsupported-host", signed.detail);
    if (signed.kind === "refused") return stop("refused", signed.detail);
    if (signed.signature.length !== PROOF_BYTES) {
      return stop(
        "failed",
        `ringVrfSign returned ${signed.signature.length} bytes, expected ${PROOF_BYTES}`,
      );
    }

    const tx = registerPersonhoodTx(chain, {
      memberKey,
      proofOfOwnership: signed.signature,
    });
    onStage?.("submit: signing and sending Score.register");
    logger.info(
      "stage submit: Score.register from {candidate} with member key {memberKey}",
      { candidate: candidate.address, memberKey: toHex(memberKey) },
    );
    signal.throwIfAborted();
    const signer = guardedAccountSigner(candidate.signer, signal, async (payload) => {
      await checkGame();
      onSigning?.(signedAccountNonce(payload));
    }, checkGame);
    const submission = await watchTransactionSubmission(
      tx,
      withScoreParticipant(signer),
      {},
      {
        settleOn: "bestBlock",
        provisionalDispatchFailure: true,
        poolRejection: { message: REGISTER_FAILURE_MESSAGE, afterInclusion: onPoolRejectionAfterInclusion },
        onFinalized,
        signingTimeoutMs: SIGNING_TIMEOUT_MS,
        finalityTimeoutMs: FINALITY_TIMEOUT_MS,
        signingFailureMessage: REGISTER_REFUSED_MESSAGE,
        finalityFailureMessage: FINALITY_FAILURE_MESSAGE,
        onBroadcast: (txHash) => {
          if (signal.aborted) return;
          onBroadcast?.(txHash);
          onStage?.(`broadcast Score.register ${txHash}; waiting for inclusion`);
          logger.info("Score.register broadcast: {txHash}", { txHash });
        },
      },
    );
    if (submission.status === "unknown") {
      logger.warning("Score.register unconfirmed {txHash}: {detail}", {
        txHash: submission.txHash,
        detail: submission.detail,
      });
    } else {
      logger.info("Score.register {status} {txHash}", { status: submission.status, txHash: submission.txHash });
    }
    return {
      kind: "registered",
      confirmed: submission.status === "finalized",
      txHash: submission.txHash,
      candidate: candidate.address,
    };
  } catch (error) {
    signal.throwIfAborted();
    // The watch wraps exceptions from the real account signer.
    const cause = error instanceof TransactionSubmissionError ? error.cause : error;
    if (cause instanceof GameChanging) return { kind: "deferred", detail: cause.message };
    // Past the host prompts by now: a failed read at the signer counts.
    if (cause instanceof GameReadFailed) return notIncluded(cause.message, true);
    if (error instanceof TransactionPoolRejection) return notIncluded(`${error.reason}: ${error.detail}`, error.retryable);
    if (error instanceof TransactionSubmissionError) {
      return stop(error.code === "signing" ? "refused" : "failed", error.detail);
    }
    return stop("failed", submissionDetail(error) || describeError(error));
  }
}
