// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/** A single attempt for a returning player. The manual flow can prepare a new
 * seat and retry. Renewal may only use the existing seat for this exact game. */
import type { TxChainDefinition } from "@polkadot-api/tx-creator";
import type { DrawSkipKind, SignUpFlowChain } from "@individuality/sign-up";
import type { GameRegistrationCapabilities } from "@parity/product-sdk-individuality";
import type { GameRegistration } from "@individuality/shared-records";
import { loggerFor } from "@humanity/shared/logging/logger.ts";
import { describeError } from "@humanity/shared/chain/error-detail.ts";
import { runFlow } from "@humanity/shared/telemetry/flow.ts";
import { withTimeout } from "@humanity/shared/utils/with-timeout.ts";
import type { PendingWeeklySubmission } from "./pending-weekly-submission.ts";
import { withGameAccountSubmission } from "./game-account-submission.ts";
import { communicationIdentifier } from "./communication-key.ts";
import { ownGameRegistration, readBlockingGameRegistration } from "./game-registration-read.ts";

const logger = loggerFor("card", "renew-game-registration");
const ATTEMPT_TIMEOUT_MS = 120_000;
const MEMBERSHIP_POLL_MS = 2_000;

export type RenewalOutcome = "registered" | "closed" | "manual" | "refused" | "failed" | "unknown" | "pending";

export interface RenewalTarget {
  owner: string;
  index: number;
  ends: number;
  signal: AbortSignal;
}

/** A host read may ignore cancellation. End its Web Lock callback on abort
 * and let the guarded continuation discard anything that arrives later. */
async function untilAborted<T>(signal: AbortSignal, run: () => Promise<T>): Promise<T> {
  signal.throwIfAborted();
  const stopped = Promise.withResolvers<never>();
  const abort = () => stopped.reject(signal.reason);
  signal.addEventListener("abort", abort, { once: true });
  try {
    return await Promise.race([run(), stopped.promise]);
  } finally {
    signal.removeEventListener("abort", abort);
  }
}

export function renewGameRegistration(
  chain: SignUpFlowChain,
  capabilities: GameRegistrationCapabilities,
  target: RenewalTarget,
  nameLinked: () => Promise<boolean>,
  confirmTickets: (account: string, miss: DrawSkipKind | null) => Promise<void>,
  membershipSettled: (signal: AbortSignal) => Promise<boolean>,
  weekly: PendingWeeklySubmission,
): Promise<RenewalOutcome> {
  return runFlow<RenewalOutcome>("game.signup", async (flow) => {
    const attempt = Date.now();
    const timeout = new AbortController();
    const signal = AbortSignal.any([target.signal, timeout.signal]);
    const timeLeft = () => target.ends * 1000 - Date.now();
    let failureDetail: string | undefined;
    let sent = false;
    let signed = false;
    let watcher: ReturnType<GameRegistrationCapabilities["submit"]> | undefined;
    let stopped: "pending" | "registered" | "closed" | null = null;
    let completedSubmission = false;
    let recording = false;
    let broadcastRecord: Promise<void> | undefined;
    const sameWindow = (game: Awaited<ReturnType<SignUpFlowChain["game"]>>) =>
      game?.index === target.index && game.state.type === "Registration" &&
      Date.now() < Math.min(game.registration_ends, target.ends) * 1000;
    const checkDeadline = () => {
      signal.throwIfAborted();
      if (Date.now() >= attempt + ATTEMPT_TIMEOUT_MS) throw new Error("Weekly registration timed out");
      if (timeLeft() <= 0) throw new Error("Registration closed before signing finished");
    };
    let miss: DrawSkipKind | null = null;
    const record = (phase: GameRegistration["phase"] | null) =>
      withTimeout(ownGameRegistration.write(phase === null ? null : {
        gameIndex: target.index, surface: "humanity", phase, attempt, at: Date.now(),
      }), 5_000, "Registration record timed out");
    const account = capabilities.account.address;
    const blocking = async (ownAttempt?: number) => {
      const other = await readBlockingGameRegistration(target.index, ownAttempt);
      if (!other) return null;
      return other.phase === "registered" ? "registered" : "pending";
    };
    const beforeSign = async () => {
      checkDeadline();
      const [game, player, other] = await Promise.all([
        chain.game(), chain.player(account), blocking(attempt),
      ]);
      checkDeadline();
      return !sameWindow(game) ? "closed" : player?.registered ? "registered" : other;
    };
    const submit = async (): Promise<RenewalOutcome | "waiting-for-membership"> => {
      checkDeadline();
      await weekly.wait(signal);
      checkDeadline();
      if (!(await membershipSettled(signal))) return "waiting-for-membership";
      checkDeadline();
      flow.stage("seat");
      const [seat, other] = await Promise.all([chain.seat(account, { litePerson: false }), blocking()]);
      checkDeadline();
      if (!seat.open || seat.requirement.gameIndex !== target.index) return "closed";
      if (seat.registered) return "registered";
      if (other) return other;
      if (seat.path !== "returning" || !(await nameLinked())) return "manual";
      checkDeadline();
      recording = true;
      await record("registering");
      checkDeadline();
      flow.stage("prepare");
      const identifier = await communicationIdentifier(target.index);
      checkDeadline();
      const result = await chain.register({
        ...capabilities,
        submit: async (tx, signer, options) => {
          // Proofs can take time. Check the slot again immediately before asking the signer.
          stopped = await beforeSign();
          if (stopped) return { ok: false, code: stopped === "closed" ? "NoRegistration" : "AlreadyRegistered" };
          flow.stage("sign");
          // A sleeping tab can receive a signature before its expiry timer runs.
          // Check the clock on both sides of the host prompt before releasing it.
          const guardedSigner = Object.assign(async <Chain extends TxChainDefinition>(...args: Parameters<typeof signer<Chain>>) => {
            checkDeadline();
            if (args[3]) return signer<Chain>(...args);
            const options = await weekly.signingOptions(args[0], signal);
            stopped = await beforeSign();
            if (stopped) throw new Error("Registration is no longer available");
            checkDeadline();
            const result = await signer<Chain>(args[0], { ...args[1], ...options }, args[2], false);
            checkDeadline();
            if (!sameWindow(await chain.game())) stopped = "closed";
            checkDeadline();
            if (stopped) throw new Error("Registration closed while waiting for approval");
            weekly.remember(options.nonce, options.mortality.at.number);
            signed = true;
            return result;
          }, { publicKey: signer.publicKey, signBytes: signer.signBytes.bind(signer) });
          watcher = capabilities.submit(tx, guardedSigner, options);
          return watcher;
        },
      }, identifier, {
        seat, signal,
        onDraws: (draws) => { miss = draws.kind ?? null; },
        onBroadcast: () => {
          sent = true;
          if (signal.aborted) return;
          flow.stage("settle");
          broadcastRecord = record("sent").catch((error: unknown) => logger.warning("could not record broadcast: {detail}", { detail: describeError(error) }));
        },
      });
      signal.throwIfAborted();
      if (stopped) return stopped;
      if (result.ok || result.code === "AlreadyRegistered" || result.error === "AlreadyRegistered") {
        if (result.ok) {
          completedSubmission = true;
          void confirmTickets(capabilities.account.address, miss);
        }
        return "registered";
      }
      if (result.code === "SigningRejected") {
        logger.warning("weekly registration declined");
        return "refused";
      }
      if (result.code === "NoRegistration" || result.error === "NoRegistration") return "closed";
      if (!signed && !sent && timeLeft() <= 0) return "closed";
      failureDetail = result.error;
      return result.landingUnknown ? "unknown" : "failed";
    };
    let outcome: RenewalOutcome;
    const remaining = timeLeft();
    const close = remaining <= ATTEMPT_TIMEOUT_MS
      ? setTimeout(() => { if (!sent) timeout.abort(); }, Math.max(0, remaining))
      : undefined;
    const deadline = setTimeout(() => timeout.abort(new Error("Weekly registration timed out")), ATTEMPT_TIMEOUT_MS);
    try {
      for (;;) {
        const result = await untilAborted(signal, () => withGameAccountSubmission(account, async () => {
          try {
            return await untilAborted(signal, submit);
          } finally {
            // The view may leave immediately. After signing, the lock belongs to
            // the host watcher. A disconnected or stalled watcher leaves the
            // nonce receipt for the next lock holder (including another tab).
            if (signed && watcher) {
              const result = await withTimeout(watcher, ATTEMPT_TIMEOUT_MS, "Weekly watcher timed out");
              if (result.ok || !result.landingUnknown && (
                result.cause == null || result.cause instanceof Error &&
                (result.cause.name === "TxDispatchError" || result.cause.name === "TxValidityError")
              )) weekly.clear();
            }
          }
        }, signal));
        if (result !== "waiting-for-membership") {
          outcome = result;
          break;
        }
        // A promotion still preparing its transaction needs this same lock.
        await untilAborted(signal, () => new Promise<void>((resolve) => setTimeout(resolve, MEMBERSHIP_POLL_MS)));
      }
    } catch (error) {
      if (sent || (signed && signal.aborted)) outcome = "unknown";
      else if (timeLeft() <= 0) outcome = "closed";
      else outcome = stopped ?? "failed";
      failureDetail = describeError(error);
    } finally {
      clearTimeout(close);
      clearTimeout(deadline);
    }
    if (!target.signal.aborted && (outcome === "failed" || outcome === "unknown")) {
      logger.error("weekly registration {outcome}: {detail}", { outcome, detail: failureDetail });
    }
    if (recording) {
      await broadcastRecord;
      const phase = outcome === "registered" ? (completedSubmission ? "registered" : null)
        : outcome === "unknown" ? "sent" : "failed";
      await record(phase).catch((error: unknown) => logger.warning("could not record registration outcome: {detail}", { detail: describeError(error) }));
    }
    return outcome;
  }, {
    attributes: { source: "on-open", "game.index": String(target.index) },
    outcome: (kind) => ({ kind, ok: kind === "registered" || kind === "manual" || kind === "pending" }),
  });
}
