// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Send `Score.register` by itself once the card has cleared the threshold.
 *
 * The iOS wallet used to send it and no longer does; nobody taps for it now.
 * Mounted beside the card read and the promotion tracker (`PrizePage`), so
 * the moment the registration lands and the card reads `member`, the
 * promotion plays and the name claim follows.
 *
 * Never twice at once: none while one is in flight, and none while the
 * per-person record says one is on its way
 * (`personhood-registration-store.ts`) — that survives a reload. Each
 * foreground session (each time the person opens Humanity) gets at most
 * {@link MAX_AUTO_ATTEMPTS} attempts that reach the host or the chain; a stop
 * waits out its backoff (`personhood-registration.ts`) before the next, and
 * the chain is re-read before anything is sent (`registerPersonhood`). The
 * home says in one quiet line whether the membership is being finished, will
 * be tried again shortly, or waits for the next open; why an attempt stopped
 * goes to the log and the debug panel.
 */
import { useEffect, useReducer } from "react";
import { useIsMutating, useMutation, useQueryClient } from "@tanstack/react-query";

import {
  registerPersonhood,
  type RegisterPersonhoodOutcome,
} from "@features/card/chain/register-personhood.ts";
import {
  nextAttemptAt,
  readyToFinishMembership,
  stopBackoffMs,
  registrationGate,
  type PersonhoodRegistrationRecord,
  type RegistrationStopKind,
} from "@features/card/domain/personhood-registration.ts";
import {
  finishRegistrationRun,
  recordRegistrationGate,
  recordRegistrationStage,
  startRegistrationRun,
} from "@features/card/chain/registration-diagnostics.ts";
import {
  clearPersonhoodRegistration,
  readPersonhoodRegistration,
  writePersonhoodRegistration,
  subscribePersonhoodRegistration,
} from "@features/card/storage/personhood-registration-store.ts";
import { recordMutation } from "@features/debug/debug-mutation-journal.ts";
import type { HumanityCardResult } from "@humanity/shared/card/read-humanity-card.ts";
import { getPeopleClient } from "@humanity/shared/chain/client.ts";
import { describeError } from "@humanity/shared/chain/error-detail.ts";
import {
  GAME_ACCOUNT_INDEX,
  resolveGameAccount,
} from "@humanity/shared/identity/game-account.ts";
import { loggerFor } from "@humanity/shared/logging/logger.ts";
import { membershipRootPending } from "@humanity/shared/card/username-claim.ts";
import { runFlow, type FlowRun } from "@humanity/shared/telemetry/flow.ts";
import type { TransactionPoolRejection } from "@humanity/shared/chain/transaction-submission.ts";
import { getForegroundSession, useForegroundSession } from "@shared/session/foreground-session.ts";

import { gameAccountLockName, withGameAccountSubmission } from "../chain/game-account-submission.ts";

const logger = loggerFor("card", "register-personhood");

const SCORE_REGISTER = "Score.register";

/** Shared so a remounted page still sees a registration in flight. */
export const REGISTER_PERSONHOOD_MUTATION_KEY = ["card", "register-personhood"] as const;

export const FINISHING_MEMBERSHIP_NOTE = "Finishing your membership…";
export const RETRY_MEMBERSHIP_NOTE = "We’ll try your membership again shortly.";
export const REOPEN_MEMBERSHIP_NOTE = "Reopen Humanity to try your membership again.";
export const UNSUPPORTED_HOST_MEMBERSHIP_NOTE = "Open Humanity in a supported wallet to finish your membership.";
const PREPARING_MEMBERSHIP_NOTE = "Preparing your membership…";
/** The score has recognised the person and their key is queued for the
 *  Membership ring, which the chain only rebuilds once the game's reporting
 *  has ended: nothing this app sends shortens that wait. */
export const WAITING_FOR_RING_NOTE = "Finishing your membership, this can take a while…";
/** The game is processing or about to change phase: also a wait nothing
 *  this app sends shortens. */
const WAITING_FOR_GAME_NOTE = WAITING_FOR_RING_NOTE;

/** A chain that says not ready while the card says ready waits this long
 *  for the card to catch up before asking again. */
const NOT_READY_PAUSE_MS = 60_000;
/** The game was about to change phase: read it again once it has, backing
 *  off over consecutive deferrals, since processing has no deadline. */
const DEFERRED_PAUSE_MS = [30_000, 60_000, 120_000, 300_000];

/** Per-owner hold for this launch (the gate's `pausedUntil`), for outcomes
 *  the record does not keep. Set to forever the moment an attempt fires, so
 *  two mounted pages acting on one "firing" render never both send, then
 *  settled by the outcome. Module state, so it outlives a remount. */
const pausedUntil = new Map<string, number>();

/** Attempts that reached the host or the chain, per foreground session: the
 *  first try and one retry. The host keeps the page alive between opens, so
 *  the budget is keyed on the session (`foreground-session.ts`), not on the
 *  page load, and the person's next open starts a fresh one. */
const MAX_AUTO_ATTEMPTS = 2;

interface VisitBudget {
  session: number;
  /** Outcomes that reached the host or the chain (sent, failed, refused…). */
  attempts: number;
  /** Consecutive stops that signed nothing (no account, a failed chain
   *  read, an exception, including a lock timeout): never spend the budget,
   *  but back off growing within the session. */
  quietStops: number;
  quietUntil: number;
  /** Consecutive attempts that waited for the game to change phase. */
  deferrals: number;
}
const visits = new Map<string, VisitBudget>();

/** A stop that signed nothing: back off growing, spend no attempt. */
function quietStop(visit: VisitBudget, owner: string): void {
  visit.quietStops += 1;
  visit.quietUntil = Date.now() + stopBackoffMs(visit.quietStops);
  pausedUntil.delete(owner);
}

/** This session's budget for `owner`; a new session starts from zero. */
function visitFor(owner: string, session = getForegroundSession().id): VisitBudget {
  const known = visits.get(owner);
  if (known?.session === session) return known;
  const fresh: VisitBudget = { session, attempts: 0, quietStops: 0, quietUntil: 0, deferrals: 0 };
  visits.set(owner, fresh);
  return fresh;
}
/** The last gate decision logged, so the log gets one line per change of
 *  inputs rather than one per render. Module state for the same reason. */
let lastGateLogged = "";

export function resetAutoRegisterPersonhoodForTests(): void {
  pausedUntil.clear();
  visits.clear();
  lastGateLogged = "";
}

export type AttemptOutcome =
  | RegisterPersonhoodOutcome
  | { kind: "no-candidate"; detail: string }
  | { kind: "threw"; detail: string };

export interface RegistrationAttemptOptions {
  source: "auto" | "manual";
  /** The account the card reads the game on (`playerIdentities`), logged
   *  beside the candidate so a mismatch is visible. */
  playAccount?: string | null;
}

function stoppedAfter(
  previous: PersonhoodRegistrationRecord | null,
  candidate: string | null,
  kind: RegistrationStopKind,
  nonce: number | undefined,
  hint: { notIncluded?: true; retrySoon?: true } = {},
): PersonhoodRegistrationRecord {
  return {
    status: "stopped",
    candidate,
    at: Date.now(),
    kind,
    nonce,
    ...(hint.notIncluded ? { notIncluded: true as const, ...(hint.retrySoon ? { retrySoon: true as const } : {}) } : {}),
    attempts: previous?.status === "stopped" ? previous.attempts + 1 : 1,
  };
}

/**
 * One registration attempt for `owner`, writing the never-twice record, the
 * mutation journal and the panel's run diagnostics. Shared by the automatic
 * gate and the debug panel's manual trigger; callers run it under
 * {@link REGISTER_PERSONHOOD_MUTATION_KEY} so the two are never in flight
 * together.
 */
export function attemptPersonhoodRegistration(
  owner: string,
  options: RegistrationAttemptOptions,
): Promise<AttemptOutcome> {
  return runFlow("membership.promotion", (flow) => runAttempt(owner, options, flow), {
    attributes: { source: options.source, "game.account.index": GAME_ACCOUNT_INDEX },
    // A stop that sent nothing because the chain said so is the flow doing
    // its job; everything else is the person not finishing Membership.
    outcome: ({ kind }) => ({
      kind,
      ok: kind === "registered" || kind === "not-ready" || kind === "deferred" || kind === "not-personhood-product",
    }),
  });
}

async function runAttempt(
  owner: string,
  { source, playAccount = null }: RegistrationAttemptOptions,
  flow: FlowRun,
): Promise<AttemptOutcome> {
  startRegistrationRun(source);
  const finish = (outcome: AttemptOutcome): AttemptOutcome => {
    finishRegistrationRun({
      kind: outcome.kind,
      detail: outcome.kind === "registered" ? `${outcome.confirmed ? "finalized" : "unconfirmed"}` : outcome.detail,
      ...(outcome.kind === "registered" ? { txHash: outcome.txHash } : {}),
    });
    logger.info("{source} registration settled as {kind}", { source, kind: outcome.kind });
    return outcome;
  };
  try {
    if (!navigator.locks) {
      return finish({ kind: "unsupported-host", reason: "account-lock", detail: "The host has no account submission lock" });
    }
    const candidate = await resolveGameAccount();
    if (candidate == null) {
      const detail = `the game account at index ${GAME_ACCOUNT_INDEX} did not resolve`;
      logger.error("stage candidate: {detail}", { detail });

      recordMutation(SCORE_REGISTER, "rejected", detail);
      return finish({ kind: "no-candidate", detail });
    }
    logger.info(
      "stage candidate: {source} run registers index {index} {candidate}; the card plays as " +
        "{playAccount} ({relation})",
      {
        source,
        index: GAME_ACCOUNT_INDEX,
        candidate: candidate.address,
        playAccount: playAccount ?? "unknown",
        relation:
          playAccount == null
            ? "not known"
            : playAccount === candidate.address
              ? "same account"
              : "DIFFERENT: the card was read on another account",
      },
    );
    return await withGameAccountSubmission(candidate.address, async (signal, deadline) => {
      const previous = readPersonhoodRegistration(owner);
      if (previous === undefined) {
        // A receipt this build cannot read (corrupt, or another version's)
        // must neither block registration for good nor be trusted: hold as
        // if a send were on its way, so the next try follows the settle
        // window and re-reads the chain.
        const detail = "replaced an unreadable membership registration receipt with a settle hold";
        // Read back: storage that cannot be read at all heals nothing.
        if (!writePersonhoodRegistration(owner, { status: "sending", candidate: candidate.address, at: Date.now() }) ||
            readPersonhoodRegistration(owner) == null) {
          throw new Error("Could not read the membership registration receipt");
        }
        logger.warning("stage receipt: {detail}", { detail });
        recordMutation(SCORE_REGISTER, "rejected", detail);
        return finish({ kind: "threw", detail });
      }
      if (previous && nextAttemptAt(previous) > Date.now()) {
        return finish({ kind: "not-ready", detail: "Membership registration already attempted" });
      }
      // Written before anything reaches the host: a reload from here on finds a
      // registration on its way, not a blank slate to send again.
      const previousNonce = previous?.candidate === candidate.address ? previous.nonce : undefined;
      const remembered = writePersonhoodRegistration(owner, {
        status: "sending",
        nonce: previousNonce,
        candidate: candidate.address,
        at: Date.now(),
      });
      if (!remembered) throw new Error("Could not save the membership registration receipt");
      recordMutation(SCORE_REGISTER, "submitted", `${source} index ${GAME_ACCOUNT_INDEX} ${candidate.address}`);
      const { api, client, network } = await getPeopleClient();
      signal.throwIfAborted();
      let nonce: number | undefined;
      const settleReceipt = (txHash: string, result: "finalized" | "failed" | TransactionPoolRejection) => {
        // Finality can arrive in the same event burst as inclusion. Apply it
        // after the lock holder saves the sent receipt, only to this hash.
        // Only this synchronous receipt update is queued. A weekly submission
        // ahead of it may use the entire signing budget before releasing the lock.
        void navigator.locks.request(gameAccountLockName(candidate.address), () => {
          const receipt = readPersonhoodRegistration(owner);
          if (receipt?.status !== "sent" || receipt.txHash !== txHash) return;
          if (result !== "finalized") {
            const rejected = typeof result !== "string";
            writePersonhoodRegistration(owner, stoppedAfter(previous, candidate.address, "failed",
              rejected ? previousNonce : receipt.nonce,
              rejected ? { notIncluded: true, ...(result.retryable ? { retrySoon: true } : {}) } : {}));
          }
          recordMutation(SCORE_REGISTER, result === "finalized" ? "finalized" : "failed",
            typeof result === "string" ? txHash : `${txHash} ${result.reason}: ${result.detail}`);
        }).catch((error: unknown) => logger.warning("could not record membership finality: {detail}", { detail: describeError(error) }));
      };
      const outcome = await registerPersonhood({
        signal,
        api,
        client,
        network,
        candidate,
        onSigning: (signedNonce) => {
          deadline.check();
          nonce = Math.max(previousNonce ?? signedNonce, signedNonce);
          if (!writePersonhoodRegistration(owner, {
            status: "sending", candidate: candidate.address, at: Date.now(), nonce,
          })) throw new Error("Could not save the promotion nonce");
          logger.info("signing Score.register with {submissionSecondsLeft}s left", {
            submissionSecondsLeft: Math.max(0, Math.floor((deadline.submissionEndsAt - Date.now()) / 1000)),
          });
        },
        onBroadcast: (txHash) => writePersonhoodRegistration(owner, {
          status: "sent", candidate: candidate.address, at: Date.now(), txHash, nonce,
        }),
        onFinalized: ({ txHash, ok }) => settleReceipt(txHash, ok ? "finalized" : "failed"),
        onPoolRejectionAfterInclusion: (txHash, rejection) => settleReceipt(txHash, rejection),
        onStage: (stage) => {
          recordRegistrationStage(stage);
          // The panel reads the whole line; the span only its stable head
          // ("sign", "broadcast"), never the address or hash that follows.
          flow.stage(stage.split(/[\s:]/, 1)[0] ?? stage);
        },
      });
      signal.throwIfAborted();
      switch (outcome.kind) {
        case "registered":
          flow.set({ "tx.confirmed": outcome.confirmed });
          writePersonhoodRegistration(owner, {
            status: "sent",
            candidate: candidate.address,
            at: Date.now(),
            txHash: outcome.txHash,
            nonce,
          });
          recordMutation(
            SCORE_REGISTER,
            outcome.confirmed ? "finalized" : "unknown",
            `${candidate.address} ${outcome.txHash}`,
          );
          break;
        case "not-ready":
        case "deferred":
        case "read-failed":
        case "not-personhood-product":
          // Nothing was sent: whatever stood before this attempt still stands,
          // except a settled hold that never signed (no nonce, e.g. one that
          // replaced an unreadable receipt) once the chain has nothing to
          // register: kept, it would block the weekly renewal for good.
          if (previous == null ||
              (outcome.kind === "not-ready" && previous.status === "sending" && previous.nonce === undefined)) {
            clearPersonhoodRegistration(owner);
          } else writePersonhoodRegistration(owner, previous);
          recordMutation(SCORE_REGISTER, "rejected", `${outcome.kind}: ${outcome.detail}`);
          break;
        default: {
          const hint = outcome.kind === "failed" ? { notIncluded: outcome.notIncluded, retrySoon: outcome.retrySoon } : {};
          const retainedNonce = outcome.kind === "failed" && !hint.notIncluded ? nonce ?? previousNonce : previousNonce;
          writePersonhoodRegistration(owner, stoppedAfter(previous, candidate.address, outcome.kind, retainedNonce, hint));
          recordMutation(
            SCORE_REGISTER,
            outcome.kind === "failed" ? "failed" : "rejected",
            `${outcome.kind}: ${outcome.detail}`,
          );
        }
      }
      return finish(outcome);
    });
  } catch (error) {
    const detail = describeError(error);
    recordMutation(SCORE_REGISTER, "failed", detail);
    logger.error("{source} registration threw: {detail}", { source, detail });
    return finish({ kind: "threw", detail });
  }
}

/**
 * Fire the registration for a card that has cleared the threshold, retry it
 * once per foreground session after a stop, and say where it stands: `null`
 * when there is nothing to say, else the one quiet line the home shows under
 * the card. `live` is false on demo and fixture pages, which never send
 * anything.
 */
export function useAutoRegisterPersonhood(
  card: HumanityCardResult | undefined,
  live: boolean,
): string | null {
  const queryClient = useQueryClient();
  // Read off the mutation cache, not the observer: an attempt started from
  // an effect can outlive the observer that started it (a remount, or
  // StrictMode's effect replay), which then never hears it settle.
  const busy = useIsMutating({ mutationKey: REGISTER_PERSONHOOD_MUTATION_KEY }) > 0;
  const { mutate } = useMutation<AttemptOutcome, unknown, { owner: string; playAccount: string }>({
    mutationKey: REGISTER_PERSONHOOD_MUTATION_KEY,
    // The hold is settled here, not in `onSuccess`: the attempt can outlive
    // the observer that started it.
    mutationFn: async ({ owner, playAccount }) => {
      // Attempts are charged to the session the attempt started in, so one
      // that straddles a reopen leaves the new session's budget whole. What
      // the card says next (a deferral, a quiet stop) goes to the session now
      // on screen.
      const started = visitFor(owner);
      let outcome: AttemptOutcome;
      try {
        outcome = await attemptPersonhoodRegistration(owner, { source: "auto", playAccount });
      } catch (error) {
        // Never leave the in-flight hold behind: it would outlive every reopen.
        quietStop(visitFor(owner), owner);
        throw error;
      }
      const current = visitFor(owner);
      if (outcome.kind !== "deferred") current.deferrals = 0;
      switch (outcome.kind) {
        case "not-ready":
          // A preflight check sent nothing. Re-read once the card advances.
          pausedUntil.set(owner, Date.now() + NOT_READY_PAUSE_MS);
          break;
        case "deferred":
          current.deferrals += 1;
          pausedUntil.set(owner, Date.now() +
            DEFERRED_PAUSE_MS[Math.min(current.deferrals, DEFERRED_PAUSE_MS.length) - 1]!);
          break;
        case "not-personhood-product":
          // A preview deploy never may send: keep the forever hold.
          break;
        case "threw":
        case "no-candidate":
        case "read-failed":
          quietStop(current, owner);
          break;
        default:
          started.attempts += 1;
          current.quietStops = 0;
          pausedUntil.delete(owner);
      }
      return outcome;
    },
    onSuccess: (outcome) => {
      if (outcome.kind === "registered") {
        void queryClient.invalidateQueries({ queryKey: ["chain", "humanity-card"] });
      }
    },
  });
  // Re-renders when a hold runs out, so the retry fires without a relaunch;
  // `tick` re-arms the timer should it fire a hair early.
  const [tick, wake] = useReducer((n: number) => n + 1, 0);
  // A new session (the person reopened Humanity) re-renders with a fresh budget.
  const session = useForegroundSession();

  const resolved = live && card?.kind === "card" ? card : null;
  const owner = resolved?.accountAddress ?? null;
  // Optional on purpose: a card hydrated from an older persisted cache can
  // predate `playerIdentities`, and the gate must never throw over a field
  // it only logs.
  const playAccount = resolved?.playerIdentities?.accountAddress ?? "";
  useEffect(() => owner == null ? undefined : subscribePersonhoodRegistration(owner, wake), [owner]);
  const record = owner == null ? null : readPersonhoodRegistration(owner);
  const visit = owner == null ? null : visitFor(owner, session.id);
  const spent = (visit?.attempts ?? 0) >= MAX_AUTO_ATTEMPTS;
  const paused = owner == null ? 0 : Math.max(pausedUntil.get(owner) ?? 0, visit?.quietUntil ?? 0);
  const gate = registrationGate({
    live,
    card:
      card?.kind === "card"
        ? { kind: "card", owner: card.accountAddress, state: card.state, playAccount }
        : card,
    busy,
    pausedUntil: paused,
    attemptsSpent: spent,
    hasSubmissionLock: !!navigator.locks,
    record: record ?? null,
    now: Date.now(),
  });
  // A spent budget waits for the next session, which re-renders by itself.
  const wakeAt = gate.kind === "holding" ? nextAttemptAt(record ?? null) : gate.kind === "paused" && !spent ? paused : 0;

  useEffect(() => {
    const signature = `${gate.kind}|${gate.detail}`;
    if (signature !== lastGateLogged) {
      lastGateLogged = signature;
      recordRegistrationGate(gate);
      logger.info("stage gate: {kind}; {detail}", { kind: gate.kind, detail: gate.detail });
    }
    if (owner == null || gate.kind !== "firing") return;
    // Checked again here, not only in the gate: the gate was computed at
    // render, and two mounted pages (or an effect replay) can both act on
    // one "firing" render before either registers its mutation.
    const current = visitFor(owner);
    if (current.attempts >= MAX_AUTO_ATTEMPTS) return;
    if (Math.max(pausedUntil.get(owner) ?? 0, current.quietUntil) > Date.now()) return;
    pausedUntil.set(owner, Number.POSITIVE_INFINITY);
    mutate({ owner, playAccount });
  }, [gate.kind, gate.detail, owner, playAccount, mutate]);

  useEffect(() => {
    if (!Number.isFinite(wakeAt) || wakeAt <= 0) return;
    const timer = setTimeout(wake, Math.max(wakeAt - Date.now(), 0));
    return () => clearTimeout(timer);
  }, [wakeAt, tick]);

  if (resolved != null && resolved.state.kind === "member" && membershipRootPending(resolved)) {
    return PREPARING_MEMBERSHIP_NOTE;
  }
  if (resolved == null || !readyToFinishMembership(resolved.state)) return null;
  if (resolved.membershipStanding?.position.kind === "onboarding") return WAITING_FOR_RING_NOTE;
  // No retry or reopen helps a host that cannot register.
  if (gate.kind === "unsupported-host" || (!busy && record?.status === "stopped" && record.kind === "unsupported-host")) {
    return UNSUPPORTED_HOST_MEMBERSHIP_NOTE;
  }
  if (busy) return FINISHING_MEMBERSHIP_NOTE;
  // Spent: nothing more happens this session, whatever the record says,
  // unless a send is still settling (holding on `sending`/`sent`).
  if (spent && (gate.kind === "paused" || record?.status === "stopped")) return REOPEN_MEMBERSHIP_NOTE;
  if ((visit?.deferrals ?? 0) > 0) return WAITING_FOR_GAME_NOTE;
  if (record?.status === "stopped") return RETRY_MEMBERSHIP_NOTE;
  if (record != null) return FINISHING_MEMBERSHIP_NOTE;
  // A quiet stop left no receipt: it is retried by itself within the session.
  return (visit?.quietStops ?? 0) > 0 ? RETRY_MEMBERSHIP_NOTE : null;
}
