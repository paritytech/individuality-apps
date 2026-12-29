// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Signs the player up from the chat with the engine the app signs up with, so
 * the sign-up carries a ticket the host signs for every prize draw of the game.
 *
 * A draw takes tickets only inside the sign-up call, and no call enters one
 * afterwards, so registering from the chat means the worker signs up itself.
 * It decides the seat with `seatFor`, the way the home screen of the app does,
 * binds the lite alias first when the free route has no binding yet, and hands
 * the engine what the host does for a sign-up in the product SDK's terms
 * (`GameRegistrationCapabilities`): the signer and the submission, the draw
 * tickets, and the personhood keys for the lite proof and a recognized
 * person's draw proofs, which is the only entry the chain takes from a member.
 * The seat, the bind and the sign-up are @individuality/sign-up's chain side,
 * over the SDK's `registerForGame`. When the draw cannot be entered the
 * sign-up still goes, without the ticket, and the journey says why.
 *
 * The engine comes from `@jollity/game-chain/engine` over the unsafe API of the
 * worker client, which keeps the 865 KB of descriptors the typed API needs out
 * of the QuickJS bundle. Both APIs decode with the metadata of the chain, and
 * the unsafe one only skips the compatibility checks.
 *
 * An unfunded account opens the app, which says how much is missing, and so
 * does a host that hands over no signer.
 *
 * Every step of a sign-up is also kept in host storage under
 * `GAME_REGISTRATION_KEY`, the record of @individuality/shared-records
 * that the home of the app and other products read instead of offering
 * Register (issues 694 and 1316): registering from the tap, sent from the
 * broadcast, registered once the chain holds the player, failed when it ended
 * any other way, and cleared when the app takes the sign-up over or the watch
 * ran out. The transaction is watched for `REGISTRATION_WATCH_MS` from the
 * broadcast, since the readers judge by it how long a sent record counts.
 */
import type { PeopleClient } from "@jollity/game-chain"
import { createChainEngine } from "@jollity/game-chain/engine"
import { cardCopy, type SignupStep } from "./card"
import {
  COMMUNICATION_KEY_KEY,
  gameRegistrationStore,
  parseCommunicationKey,
  REGISTRATION_WATCH_MS,
  registrationInFlight,
  type GameRegistration,
  type GameRegistrationStore,
  type RegistrationPhase,
} from "@individuality/shared-records"
import { COMMUNICATION_ENTROPY_CONTEXT, network, type GameEngine } from "@jollity/protocol"
import {
  BIND_TIMEOUT_MS,
  classifyPermanent,
  communicationKeyFrom,
  communicationKeyRecord,
  drawResult,
  type Permanent,
  reusableCommunicationKey,
  signupFailureReason,
} from "@individuality/sign-up"
import { classifyHostFailure, dispatchErrorName, isNonceRefusal, isTrackingStopped } from "@individuality/people-chain"
import type {
  GameRegistrationCapabilities,
  GameSeat,
  SignUpSubmitResult,
  SubmitSignUp,
} from "@parity/product-sdk-individuality"
import { AccountId } from "polkadot-api"
import type { People } from "./chain"
import type { WorkerHost } from "./host"
import { tryWriteJSON, within } from "./state"
import { chatCount, chatFailure, chatJourney, describeError, describeErrorChain, isExpected, type ChatJourney } from "./telemetry"

/** What the card shows of a sign-up from the chat. */
export type SignupState =
  /**
   * `handedOff` names the game a sign-up went to the app for, which takes it
   * over under the same reminder. `unsettled` names one whose transaction was
   * broadcast but neither settled nor showed on chain in time, left to the poll.
   */
  | { kind: "idle"; handedOff?: number; unsettled?: number }
  /** `step` is the one it is in, which the card shows as how far it got. */
  | { kind: "busy"; gameIndex: number; step: SignupStep }
  /** On the wire, so the card shows the player registered before the chain does. */
  | { kind: "sent"; gameIndex: number }
  /**
   * `needs` names what the player has to allow or set up before a tap can
   * sign up. `auto` marks a failure the worker's own sign-up takes on from:
   * one it started without a tap, or a tap's that failed for the moment and
   * was handed to it (`handOver`).
   */
  | { kind: "failed"; gameIndex: number; notice: string; needs?: SignupNeed; auto?: true }

/** What a gate of the sign-up can wait on the player for: the reminders, the
 *  notifications, the alarms or the calendar the host named as refused, a
 *  username the People chain knows (set up in Humanity), or a host new enough
 *  to remind. */
export type SignupNeed = "notifications" | "notifications-refused" | "alarms" | "calendar" | "username" | "update"

/** The calls of the engine a sign-up makes: the shared sign-up's chain side. */
export type SignupEngine = Pick<GameEngine, "seat" | "holdsLiteKey" | "bind" | "register">

export interface SignupDependencies {
  host: WorkerHost
  /** The engine and the address the app plays as, or null while the host hands over no chain or account. */
  connect: () => Promise<{ engine: SignupEngine; address: string } | null>
  /** The product account that signs, the one the app plays as. */
  account: { name: string; index: number }
  /**
   * Null once the reminders of the game are in place, else the notice that
   * keeps Register from signing up. `silent` is a sign-up nobody tapped for:
   * the gate never asks the player anything then, and blocks where it would.
   */
  remindersInPlace: (blocked: (reason: string, needs?: SignupNeed) => void, options: { silent: boolean }) => Promise<string | null>
  /** Reports a stopped worker's older attempt before this worker can replace its record. */
  reportInterrupted: () => Promise<boolean>
  /** Opens the app, for a sign-up only the app can make. */
  openApp: () => Promise<unknown>
  /** The name link (./name-gate.ts): `linked` once the player's username is
   *  linked to the account, or `not-linked` when the wait ran out. A sign-up
   *  never goes without it (#456). */
  nameInPlace?: () => Promise<"linked" | "not-linked">
  /** Whether the latest link found that nobody owns the username on the
   *  People chain: the gate then answers `not-linked` at once (#1115). */
  nameUnowned?: () => boolean
  /** Asks for the name link once more after a sign-up from here lands
   *  (./name-link.ts): a no-op once it is linked, which the sign-up waited
   *  for. Never part of the sign-up itself. */
  linkName?: () => void
  log?: (kind: "info" | "error", text: string) => void
  /**
   * Whether the worker's own sign-up takes over the game when a tap's
   * sign-up for it failed for the moment (`takesOverFailedTap` of
   * ./auto-signup.ts). The failure then reads as the worker's (`auto`), which
   * neither stops the poll's try nor shows to a player who takes part.
   */
  handOver?: (gameIndex: number) => boolean
}

/** Who started a sign-up: the player's tap (the default), or the poll for a player who takes part every week (./auto-signup.ts). */
export interface RegisterFrom {
  source?: "tap" | "auto"
  /**
   * Asked before the signer and again before the sign-up goes out: false
   * withdraws a sign-up nobody tapped for, as when the player turned the
   * weekly sign-up off while it ran, or the game it was for is no longer the
   * one open. Nothing is signed then.
   */
  stillWanted?: (at: "signer" | "send") => boolean | Promise<boolean>
  /**
   * Called once a sign-up nobody tapped for passed its last checks, right
   * before its transaction is first submitted: it stores that the try may
   * from now on have gone out, and resolves whether storage took it. False
   * sends nothing.
   */
  beforeSend?: () => Promise<boolean>
}

/** How a sign-up ended, in the words of its journey: the outcome and the stage or reason it names. */
export interface SignupEnd {
  outcome: string
  reason?: string
  /** The transaction of this sign-up went out, so it may land whatever the outcome says. */
  broadcast?: true
  /**
   * The chain confirmed this sign-up's own transaction: its watch settled
   * with success. A re-read that finds the player in after a refusal or a
   * lost watch says nothing of whose sign-up landed, and never sets it.
   */
  confirmed?: true
}

export interface Signup {
  state(): SignupState
  subscribe(listener: () => void): () => void
  /** Signs up for the game, unless a sign-up is already on its way, and resolves how it ended, or null when it did not start. */
  register(gameIndex: number, from?: RegisterFrom): Promise<SignupEnd | null>
}

/**
 * How long one host or chain call of a sign-up may take before the sign-up
 * ends failed. product-sdk-host drops its answer for a call truapi rejects,
 * and a call that never answers would hold the sign-up (busy, the card
 * spinning, every later tap dropped) for the life of the worker. The signer
 * gets longer, since the host may ask the player first.
 *
 * `SENT_TTL_MS` in @individuality/shared-records counts on the step deadline
 * for the chain read after the watch of the transaction, so the two move
 * together.
 */
export const SIGNUP_STEP_DEADLINE_MS = 30_000
export const SIGNER_DEADLINE_MS = 60_000
const HANDOFF_MARKER_WAIT_MS = 2_000
/** How long an automatic sign-up waits for its `registering` record to land before it asks whether it is still wanted; a storage that never answers holds it no longer. */
const RECORD_WRITE_WAIT_MS = 5_000
/**
 * How long a sign-up nobody tapped for may take from its submit to its
 * broadcast. A tap's signing is not bounded, since the player may be reading
 * a prompt; an automatic one prompts nothing, so a submit that has not gone
 * out by then is a host call that died. It is given up on (the abort stops
 * the submission before the broadcast), and the worker's sign-up is free
 * again for the player's tap. The SDK waits for the draws for 20 s at most.
 */
export const AUTO_SIGN_DEADLINE_MS = 3 * 60_000
/**
 * The last checks of a sign-up nobody tapped for count only while they are
 * this fresh when its transaction is submitted: a worker frozen while it
 * stored the send's marker resumes with checks it can no longer go by. Longer
 * than a storage call's own deadline, so only a freeze trips it.
 */
export const AUTO_SEND_FRESH_MS = 60_000

/**
 * The waits before a bind that failed for the moment goes again: a stale or
 * future nonce, a deadline, a host hiccup. The seat is read again after each
 * wait first, since a bind refused as Stale usually lost only its resend: its
 * own transaction, with the same nonce, landed. A bind refused for good is
 * never tried again (the lite route closes), and one the player declined
 * neither. Short, so a tap's sign-up still lands while the player looks on.
 */
export const BIND_RETRY_WAITS_MS = [3_000, 10_000] as const

/** The key the host derives the communication identifier of every sign-up from. */

/** The engine of the app over the unsafe API of the worker client, as the header says. */
export function signupEngine(people: People): GameEngine {
  return createChainEngine({ client: people.client, api: people.api as unknown as PeopleClient["api"] }, { tld: network().dotnsTLD })
}

/**
 * The sign-up's submission, as the SDK's `registerForGame` hands it over
 * (`SubmitSignUp`): the transaction's own watch, which the worker reads
 * without product-sdk-tx. It settles at the block `waitFor` names, says when
 * the transaction is on the wire, and never throws: a refused signing is
 * `refused`, a watch that lost the transaction is `landingUnknown`, and an
 * abort before the broadcast sends nothing.
 */
export const submitSignUp: SubmitSignUp = (tx, signer, options) =>
  new Promise<SignUpSubmitResult>((resolve) => {
    let settled = false
    let broadcast = false
    // the watch may answer while subscribe is still running, before `sub` is set
    // eslint-disable-next-line prefer-const
    let sub: { unsubscribe(): void } | undefined
    const done = (result: SignUpSubmitResult) => {
      if (settled) return
      settled = true
      options.signal?.removeEventListener("abort", onAbort)
      sub?.unsubscribe()
      resolve(result)
    }
    const onAbort = () => {
      if (!broadcast) done({ ok: false, code: "Aborted" })
    }
    options.signal?.addEventListener("abort", onAbort, { once: true })
    sub = tx.createSubmitAndWatch(signer).subscribe({
      next: (event) => {
        if (event.type === "broadcasted") {
          broadcast = true
          options.onBroadcast?.()
        } else if (event.type === "finalized" || (event.type === "inBestBlock" && options.waitFor === "best-block")) {
          done(event.ok ? { ok: true } : { ok: false, code: dispatchErrorName(event.dispatchError) })
        }
      },
      error: (error) => {
        const message = describeError(error)
        done({
          ok: false,
          code: dispatchErrorName(error),
          message,
          cause: error,
          ...(signingRefused(message) ? { refused: true } : {}),
          ...(isTrackingStopped(error) ? { landingUnknown: true } : {}),
        })
      },
      complete: () =>
        done({ ok: false, code: "Dropped", message: "the watch ended before any block held the transaction", landingUnknown: true }),
    })
    if (settled) sub.unsubscribe()
  })

/** A signing the player cancelled, by the words the shared host classifier
 *  reads as a decline (@individuality/people-chain), as the app's flow reads it. */
export const signingRefused = (errorText: string): boolean => classifyHostFailure(errorText) === "declined"

/** A skip reason is free text; the journey keeps it short and readable. */
const maskedReason = (reason: string) => describeError(reason).slice(0, 120)

/** The failures the player's own answer makes expected, as the app's markExpected does. */
const expectedAttrs = (reason: string): Record<string, string> => (isExpected("signup-failed", reason) ? { "journey.expected": "true" } : {})

/** Who started a sign-up, as its journey and every count of it say: the player's tap, or the poll's weekly sign-up. */
type SignupSource = "tap" | "auto"
const sourceOf = (trace: { auto?: boolean }): SignupSource => (trace.auto ? "auto" : "tap")

/** A sign-up that did not land: the failure event carries the same reason as its journey end, and who started it. */
function reportSignupFailure(reason: string, route: string, error: string, source: SignupSource): void {
  chatFailure("signup-failed", reason, { route, error, source }, { "signup.source": source })
}

/** What a sign-up learned on its way, for its journey and its failure event. */
interface Trace {
  journey: ChatJourney
  /** Stable identity written after every journey end. */
  attempt: number
  /** the step it is in: the stage a failure is filed under */
  stage: "reminders" | "name" | "signer" | "route" | "bind" | "register"
  route?: string
  /** when the player tapped Register, device clock ms */
  startedAt?: number
  /** a sign-up nobody tapped for, which asks the player nothing and opens nothing */
  auto?: boolean
  /** see RegisterFrom */
  stillWanted?: RegisterFrom["stillWanted"]
  /** see RegisterFrom */
  beforeSend?: RegisterFrom["beforeSend"]
  /** the reason the end names when it is not the stage, as for a block or a hand-off */
  endReason?: string
  /** how the journey ended, for the caller of register */
  end?: SignupEnd
  /** the transaction went out, so a failure after it says nothing of whether it landed */
  wired?: boolean
  /** the watch of this sign-up's own transaction settled with success */
  confirmed?: boolean
  /** reads the seat again, set once the sign-up has an engine */
  reread?: () => Promise<GameSeat>
}

/**
 * How long a failure after the broadcast waits before the chain is read, about
 * two blocks, as LANDING_WAIT_MS in lib/game-source.ts. A sign-up has landed
 * after the host said "Tracking stopped".
 */
export const LANDING_WAIT_MS = 12_000

/** Where the last run's journey left its mark, so a record is reported once. */
const SIGNUP_REPORTED_KEY = "jollity.signup.reported"

/** The shared store of the record over this worker's host storage, with the deadlines and the telemetry of ./state. */
function registrationStore(host: WorkerHost): GameRegistrationStore {
  return gameRegistrationStore(async () => ({
    readJSON: (key) => within(host.storage.readJSON(key)),
    writeJSON: async (key, value) => void (await tryWriteJSON(host, key, value)),
  }))
}

/**
 * Ends a journey before its durable marker, then retries one failed host write.
 * Every normal and interrupted sign-up end goes through this ordering.
 */
async function endSignupJourney(
  host: WorkerHost,
  journey: ChatJourney,
  identity: number,
  outcome: string,
  attrs?: Record<string, string>,
  ended?: () => void,
): Promise<void> {
  journey.end(outcome, attrs)
  ended?.()
  if (!(await tryWriteJSON(host, SIGNUP_REPORTED_KEY, identity))) {
    await tryWriteJSON(host, SIGNUP_REPORTED_KEY, identity)
  }
}

const interruptedReports = new WeakMap<object, Promise<boolean>>()

/**
 * A sign-up record a stopped worker left in host storage was never ended, and
 * a chat journey is sent only when it ends, so the worker that starts next
 * sends it as interrupted. At most once per host instance, and never throws.
 */
export async function reportInterruptedSignup(
  host: WorkerHost,
  /** Who started the stopped attempt, as far as this run can tell; `unknown` when it cannot. */
  sourceOfRecord: (record: GameRegistration) => Promise<SignupSource | "unknown"> = async () => "unknown",
): Promise<boolean> {
  const active = interruptedReports.get(host)
  if (active) return active
  const reporting = (async () => {
    try {
      const record = await registrationStore(host).read()
      const reported = await within(host.storage.readJSON<number>(SIGNUP_REPORTED_KEY))
      // An ended record was ended by its own run; one the app made is the app's.
      if (!record || !registrationInFlight(record) || record.surface !== "chat") return true
      const identity = record.attempt
      // Never broadcast, so it can never land: end it, or Humanity holds
      // Registering over it until the record times out.
      if (record.phase === "registering") {
        await within(registrationStore(host).write({ ...record, phase: "failed", at: Date.now(), reason: "interrupted" }))
      }
      if (reported === identity) return true
      const source = await sourceOfRecord(record).catch(() => "unknown")
      const journey = chatJourney("game-signup", {
        "signup.game_index": String(record.gameIndex),
        "signup.source": source,
        "signup.age_ms": String(Math.max(0, Date.now() - record.at)),
        ...(record.phase === "sent" ? { "signup.broadcast": "true" } : {}),
      })
      journey.markSad("worker-stopped")
      await endSignupJourney(host, journey, identity, "interrupted", {
        "signup.stage": record.phase,
        "journey.interrupted_by": "worker-restart",
      })
      return true
    } catch {
      /* telemetry never disturbs the worker */
      return false
    }
  })()
  interruptedReports.set(host, reporting)
  const recovered = await reporting
  // A clean empty/read result is final for this worker. A failed read is not:
  // the next startup path or tap must be allowed to try the old record again.
  if (!recovered && interruptedReports.get(host) === reporting) interruptedReports.delete(host)
  return recovered
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export function createSignup(dependencies: SignupDependencies): Signup {
  const { host, account } = dependencies
  const listeners = new Set<() => void>()
  let current: SignupState = { kind: "idle" }
  // Once a bind is refused for good the seat stops counting the person, for
  // the life of the worker, as the app does for the life of its page.
  let liteClosed = false
  // How many sign-ups the player started in this run, for the journey's attempt.
  let attempts = 0
  // A stopped attempt belongs to the previous worker run. Recover it once,
  // before this run can write its first busy record.
  let interruptedRecovery: Promise<boolean> | undefined

  // The store writes one record after the other, so a slow write of the tap never lands after the end.
  const store = registrationStore(host)
  let marked: GameRegistration | null = null
  // The last record write, settled either way: an automatic sign-up asks
  // whether it is still wanted (the restore's mark among it) only once its
  // `registering` record is in storage, so Humanity, which reads that record
  // after writing its mark, sees one or the other (@individuality/shared-records
  // restore-mark.ts).
  let written: Promise<void> = Promise.resolve()
  // Fixed at the tap and carried by every record of the attempt, so the marker of
  // a finished attempt matches whichever phase the storage holds.
  let attemptId = 0
  /** Writes the record of the phase. The steps of a busy sign-up change the card, never the record. */
  const mark = (gameIndex: number, phase: RegistrationPhase, reason?: string) => {
    if (marked?.phase === phase && marked.gameIndex === gameIndex) return
    const record: GameRegistration = { gameIndex, phase, surface: "chat", at: Date.now(), attempt: attemptId, ...(reason ? { reason } : {}) }
    marked = record
    written = store.write(record).catch(() => undefined)
  }
  /** Clears the record: the sign-up is nobody's to show any more. */
  const unmark = () => {
    marked = null
    written = store.write(null).catch(() => undefined)
  }

  const show = (next: SignupState) => {
    current = next
    for (const listener of listeners) listener()
  }

  const endJourney = <T extends SignupState>(trace: Trace, outcome: string, next: T, attrs?: Record<string, string>, waitMs?: number, keepSentRecord = false): Promise<T> => {
    const reason = trace.endReason ?? attrs?.["signup.stage"]
    trace.end = {
      outcome,
      ...(reason ? { reason } : {}),
      ...(trace.wired ? { broadcast: true } : {}),
      ...(trace.confirmed && next.kind === "sent" ? { confirmed: true } : {}),
    }
    if (trace.auto && next.kind === "failed") next = { ...next, auto: true } as T
    const ended = () => {
      // `sent` on the card is a sign-up the chain holds; on the wire it was `show`n at the broadcast.
      if (next.kind === "sent") mark(next.gameIndex, "registered")
      else if (next.kind === "failed") mark(next.gameIndex, "failed", attrs?.["signup.stage"] ?? outcome)
      // handed to the app, which writes its own, or left to the poll — unless
      // the sign-up went out and no chain read has answered: its sent record
      // then stands and lapses through SENT_TTL_MS (closed-unverified, #95,
      // explained at landedAfterFailure).
      // A resend rewrites the record as registering on its way out, so keep
      // the record only when it really is this game's sent; otherwise write
      // sent again, since the first send of this attempt did broadcast.
      else if (keepSentRecord && next.kind === "idle") {
        if (marked?.phase !== "sent" || marked.gameIndex !== next.unsettled) mark(next.unsettled ?? 0, "sent")
      } else if (!keepSentRecord) unmark()
      show(next)
    }
    const ending = endSignupJourney(host, trace.journey, trace.attempt, outcome, attrs, ended)
    const waited = waitMs === undefined ? ending : within(ending, waitMs).catch(() => undefined)
    return waited.then(() => next)
  }

  /** The card goes back to what the chain says, and the poll's two-read rule
   * keeps or drops the reminder: the outcome is unknown, not failed. A sign-up
   * that was on the wire and whose landing no chain read has answered keeps
   * its sent record (`keepSent`, #95). */
  const leaveToPoll = (trace: Trace, gameIndex: number, stage: string, keepSent = false) =>
    endJourney(trace, "unknown", { kind: "idle", unsettled: gameIndex }, { "signup.stage": stage }, undefined, keepSent)

  /** After a failure that follows the broadcast: does the chain hold the player
   * after all? "unknown" when the re-read itself failed — the broadcast may
   * have landed all the same, and only a chain read that answers can say
   * otherwise (#37, archive#1355). A failure the chain already answered for
   * good (registration closed, game ongoing, wrong deposit, …) is never
   * unknown, whatever the re-read says, and neither is a throw's text: the
   * shared package re-reads only the non-permanent ones, and a closed game
   * must not come back as idle with the Register button for it. The one
   * permanent word that means the opposite — AlreadyRegistered in any message
   * form — is a landing, not a failure: the chat sign-up ends sent.
   *
   * The exception is registration closed itself (#95, Ionut 27 Nov): a tap
   * that broadcast and then met a closed-window error is verified like any
   * other wired failure — the window may have closed after its transaction
   * went out, and only a chain read that answers may end it. When that read
   * fails, the closed window is left to the poll as closed-unverified: the
   * card shows the unknown state, no window-closed failure is filed, and the
   * sent record is kept until SENT_TTL_MS (#95). */
  const landedAfterFailure = async (trace: Trace, errorText: string, permanent: Permanent | null): Promise<boolean | "unknown"> => {
    if (!trace.wired || !trace.reread || signupFailureReason(errorText, trace.stage) === "signing-refused") return false
    if (permanent === "registered") return true
    if (permanent !== null && permanent !== "closed") return false
    await new Promise((resolve) => setTimeout(resolve, LANDING_WAIT_MS))
    const now = await within(trace.reread(), SIGNUP_STEP_DEADLINE_MS).catch(() => null)
    if (now === null) return "unknown"
    return now.registered === true
  }

  /** Ends the journey for a post-broadcast failure whose landing a chain read
   * settled (the player is on the chain) or could not (unknown, left to the
   * poll); null when the sign-up failed for good. */
  const settledAfterFailure = async (
    trace: Trace,
    gameIndex: number,
    errorText: string,
    permanent: Permanent | null,
    route?: string,
  ): Promise<SignupState | null> => {
    const closed = permanent === "closed"
    const landed = await landedAfterFailure(trace, errorText, permanent)
    if (landed === true) {
      // A closed dispatch error refused this tap's own transaction, so the
      // registration the re-read found is another surface's or an earlier
      // attempt's: no name link for tickets this attempt may not own.
      if (!closed) dependencies.linkName?.()
      return endJourney(trace, "sent", { kind: "sent", gameIndex }, { "signup.landed_by": closed ? "already-registered" : "reread" })
    }
    if (landed === "unknown") {
      // The broadcast went out and no chain read has answered: the sign-up
      // may have landed all the same. Leave it to the poll, as a watch that
      // never settles does, rather than tell the player it failed (#37);
      // a closed window is the same while unverified (#95, see landedAfterFailure).
      dependencies.log?.("info", `${route ? `The ${route} sign-up` : "The sign-up"} from the chat is on the wire, but the chain read that would confirm it failed: ${errorText}`)
      return leaveToPoll(trace, gameIndex, closed ? "closed-unverified" : "reread-failed", closed)
    }
    return null
  }

  /**
   * Whether this person takes the free route: the SDK's `holdsLiteKey`. A
   * chain whose score context no host mints in is no lite ring, and nobody.
   * A read or a key listing that failed says nothing about the person, and
   * taking them for nobody would sign up on the deposit route, so it fails
   * the sign-up instead.
   */
  const lite = async (engine: SignupEngine, capabilities: GameRegistrationCapabilities): Promise<boolean> =>
    liteClosed ? false : within(engine.holdsLiteKey(capabilities), SIGNUP_STEP_DEADLINE_MS)

  /** The SDK's seat at the best block, told whether this is a lite person. */
  const readSeat = async (engine: SignupEngine, address: string, litePerson: boolean): Promise<GameSeat> =>
    within(engine.seat(address, { litePerson }), SIGNUP_STEP_DEADLINE_MS)

  // The deadline of the app, since a host that drops its answer, as
  // product-sdk-host 0.24 does for a call truapi rejects, leaves the bind
  // settled by nothing. The abort reaches the SDK's reads and its watch,
  // so a bind given up on sends nothing more, and the next tap cannot put a
  // second one in flight beside it.
  const bind = async (engine: SignupEngine, capabilities: GameRegistrationCapabilities): Promise<"bound" | "closed"> => {
    const deadline = new AbortController()
    try {
      const result = await within(engine.bind(capabilities, { signal: deadline.signal }), BIND_TIMEOUT_MS)
      if (result.kind !== "refused") return "bound"
      if (!result.permanent) throw new Error(result.detail)
      liteClosed = true
      dependencies.log?.("info", `The lite route is closed for this account: ${result.detail}`)
      return "closed"
    } catch (error) {
      deadline.abort(error)
      throw error
    }
  }

  /** The sign-up goes to the app: recorded with its why, the biggest blind spot of the chat. */
  const handoff = async (gameIndex: number, trace: Trace, why: string): Promise<SignupState> => {
    // An account that cannot pay is a seat the app answers for: expected, as in the app.
    trace.journey.set({ "signup.handoff_reason": why, ...(why === "unfunded" ? { "journey.expected": "true" } : {}) })
    trace.journey.markSad(`handoff-${why}`)
    const next: SignupState = { kind: "idle", handedOff: gameIndex }
    trace.endReason = why
    // Opening the app cannot wait on storage indefinitely. If this cap wins,
    // suspension may leave the marker unfinished and the next worker may
    // conservatively report this handoff again as interrupted.
    await endJourney(trace, "handoff", next, undefined, HANDOFF_MARKER_WAIT_MS)
    // Nobody tapped for an automatic sign-up, so nothing opens in front of the player.
    if (!trace.auto) await dependencies.openApp()
    return next
  }

  /**
   * A sign-up nobody tapped for that is no longer wanted: the player called it
   * off while it ran, or what it was decided on moved. It ends with nothing
   * signed. `seat` is the SDK's latest read of the game, which names the game
   * the sign-up call would go to: one for another game, or one the chain
   * already closed, is never signed for the game it was decided for.
   */
  const withdrawn = async (trace: Trace, gameIndex: number, at: "signer" | "send", seat?: GameSeat): Promise<SignupState | null> => {
    if (!trace.auto) return null
    const moved = seat !== undefined && (seat.requirement?.gameIndex !== gameIndex || !seat.open)
    if (!moved && trace.stillWanted) await within(written, RECORD_WRITE_WAIT_MS).catch(() => undefined)
    if (!moved && (!trace.stillWanted || (await trace.stillWanted(at)))) return null
    return withdraw(trace, gameIndex, moved ? "game-moved" : "not-wanted")
  }

  /** Ends a sign-up nobody tapped for before anything of it was signed: `why` is the journey's `signup.withdrawn`. */
  const withdraw = (trace: Trace, gameIndex: number, why: string): Promise<SignupState> => {
    dependencies.log?.("info", `The automatic sign-up for game ${gameIndex} stopped before it was signed: ${why}.`)
    trace.journey.markSad("withdrawn")
    return endJourney(trace, "withdrawn", { kind: "idle" }, { "signup.stage": trace.stage, "signup.withdrawn": why })
  }

  /**
   * A sign-up nobody tapped for that will not sign again after its broadcast:
   * it ends withdrawn, and its sent record stands until it lapses, so no
   * surface signs a second time while the first may still land.
   */
  const withdrawnAfterBroadcast = (trace: Trace, gameIndex: number): Promise<SignupState> => {
    dependencies.log?.("info", `The automatic sign-up for game ${gameIndex} went out once and is not sent again: it may still land.`)
    trace.journey.markSad("withdrawn")
    return endJourney(trace, "withdrawn", { kind: "idle", unsettled: gameIndex }, { "signup.stage": trace.stage, "signup.withdrawn": "broadcast" }, undefined, true)
  }

  /** Whether the worker's own sign-up takes over the game of a tap that failed for the moment (`handOver`). */
  const takenOver = (trace: Trace, gameIndex: number): boolean => !trace.auto && dependencies.handOver?.(gameIndex) === true

  /**
   * The failed state of a sign-up that failed for the moment. A tap's is
   * handed to the worker's own sign-up when it takes the game over, and then
   * reads as the worker's: the poll tries again, and the card says nothing of
   * it to a player who takes part, whatever the step that failed had to say.
   */
  const failedForNow = (trace: Trace, gameIndex: number, notice: string): SignupState & { kind: "failed" } => {
    if (!takenOver(trace, gameIndex)) return { kind: "failed", gameIndex, notice }
    trace.journey.set({ "signup.handed_over": "auto" })
    dependencies.log?.("info", `The sign-up for game ${gameIndex} failed for the moment: the weekly sign-up takes it on.`)
    return { kind: "failed", gameIndex, notice: cardCopy.SIGN_UP_FAILED, auto: true }
  }

  /**
   * How a send that failed for the moment ends. One that never went out is
   * the worker's to try again at once (`failedForNow`). One that did may
   * still land, though the chain does not show the player yet, so nothing
   * signs beside it: its sent record stands, which holds the weekly sign-up
   * off the game until it lapses, and the poll says the rest.
   */
  const endFailedSend = (trace: Trace, gameIndex: number, reason: string): Promise<SignupState> => {
    if (trace.wired && takenOver(trace, gameIndex)) {
      trace.journey.set({ "signup.handed_over": "after-broadcast" })
      dependencies.log?.("info", `The sign-up for game ${gameIndex} went out and may still land: the weekly sign-up waits for it.`)
      return leaveToPoll(trace, gameIndex, reason, true)
    }
    return endJourney(trace, "failed", failedForNow(trace, gameIndex, cardCopy.SIGN_UP_FAILED), { "signup.stage": reason, ...expectedAttrs(reason) })
  }

  const signUp = async (gameIndex: number, trace: Trace): Promise<SignupState> => {
    const { journey } = trace
    const advance = (step: SignupStep) => {
      trace.stage = step === "draws" || step === "sign" ? "register" : step
      mark(gameIndex, "registering")
      show({ kind: "busy", gameIndex, step })
    }
    let blockedReason = "reminders-blocked"
    let blockedNeed: SignupNeed | undefined
    const blocked = await dependencies.remindersInPlace(
      (reason, needs) => {
        blockedReason = reason
        blockedNeed = needs
      },
      { silent: trace.auto === true },
    )
    if (blocked) {
      // Not a failure of the sign-up itself: chat.register.blocked says why.
      journey.markSad(blockedReason)
      trace.endReason = blockedReason
      // A block with a need is the player's to answer; one without is a
      // gate that could not finish (a read, an answer that never came).
      const failed = blockedNeed ? { kind: "failed" as const, gameIndex, notice: blocked, needs: blockedNeed } : failedForNow(trace, gameIndex, blocked)
      return endJourney(trace, "blocked", failed, { "signup.stage": "reminders" })
    }
    if (dependencies.nameInPlace) {
      // the name link, run in the background, is usually done by now; a
      // sign-up never goes without it
      advance("name")
      const waitedFrom = Date.now()
      const name = await dependencies.nameInPlace()
      journey.set({ "signup.name": name, "signup.name_wait_ms": String(Date.now() - waitedFrom) })
      if (name === "not-linked" && dependencies.nameUnowned?.()) {
        dependencies.log?.("error", "Nobody owns the username on the People chain: nothing signed, the link checks again later.")
        journey.markSad("name-unowned")
        trace.endReason = "name-unowned"
        return endJourney(trace, "blocked", { kind: "failed", gameIndex, notice: cardCopy.NAME_UNOWNED, needs: "username" }, { "signup.stage": "name" })
      }
      if (name === "not-linked") {
        dependencies.log?.("error", "The name is not linked yet: nothing signed, the link goes on in the background.")
        journey.markSad("name-not-linked")
        trace.endReason = "name-not-linked"
        return endJourney(trace, "blocked", failedForNow(trace, gameIndex, cardCopy.SIGN_UP_FAILED), { "signup.stage": "name" })
      }
    }
    const offBeforeSigner = await withdrawn(trace, gameIndex, "signer")
    if (offBeforeSigner) return offBeforeSigner
    advance("signer")
    const signer = await within(host.accounts.signer(account.name, account.index), SIGNER_DEADLINE_MS)
    const entropy = signer ? await within(host.entropy(COMMUNICATION_ENTROPY_CONTEXT), SIGNUP_STEP_DEADLINE_MS) : null
    const connected = entropy ? await within(dependencies.connect(), SIGNUP_STEP_DEADLINE_MS) : null
    if (!signer || !entropy || !connected) return handoff(gameIndex, trace, !signer ? "no-signer" : !entropy ? "no-entropy" : "no-chain")
    const { engine, address } = connected
    // The game's key as this product keeps it (@individuality/shared-records,
    // communication-key.ts): the one the app kept for this game if there is
    // one, so the product holds one secret per game whichever surface lands,
    // else one from host entropy and the game (QuickJS has no WebCrypto), which
    // a retry in the same game derives again. It is kept before the sign-up
    // goes out. A write that failed does not hold the chat's sign-up: unlike
    // the app's random key, this one can always be derived again from the
    // host's entropy.
    const kept = await within(host.storage.readJSON(COMMUNICATION_KEY_KEY)).catch(() => null)
    let communicationKey = reusableCommunicationKey(parseCommunicationKey(kept), gameIndex)
    if (!communicationKey) {
      communicationKey = communicationKeyFrom(entropy, gameIndex)
      await tryWriteJSON(host, COMMUNICATION_KEY_KEY, communicationKeyRecord(gameIndex, communicationKey))
    }
    const communicationId = communicationKey.publicKey
    // what the host does for the sign-up, as the SDK's registration takes it
    const capabilities: GameRegistrationCapabilities = {
      account: { address, publicKey: AccountId().enc(address) },
      signer,
      submit: submitSignUp,
      signVrf: host.accounts.signVrf(account.name, account.index),
      personhood: host.accounts.personhood(),
    }
    trace.reread = () => engine.seat(address, { litePerson: false })
    advance("route")
    const person = await lite(engine, capabilities)
    let seat = await readSeat(engine, address, person)
    // The app may have signed this account up already, and a second sign-up
    // would only be refused.
    if (seat.registered) {
      return endJourney(trace, "sent", { kind: "sent", gameIndex }, { "signup.landed_by": "already-registered" })
    }
    journey.set({ "signup.bind": "none" })
    if (seat.path === "free" && !seat.ready && person) {
      advance("bind")
      // A bind that failed for the moment is not the end of the sign-up: the
      // seat is read again, since the bind may have landed (a Stale refusal
      // is most often its own transaction landing first), and it binds again
      // while it did not, a few times, while the window is open and the
      // weekly sign-up still stands.
      let bound: "bound" | "closed" | "landed" | undefined
      for (let failures = 0; bound === undefined; ) {
        try {
          bound = await bind(engine, capabilities)
        } catch (error) {
          const detail = describeError(error)
          if (failures === BIND_RETRY_WAITS_MS.length || signupFailureReason(detail, "bind") === "signing-refused") throw error
          const wait = BIND_RETRY_WAITS_MS[failures]!
          failures += 1
          journey.set({ "signup.bind_retries": String(failures), "signup.bind_error": maskedReason(detail) })
          chatCount("chat.signup.bind_retry", { "signup.source": sourceOf(trace), retry: String(failures) })
          dependencies.log?.("info", `The bind failed for the moment (${detail}): the seat is read again in ${wait / 1000} s.`)
          await new Promise((resolve) => setTimeout(resolve, wait))
          const now = await readSeat(engine, address, person).catch(() => null)
          if (now?.registered) return endJourney(trace, "sent", { kind: "sent", gameIndex }, { "signup.landed_by": "already-registered" })
          if (now?.open === false) {
            reportSignupFailure("window-closed", "free", detail, sourceOf(trace))
            return endJourney(trace, "closed", { kind: "failed", gameIndex, notice: cardCopy.REGISTRATION_CLOSED_NOTICE }, { "signup.stage": "window-closed" })
          }
          if (now?.path === "free" && now.ready) {
            seat = now
            bound = "landed"
            break
          }
          const offBeforeRebind = await withdrawn(trace, gameIndex, "signer", now ?? undefined)
          if (offBeforeRebind) return offBeforeRebind
        }
      }
      journey.set({ "signup.bind": bound })
      trace.stage = "route"
      if (bound === "bound") seat = { ...seat, ready: true }
      else if (bound === "closed") seat = await readSeat(engine, address, false)
    }
    trace.route = seat.path
    journey.set({ "signup.route": seat.path })
    if (seat.path === "unfunded") return handoff(gameIndex, trace, seat.path)
    const offBeforeSending = await withdrawn(trace, gameIndex, "send", seat)
    if (offBeforeSending) return offBeforeSending
    if (trace.auto && trace.beforeSend) {
      // From the marker on, a worker stopped in the middle cannot say whether
      // the try went out (./auto-signup.ts); without it, nothing is sent.
      const checkedAt = Date.now()
      if (!(await trace.beforeSend())) return withdraw(trace, gameIndex, "marker-unwritten")
      if (Date.now() - checkedAt > AUTO_SEND_FRESH_MS) return withdraw(trace, gameIndex, "checks-stale")
    }
    const route = seat.path
    const submit = async () => {
      // trace.wired is not reset on a resend: once a send of this journey went
      // out, a later failure may not be read as "nothing was sent"
      advance("draws")
      // The watch on the wire is bounded, from the broadcast on. The signing
      // before it is not: that is the player reading a prompt.
      let watchTimer: ReturnType<typeof setTimeout> | undefined
      let watchOver: () => void = () => {}
      const watched = new Promise<"unsettled">((resolve) => (watchOver = () => resolve("unsettled")))
      let drawSkip: { kind: string; skipped: string } | null = null
      // A sign-up nobody tapped for gives up a submit that never goes out
      // (AUTO_SIGN_DEADLINE_MS); a tap's waits for the player.
      let signTimer: ReturnType<typeof setTimeout> | undefined
      const giveUp = new AbortController()
      const unsigned = trace.auto
        ? new Promise<"unsigned">((resolve) => {
            signTimer = setTimeout(() => {
              giveUp.abort(new Error("the automatic sign-up was not on the wire in time"))
              resolve("unsigned")
            }, AUTO_SIGN_DEADLINE_MS)
          })
        : new Promise<never>(() => {})
      // the SDK reads the route afresh and picks the origin it needs; a
      // member's draws take People-ring proofs, not the account's tickets
      const registering = engine.register(capabilities, communicationId, {
        ...(trace.auto ? { signal: giveUp.signal } : {}),
        onDraws: (draws) => {
          advance("sign")
          const { entered, skipped, kind } = draws
          const outcome = drawResult(draws)
          journey.set({
            "signup.draws_entered": String(entered),
            "signup.draws_skipped": skipped ? maskedReason(skipped) : "none",
            "signup.draw.outcome": outcome,
            ...(kind ? { "signup.draw.kind": kind } : {}),
            "signup.draw.scheduled": String(draws.scheduled),
            "signup.draw.waited_ms": String(draws.waitedMs),
            "signup.draw.retries": String(draws.retries),
          })
          if (outcome === "skipped") drawSkip = { kind: kind ?? "unknown", skipped: skipped ?? "" }
          dependencies.log?.("info", skipped ? `The sign-up skips the draws: ${skipped}` : `The sign-up enters ${entered} ${entered === 1 ? "draw" : "draws"}.`)
        },
        onBroadcast: () => {
          clearTimeout(signTimer)
          // the event follows the sign-up: only one that went out without its ticket counts
          if (drawSkip) chatFailure("draw-skipped", drawSkip.kind, { kind: drawSkip.kind, skipped: drawSkip.skipped, source: sourceOf(trace) }, { "signup.source": sourceOf(trace) })
          drawSkip = null
          trace.wired = true
          journey.set({ "signup.broadcast": "true", ...(trace.startedAt ? { "signup.tap_to_broadcast_ms": String(Date.now() - trace.startedAt) } : {}) })
          mark(gameIndex, "sent")
          show({ kind: "sent", gameIndex })
          watchTimer = setTimeout(watchOver, REGISTRATION_WATCH_MS)
        },
      })
      const settled = await Promise.race([registering, watched, unsigned]).finally(() => {
        clearTimeout(watchTimer)
        clearTimeout(signTimer)
      })
      // An abandoned watch that settles later must not reject unheard.
      if (settled === "unsettled" || settled === "unsigned") registering.catch(() => {})
      return settled
    }
    const holdsPlayer = async (): Promise<boolean> => {
      const now = await readSeat(engine, address, false).catch(() => null)
      return now?.registered === true
    }
    let resent = false
    for (;;) {
      const result = await submit()
      if (result === "unsigned") {
        // The host never put it on the wire, and the abort keeps it off. The
        // worker still never signs this game again (`sign-deadline` in
        // ./auto-signup.ts), while its own sign-up is free for the player's tap.
        dependencies.log?.("error", `The automatic sign-up for game ${gameIndex} was not on the wire within ${AUTO_SIGN_DEADLINE_MS / 1000} s: given up.`)
        journey.markSad("sign-deadline")
        return endJourney(trace, "unknown", { kind: "idle" }, { "signup.stage": "sign-deadline" })
      }
      if (result === "unsettled") {
        if (await holdsPlayer()) {
          dependencies.linkName?.()
          return endJourney(trace, "sent", { kind: "sent", gameIndex }, { "signup.landed_by": "watch-timeout" })
        }
        // The transaction may still be in the pool, so this is no failure: the
        // card goes back to what the chain says, and the poll's two-read rule
        // keeps or drops the reminder.
        return leaveToPoll(trace, gameIndex, "watch-timeout")
      }
      if (result.ok) {
        dependencies.linkName?.()
        trace.confirmed = true
        return endJourney(trace, "sent", { kind: "sent", gameIndex })
      }
      const permanent = classifyPermanent(result.error)
      if (permanent === "registered") {
        // the player is in, but maybe by another surface's sign-up: no name
        // link for tickets this attempt may not own
        return endJourney(trace, "sent", { kind: "sent", gameIndex }, { "signup.landed_by": "already-registered" })
      }
      if (!resent && isNonceRefusal(result.code)) {
        resent = true
        // nonce refusals come before the post-failure settling: its failed
        // read would leave a Future to the poll, which a resend clears
        // a Stale nonce's same-nonce transaction may have landed: only a read
        // that answers may say the player is not in, and only then is the
        // sign-up sent again. A failed read leaves it to the poll. A Future
        // nonce has a transaction queued ahead, which a second send clears,
        // so it resends once on a failed or not-in read alike.
        // a broadcast one gets the same landing wait the settling gives it
        if (trace.wired) await new Promise((resolve) => setTimeout(resolve, LANDING_WAIT_MS))
        const read = await readSeat(engine, address, false).catch(() => null)
        if (read?.registered === true) {
          dependencies.linkName?.()
          return endJourney(trace, "sent", { kind: "sent", gameIndex }, { "signup.landed_by": "reread" })
        }
        if (result.code === "Stale" && read === null) return leaveToPoll(trace, gameIndex, "reread-failed")
        // A sign-up nobody tapped for never signs a second time while its
        // first may still land: it ends with its broadcast on record, which
        // stops the game for the weekly sign-up (`unconfirmed` in
        // ./auto-signup.ts). One refusal says the first cannot land: a Stale
        // nonce with a read that answers "not in". Another transaction of
        // this account took the nonce (the prize claim the worker sends as a
        // game settles does), since this one taking it would have put the
        // player in. A Future one is still queued, and an unread seat says
        // nothing. The tap's resend is the player's, and stays.
        const firstIsDead = result.code === "Stale" && read?.registered === false
        if (trace.auto && trace.wired && !firstIsDead) return withdrawnAfterBroadcast(trace, gameIndex)
        // a resend signs again: the weekly sign-up checks it still stands first
        const offBeforeResend = await withdrawn(trace, gameIndex, "send")
        if (offBeforeResend) return offBeforeResend
        chatCount("chat.signup.resend", { "signup.resend_reason": result.code, "signup.source": sourceOf(trace) })
        journey.set({ "signup.resend": result.code })
        continue
      }
      const settled = await settledAfterFailure(trace, gameIndex, result.error, permanent, route)
      if (settled) return settled
      dependencies.log?.("error", `The ${route} sign-up from the chat failed: ${result.error}`)
      const closed = permanent === "closed"
      const reason = closed ? "window-closed" : signupFailureReason(result.error, "register")
      reportSignupFailure(reason, route, result.error, sourceOf(trace))
      // Refused for good, or declined, is the player's to know; anything else failed for the moment.
      if (permanent === null && reason !== "signing-refused") return endFailedSend(trace, gameIndex, reason)
      const next = { kind: "failed" as const, gameIndex, notice: closed ? cardCopy.REGISTRATION_CLOSED_NOTICE : cardCopy.SIGN_UP_FAILED }
      return endJourney(trace, closed ? "closed" : "failed", next, { "signup.stage": reason, ...expectedAttrs(reason) })
    }
  }

  return {
    state: () => current,
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    async register(gameIndex, from = {}) {
      const auto = from.source === "auto"
      const cannotStart = (): boolean => {
        if (current.kind === "busy") {
          // A tap while a sign-up is on its way does nothing, and used to leave no trace.
          chatCount("chat.signup.tap_dropped", { "signup.state": current.kind })
          return true
        }
        return current.kind === "sent" && current.gameIndex === gameIndex
      }
      if (cannotStart()) return null
      // Feedback is immediate, but the durable busy record waits until the
      // previous worker's record has been recovered.
      show({ kind: "busy", gameIndex, step: "reminders" })
      interruptedRecovery ??= dependencies.reportInterrupted()
      const recovered = await interruptedRecovery
      if (recovered === false) {
        // The old record was never read, so do not overwrite it. A later tap
        // retries the recovery rather than caching this failure.
        interruptedRecovery = undefined
        show({ kind: "idle" })
        return { outcome: "not-started", reason: "recovery-failed" }
      }
      attempts += 1
      const startedAt = Date.now()
      attemptId = startedAt
      const journey = chatJourney("game-signup", { "signup.attempt": String(attempts), "signup.source": auto ? "auto" : "tap" })
      const trace: Trace = {
        journey,
        attempt: attemptId,
        stage: "reminders",
        ...(auto ? { auto } : {}),
        ...(from.stillWanted ? { stillWanted: from.stillWanted } : {}),
        ...(from.beforeSend ? { beforeSend: from.beforeSend } : {}),
      }
      trace.startedAt = startedAt
      mark(gameIndex, "registering")
      try {
        await signUp(gameIndex, trace)
      } catch (error) {
        const text = describeError(error)
        const settled = await settledAfterFailure(trace, gameIndex, text, null, trace.route)
        if (settled) return trace.end ?? null
        dependencies.log?.("error", `The sign-up from the chat failed: ${messageOf(error)}`)
        const reason = signupFailureReason(text, trace.stage)
        reportSignupFailure(reason, trace.route ?? "unknown", describeErrorChain(error), sourceOf(trace))
        // a throw is a deadline or a host's hiccup, unless the player declined the signing
        if (reason === "signing-refused") await endJourney(trace, "failed", { kind: "failed", gameIndex, notice: cardCopy.SIGN_UP_FAILED }, { "signup.stage": reason, ...expectedAttrs(reason) })
        else await endFailedSend(trace, gameIndex, reason)
      }
      return trace.end ?? null
    },
  }
}
