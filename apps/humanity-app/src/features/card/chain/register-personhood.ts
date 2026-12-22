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
 *
 * The restore of a suspended Membership is the same call with no key
 * (`Score.register(None)`, `restoreMembershipTx` of
 * `@individuality/standing/chain`), and is sent the same way: from the
 * candidate account, the signer wrapped in `withScoreParticipant`
 * (`restoreMembership` below). It needs no ring-VRF key, so none of the key
 * stages; it asks the chain again first, as the registration does, and
 * sends as soon as `restoreReadiness` says so: while no sign-up of any
 * surface is on its way, which it reads after marking itself on its way.
 */
import type { PeopleApi } from "@humanity/shared/chain/client.ts";
import type { PolkadotClient } from "polkadot-api";
import { playerStanding, restoreReadiness, type RestoreReadiness } from "@individuality/standing";
import { restoreMarkStore } from "@individuality/shared-records";
import { pinnedBlock, readChainStanding, readMembershipRing, restoreMembershipTx, standingRules } from "@individuality/standing/chain";

import { CHOICE_UNREAD } from "@humanity/shared/card/humanity-card-state.ts";

import {
  getAccountsProvider,
  getHostLocalStorage,
  toHex,
  type AccountsProvider,
  type RegisteredRingVrfKey,
} from "@humanity/shared/chain/host-api.ts";
import {
  individualityChain,
  membershipRingLocation,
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

import { readSignUpOnItsWay } from "./game-registration-read.ts";
import { signedAccountNonce } from "./promotion-nonce.ts";
import { guardedAccountSigner } from "./game-account-submission.ts";

const logger = loggerFor("card", "register-personhood");

/** Per host registry call; a dropped call must not hang the button. */
const HOST_TIMEOUT_MS = 10_000;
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
  onBroadcast?: (txHash: string) => void;
}

export type RegisterPersonhoodOutcome =
  /** Only a finalized dispatch is confirmed. After broadcast or best-block
   *  inclusion the receipt stays sent and the card reads the chain. */
  | { kind: "registered"; confirmed: boolean; txHash: string; candidate: string }
  /** Re-read before sending: the chain has nothing to register for this
   *  candidate (already recognised, suspended, or below the threshold). */
  | { kind: "not-ready"; detail: string }
  /** The host has no ring-VRF registry or signer (native iOS today). */
  | { kind: "unsupported-host"; reason: string; detail: string }
  /** This deploy is not `peopl` (a preview under another label): it must never mint the key. */
  | { kind: "not-personhood-product"; reason: string; detail: string }
  /** The host or the person declined a key, signature or transaction. */
  | { kind: "refused"; reason: string; detail: string }
  | { kind: "failed"; reason: string; detail: string };

type Stop = Exclude<RegisterPersonhoodOutcome, { kind: "registered" | "not-ready" }>;

function stop(kind: Stop["kind"], detail: string): Stop {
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

type Submission = Pick<RegisterPersonhoodArgs, "candidate" | "signal" | "onStage" | "onSigning" | "onFinalized" | "onBroadcast"> & {
  /** Called as the transaction goes out, an abort or not: a transaction that went out stays out. */
  onSent?: (txHash: string) => void;
};

/**
 * Signs `tx` (a `Score.register`, with a key or without) as the candidate
 * and sends it on the fee-free participant origin, settled at the best block.
 * Throws what `watchTransactionSubmission` throws; the callers turn it into
 * a stop.
 */
async function submitScoreRegister(
  tx: Parameters<typeof watchTransactionSubmission>[0],
  { candidate, signal, onStage, onSigning, onFinalized, onBroadcast, onSent }: Submission,
): Promise<RegisterPersonhoodOutcome> {
  onStage?.("submit: signing and sending Score.register");
  signal?.throwIfAborted();
  const signer = signal
    ? guardedAccountSigner(candidate.signer, signal, (payload) => onSigning?.(signedAccountNonce(payload)))
    : candidate.signer;
  const submission = await watchTransactionSubmission(
    tx,
    withScoreParticipant(signer),
    {},
    {
      settleOn: "bestBlock",
      provisionalDispatchFailure: true,
      onFinalized,
      signingTimeoutMs: SIGNING_TIMEOUT_MS,
      finalityTimeoutMs: FINALITY_TIMEOUT_MS,
      signingFailureMessage: REGISTER_REFUSED_MESSAGE,
      finalityFailureMessage: FINALITY_FAILURE_MESSAGE,
      onBroadcast: (txHash) => {
        onSent?.(txHash);
        if (signal?.aborted) return;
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
}

/** The stop a thrown submission is. */
function stopOf(error: unknown): Stop {
  if (error instanceof TransactionSubmissionError) {
    return stop(error.code === "signing" ? "refused" : "failed", error.detail);
  }
  return stop("failed", submissionDetail(error) || describeError(error));
}

/** The restore's mark for the chat worker (`HUMANITY_RESTORE_KEY`), in this product's own host storage. */
const restoreMarks = restoreMarkStore(async () => (await getHostLocalStorage()) ?? null);

/**
 * Restore a suspended Membership: `Score.register(None)` from the candidate
 * account, as soon as the standing allows it, a sign-up window open or not.
 *
 * The chain is asked again first, at the best block (the block a
 * transaction is validated against): the card the home holds may be a
 * cached read, days old on a cold start, and a restore that already landed
 * or a seat archived since must send nothing. So the standing is read here,
 * and nothing the caller holds decides.
 *
 * The restore and a sign-up are signed by the same account on the same
 * fee-free allowance, which takes one at a time; a sign-up refused for it is
 * refused for good. So the two never overlap: the restore marks itself on
 * its way for the chat worker first (`restoreMarkStore` of
 * `@individuality/shared-records`), and only then reads the sign-up records
 * of every surface, and sends only while none is on its way. Whichever of
 * the two checks last sees the other. The mark turns `sent` once the restore
 * is out, which holds the worker a few blocks more, and is cleared when
 * nothing went out.
 */
export async function restoreMembership({
  api,
  client,
  network,
  candidate,
  signal,
  onStage,
  onSigning,
  onFinalized,
  onBroadcast,
}: RegisterPersonhoodArgs): Promise<RegisterPersonhoodOutcome> {
  if (!isPersonhoodProduct()) {
    return stop(
      "not-personhood-product",
      `this deploy is not ${personhoodProductId(network)}; it does not send for the person`,
    );
  }
  const scope = { genesis: network.peopleChain.genesisHash, account: candidate.address };
  let marked = false;
  let broadcast = false;
  const notReady = (detail: string): RegisterPersonhoodOutcome => {
    logger.info("stage eligibility: nothing to send; {detail}", { detail });
    return { kind: "not-ready", detail };
  };
  try {
    onStage?.(`candidate ${candidate.address}`);
    onStage?.("eligibility: reading the standing");
    const [best] = await client.getBestBlocks();
    if (best === undefined) throw new Error("the chain named no best block");
    // The ring is not asked: the restore's guard is the score row and the seat.
    const read = await readChainStanding(client, { account: candidate.address, at: { hash: best.hash, number: best.number }, ring: "skip" });
    const standing = playerStanding(read.standing, standingRules(read.tier, null, null), CHOICE_UNREAD, read.standing.at.timestampMs);
    const describe = (readiness: Exclude<RestoreReadiness, { restore: "send" }>) =>
      `participant ${candidate.address} is ${standing.stage}; restore ` +
      (readiness.restore === "wait" ? `waits on ${readiness.on}` : `not sent (${readiness.why})`);
    const standingAlone = restoreReadiness(standing, false);
    if (standingAlone.restore !== "send") return notReady(describe(standingAlone));

    onStage?.("mark: the restore is on its way, for the chat's sign-up");
    // Marked before the write lands: a write that fails or outlasts its
    // deadline may still land, and is cleared below.
    marked = true;
    await markWithin(restoreMarks.mark(scope, "sending", Date.now()), "sending");
    onStage?.("eligibility: reading the sign-ups on their way");
    const readiness = restoreReadiness(standing, await readSignUpOnItsWay());
    if (readiness.restore !== "send") {
      await clearMark(scope);
      marked = false;
      return notReady(describe(readiness));
    }
    logger.info("stage eligibility: ready to restore at threshold {threshold}", {
      threshold: read.tier.personhoodThreshold,
    });
    logger.info("stage submit: Score.register with no key from {candidate}", { candidate: candidate.address });
    const tx = restoreMembershipTx(individualityChain(client, api));
    const outcome = await submitScoreRegister(tx, {
      candidate, signal, onStage, onSigning, onFinalized, onBroadcast,
      // Out, an abort or not: the mark stays, and turns sent.
      onSent: () => {
        broadcast = true;
        void markWithin(restoreMarks.mark(scope, "sent", Date.now()), "sent").catch(markFailed);
      },
    });
    // In its block (or past the watch): the allowance recovers from about now.
    await markWithin(restoreMarks.mark(scope, "sent", Date.now()), "sent").catch(markFailed);
    return outcome;
  } catch (error) {
    // Nothing went out: the chat's sign-up need not wait on it.
    if (marked && !broadcast) await clearMark(scope);
    signal?.throwIfAborted();
    return stopOf(error);
  }
}

function markFailed(error: unknown): void {
  logger.warning("the restore mark could not be written: {detail}", { detail: describeError(error) });
}

async function clearMark(scope: { genesis: string }): Promise<void> {
  await markWithin(restoreMarks.clear(scope), "clear").catch(markFailed);
}

/** How long a write of the restore's mark may take: host storage that never answers holds no restore up. */
const MARK_TIMEOUT_MS = 5_000;

function markWithin<T>(write: Promise<T>, what: string): Promise<T> {
  return withTimeout(write, MARK_TIMEOUT_MS, `the host never answered the restore mark (${what})`);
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
  signal,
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
      return stop("failed", `eligibility read failed: ${describeError(eligibility.error)}`);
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

    onStage?.("list-key: listing the people ring-VRF key");
    signal?.throwIfAborted();
    let listing = await listPeopleKey(provider, network);
    if (listing.kind === "unsupported") return stop("unsupported-host", listing.detail);
    if (listing.kind === "refused") return stop("refused", listing.detail);
    if (listing.key == null) {
      onStage?.("register-key: minting the people key (index 0)");
      signal?.throwIfAborted();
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

    // Asked of the ring for the very key about to be sent, whatever the card
    // read said: a suspended key is a Membership that was removed, and
    // registering it again is refused (`KeyAlreadyInUse`), every time.
    onStage?.("ring: reading Members.Members for the people key");
    signal?.throwIfAborted();
    const ring = await readMembershipRing(client, { key: toHex(memberKey) }, await pinnedBlock(client, "best"));
    if (ring === "suspended") {
      const detail = `the people key of ${candidate.address} is suspended in the Membership ring; its Membership has ended`;
      logger.info("stage ring: nothing to send; {detail}", { detail });
      return { kind: "not-ready", detail };
    }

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
    signal?.throwIfAborted();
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
    logger.info(
      "stage submit: Score.register from {candidate} with member key {memberKey}",
      { candidate: candidate.address, memberKey: toHex(memberKey) },
    );
    return await submitScoreRegister(tx, { candidate, signal, onStage, onSigning, onFinalized, onBroadcast });
  } catch (error) {
    signal?.throwIfAborted();
    return stopOf(error);
  }
}
