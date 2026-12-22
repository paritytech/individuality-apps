// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * When the home may send `Score.register` on its own, and how often.
 *
 * Two sends, one policy. The first registration carries the person's key
 * (`Score.register(Some(key))`), for a card that is finishing by its
 * `register` step. The restore carries none (`Score.register(None)`), for a
 * suspended member `restoreReadiness` of `@individuality/standing` says to
 * send for: suspended by the score, the score qualifying, still seated among
 * the players, and no sign-up of any surface on its way, a sign-up window
 * open or not. Which card is which is the
 * standing's to say (`registrationIntent`); nothing here decides it again.
 *
 * Pure policy over the card state and the per-person registration record
 * (`personhood-registration-store.ts`), which both sends share: they sign
 * with the same account and ride the same fee-free allowance, so one backoff
 * holds for both. The hook that sends lives in
 * `use-auto-register-personhood.ts`. Nothing is ever sent twice blindly: a
 * record that says a registration is on its way blocks every resend until
 * it is old enough that the transaction has either landed or been dropped,
 * and even then the chain is asked again first.
 */
import { restoreReadiness, type RestoreReadiness } from "@individuality/standing";
import { cardStateTag, type HumanityCardState } from "@humanity/shared/card/humanity-card-state.ts";

/** Why the last attempt stopped, kept for the debug panel and the log. */
export type RegistrationStopKind = "unsupported-host" | "refused" | "failed";

// The signed nonce is shared with other tabs, including after a finalized failure.
export type PersonhoodRegistrationRecord = (
  /** Handed to the chain (or about to be): blocks resends. */
  | { status: "sending"; candidate: string; at: number }
  | { status: "sent"; candidate: string; at: number; txHash: string }
  | {
      status: "stopped";
      candidate: string | null;
      at: number;
      kind: RegistrationStopKind;
      /** Consecutive stops, which sets the backoff before the next try. */
      attempts: number;
    }
) & { nonce?: number };

/** A sent registration that the card has still not caught up with after
 *  this long has either landed unseen or been dropped: the chain decides. */
export const SENT_SETTLE_MS = 10 * 60_000;

/** Wait after the n-th consecutive stop (1-based), capped at the last: a
 *  stop is retried for as long as the app is open, so a dropped host or RPC
 *  connection heals by itself. */
const STOP_BACKOFF_MS = [10_000, 30_000, 60_000, 2 * 60_000, 5 * 60_000];

export function stopBackoffMs(attempts: number): number {
  const index = Math.min(Math.max(attempts, 1), STOP_BACKOFF_MS.length) - 1;
  return STOP_BACKOFF_MS[index] ?? STOP_BACKOFF_MS[STOP_BACKOFF_MS.length - 1]!;
}

/**
 * When `record` next allows an attempt: `sending`/`sent` once old enough to
 * have settled, `stopped` after its backoff. The attempt re-reads the chain
 * before it sends anything.
 */
export function nextAttemptAt(record: PersonhoodRegistrationRecord | null): number {
  if (record == null) return 0;
  return record.status === "stopped"
    ? record.at + stopBackoffMs(record.attempts)
    : record.at + SENT_SETTLE_MS;
}

/** Which `Score.register` a card calls for. */
export type RegistrationSend = "register" | "restore";

/** What the card calls for now: a send, or why none. */
export type RegistrationIntent =
  | { send: RegistrationSend }
  | { send: null; why: string };

/**
 * The send `state` calls for, given whether a sign-up of any surface is on
 * its way (null or undefined while unread).
 *
 * - `register`: the card is finishing and its key is not sent yet. The
 *   standing's rule is the SDK's `readyToRegister` on a row the Membership
 *   ring has not taken, so a removed person, whose key the ring holds
 *   suspended, is never here: a registration of theirs would send the same
 *   key again and be refused (`KeyAlreadyInUse`), over and over.
 * - `restore`: a suspended member the package says to send for
 *   (`restoreReadiness`). `ownRow` is false for a row that sits under the
 *   person's alias: the game account does not own it, and cannot restore it.
 */
export function registrationIntent(
  state: HumanityCardState,
  signUpOnItsWay: boolean | null | undefined,
  ownRow = true,
): RegistrationIntent {
  if (state.stage === "finishing" && state.step === "register") return { send: "register" };
  if (state.stage !== "suspended") return { send: null, why: `card is ${describeState(state)}` };
  if (!ownRow) return { send: null, why: "suspended, and the score row is not under the game account" };
  const readiness = restoreReadiness(state, signUpOnItsWay ?? null);
  if (readiness.restore === "send") return { send: "restore" };
  return { send: null, why: `suspended, restore ${describeReadiness(readiness)}` };
}

function describeReadiness(readiness: Exclude<RestoreReadiness, { restore: "send" }>): string {
  return readiness.restore === "wait" ? `waits on ${readiness.on}` : `not sent (${readiness.why})`;
}

/**
 * Why the automatic registration did or did not fire, with every input that
 * decided it spelled out — the line the debug panel shows and the log
 * records once per change.
 */
export type RegistrationGate =
  | { kind: "not-live"; detail: string }
  | { kind: "no-card"; detail: string }
  | { kind: "not-ready"; detail: string }
  | { kind: "in-flight"; detail: string }
  | { kind: "paused"; detail: string }
  | { kind: "holding"; detail: string }
  | { kind: "unsupported-host"; detail: string }
  | { kind: "firing"; detail: string; send: RegistrationSend };

export interface RegistrationGateInput {
  live: boolean;
  /** Card state, `account-unavailable`, or undefined while it has not read.
   *  `ownRow` is false when the score row sits under the person's alias. */
  card:
    | { kind: "card"; owner: string; state: HumanityCardState; playAccount: string; ownRow?: boolean }
    | { kind: "account-unavailable" }
    | undefined;
  busy: boolean;
  hasSubmissionLock?: boolean;
  /** In-memory hold for this launch, from outcomes the record does not
   *  keep: a chain that says not ready yet, or a preview deploy (forever). */
  pausedUntil: number;
  record: PersonhoodRegistrationRecord | null;
  now: number;
  /** Whether a sign-up of any surface is on its way, which holds the restore; null while unread. */
  signUpOnItsWay?: boolean | null;
}

function describeState(state: HumanityCardState): string {
  return state.stage === "candidate" && state.progress !== null
    ? `candidate, score ${state.progress.score}/${state.progress.threshold}`
    : cardStateTag(state);
}

export function registrationGate(input: RegistrationGateInput): RegistrationGate {
  const { card } = input;
  if (!input.live) return { kind: "not-live", detail: "not the live card (demo or fixture page)" };
  if (card == null) return { kind: "no-card", detail: "the card has not read yet" };
  if (card.kind === "account-unavailable") {
    return { kind: "no-card", detail: "the card read found no account" };
  }
  const who = `owner ${card.owner}, card plays as ${card.playAccount}`;
  const intent = registrationIntent(card.state, input.signUpOnItsWay, card.ownRow !== false);
  if (intent.send === null) return { kind: "not-ready", detail: `${intent.why}; ${who}` };
  if (input.hasSubmissionLock === false) return { kind: "unsupported-host", detail: "The host has no account submission lock" };
  if (input.busy) return { kind: "in-flight", detail: `a registration is already running; ${who}` };
  const { record } = input;
  if (record != null && input.now < nextAttemptAt(record)) {
    const why = record.status === "stopped" ? `stopped (${record.kind}, ${record.attempts}x)` : record.status;
    return {
      kind: "holding",
      detail:
        `last attempt ${why} at ${new Date(record.at).toISOString()}; ` +
        `next try after ${new Date(nextAttemptAt(record)).toISOString()}; ${who}`,
    };
  }
  if (input.now < input.pausedUntil) {
    const until = Number.isFinite(input.pausedUntil)
      ? `until ${new Date(input.pausedUntil).toISOString()}`
      : "for this launch";
    return { kind: "paused", detail: `paused ${until}; ${who}` };
  }
  return { kind: "firing", send: intent.send, detail: `${intent.send}: card is ${describeState(card.state)}; ${who}` };
}
