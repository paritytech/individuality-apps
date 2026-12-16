// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * TAKE PART EVERY WEEK: the player's choice to be signed up for every game
 * without a tap, and the rules the poll follows to act on it.
 *
 * The choice turns on by itself once the worker sees that the player signed
 * up for a game of their own accord: a sign-up of any surface that the chain
 * holds for the game it runs, while the choice was never made. Sign-ups for
 * games gone by do not count, so a player from before this existed starts
 * like a new one and signs up by hand once more. A choice the
 * player made on the card stands: once they turn it off, nothing but their
 * own tap on the card turns it back on, a later sign-up by hand included.
 *
 * Everything here is pure. `autoSignupDecision` says what the poll does about
 * the game the chain holds, given the read, the records of every surface,
 * the choice and the tries so far. It reads nothing itself, so the poll that
 * has nothing to do spends no call on it: the records it goes by are the ones
 * the poll reads anyway for the reminders (`signUpView` in ./index.ts), and
 * the choice is read from host storage once per run of the worker.
 *
 * It only acts on a read that says the player is out (never one that could
 * not say), only while the window is open on the chain clock, and never while
 * a sign-up of any surface is on its way or has landed. A held reminder that
 * answers after its deadline never restarts an automatic try as a tap's
 * (`lateHoldRestarts` in ./index.ts): the next poll's decision takes it.
 *
 * The host runs the worker only while the Polkadot app is in the foreground,
 * so anything here can be acted on minutes or hours late. That is why a try
 * is counted, and marked open, in storage before it starts, and marked
 * `sending` right before its first submit; why a try that broadcast and was
 * never confirmed, or was left open after its `sending` mark by a worker that
 * stopped, ends the automatic sign-ups for that game (`unconfirmed`): the
 * transaction is mortal, but over a block count (papi's default era, 32
 * blocks and up to 4096) that a suspended device cannot time, and a second
 * signature must never go out while the first may still land. A try left open
 * before its mark signed nothing, and is given back (`cutShort`).
 */
import type { GameRegistration } from "@individuality/shared-records"
import type { ChainRead } from "./chain"
import type { SignupEnd } from "./signup"

/** Where the worker keeps the choice and the tries for the game at hand. */
export const AUTO_SIGNUP_KEY = "jollity.wg.autoSignup"

/** At most this many automatic sign-ups for one game. */
export const AUTO_SIGNUP_TRIES = 3
/** The wait after the first failed try, doubled after each one after it. */
export const AUTO_SIGNUP_BACKOFF_MS = 5 * 60_000
/**
 * No automatic sign-up starts this close to the end of the window: the draws,
 * the signing and the block it lands in take longer, and the chain would turn
 * it down as closed.
 */
export const AUTO_SIGNUP_CLOSE_MARGIN_MS = 60_000

/** Why the worker gave up on one game for good: each would fail the same way again, or would put a prompt in front of the player. */
export type AutoSignupStop =
  /** the reminders of the game are not in place, and putting them in place would ask the player */
  | "reminders"
  /** the player turned the signing down, or the host refused it */
  | "declined"
  /** the account cannot pay for the sign-up, which only the app can explain */
  | "unfunded"
  /** the host hands over no signer */
  | "no-signer"
  /** nobody owns the username on the People chain */
  | "name-unowned"
  /** the chain seats no such account: not an active player and not a lite person, where no deposit buys a seat */
  | "ineligible"
  /** the host is too old to remind */
  | "update"
  /** the chain says the window is closed */
  | "closed"
  /** every try was spent */
  | "tries-spent"
  /**
   * a try put its transaction on the wire and no chain read confirmed it
   * landed: it may still land, so no further signature goes for this game.
   * The chain shows the player registered if it does.
   */
  | "unconfirmed"

/** The automatic sign-up of one game: how many tries, when the next may start, and how it ended. */
export interface AutoSignupGame {
  index: number
  tries: number
  /** Device-clock milliseconds before which no further try starts. */
  retryAt: number
  /** Set once the worker gave up on this game. */
  stopped?: AutoSignupStop
  /** The chain confirmed the transaction of a try of this worker, so the card says the sign-up was automatic. */
  signedUp?: boolean
  /**
   * Set when the try is counted and cleared when it ends. One that stays set
   * was cut short by a stopped worker (`cutShort`).
   */
  open?: true
  /**
   * Written, and waited for, right before the try first submits its
   * transaction, and cleared with `open`. A try cut short with it set may
   * have gone out; one cut short without it signed nothing.
   */
  sending?: true
  /** Tries cut short before their send that were given back, of at most `AUTO_SIGNUP_TRIES`. */
  givenBack?: number
}

/** The choice as host storage keeps it. */
export interface AutoSignupRecord {
  on: boolean
  /** `signed-up`: turned on by a sign-up of the player's own; `player`: set on the card. */
  by: "signed-up" | "player"
  at: number
  game?: AutoSignupGame
  /**
   * The worker saw the host hold a reminder of this player's: they granted
   * what the host asks for, so its reminder call prompts nothing, which is
   * what lets the silent gate make it (`remindersInPlace` in ./index.ts). Set
   * when the poll finds the host holding one, when it drops a held one after
   * a game (before the record reads `dropped`, which no longer shows the
   * hold), and from a booking made while the host held one. Dropped when an
   * automatic try meets a refusal.
   */
  hostHeld?: true
}

/** The record if it is well formed, else null, so a value an older or newer build left never acts. */
export function parseAutoSignup(stored: unknown): AutoSignupRecord | null {
  if (typeof stored !== "object" || stored === null) return null
  const { on, by, at, game, hostHeld } = stored as Record<string, unknown>
  if (typeof on !== "boolean" || (by !== "signed-up" && by !== "player") || typeof at !== "number") return null
  const record: AutoSignupRecord = { on, by, at, ...(hostHeld === true ? { hostHeld: true } : {}) }
  if (typeof game === "object" && game !== null) {
    const { index, tries, retryAt, stopped, signedUp, open, sending, givenBack } = game as Record<string, unknown>
    if (typeof index === "number" && Number.isInteger(index) && typeof tries === "number" && typeof retryAt === "number") {
      record.game = {
        index,
        tries,
        retryAt,
        ...(typeof stopped === "string" ? { stopped: stopped as AutoSignupStop } : {}),
        ...(signedUp === true ? { signedUp: true } : {}),
        ...(open === true ? { open: true } : {}),
        ...(sending === true ? { sending: true } : {}),
        ...(typeof givenBack === "number" ? { givenBack } : {}),
      }
    }
  }
  return record
}

/**
 * Whether the poll sees a sign-up of the player's own: the chain holds them
 * registered for the game it runs. Only asked while the choice was never made,
 * when the automatic sign-up has never run, so the sign-up it finds was the
 * player's own.
 *
 * Sign-ups for games gone by do not count, neither the games the worker
 * remembers nor the chain's history: a player who signed up before this
 * existed starts like a new one, and the choice turns on with their next
 * sign-up. An unread registration (`null`) is no sign-up.
 */
export function ownSignUpSeen(read: ChainRead | null): boolean {
  return read?.running?.registered === true
}

/** Why the poll leaves the game alone this time. */
export type AutoSignupWait =
  /** the choice is off, or was never made */
  | "off"
  /** the choice could not be read from host storage */
  | "unread"
  /** the chain could not be read */
  | "no-read"
  /** the chain runs no game, whether one is scheduled or not */
  | "no-game"
  /** the game is past its sign-up: shuffle, play, results, settling, called off */
  | "not-open"
  /** the window closes before a sign-up could land */
  | "closing"
  /** a draw of the game does not take entries yet, and a sign-up now would go without its ticket */
  | "draw-not-open"
  /** the chain holds the player */
  | "registered"
  /** the read could not say whether the chain holds the player */
  | "unknown"
  /** a sign-up of this worker is on its way */
  | "busy"
  /** the record of the chat or the app could not be read */
  | "record-unread"
  /** a sign-up of the chat, the app or Humanity is on its way or has landed */
  | "in-flight"
  /** the player's own sign-up for this game failed, in this run of the chat or just now in the app or Humanity */
  | "player-tried"
  /** the worker gave up on this game */
  | "stopped"
  /** a stopped worker left a try open that no run has resolved yet (`cutShort`) */
  | "cut-short"
  /** the last try failed and its wait is not over */
  | "backoff"

export type AutoSignupDecision = { act: "sign-up"; gameIndex: number; tries: number } | { act: "wait"; why: AutoSignupWait }

export interface AutoSignupInput {
  /** The stored choice, null while it was never made, undefined while it could not be read. */
  choice: AutoSignupRecord | null | undefined
  read: ChainRead | null
  /** Device-clock milliseconds. */
  nowMs: number
  /** The live record of this product (the chat's or the app's), null for none, undefined when it could not be read. */
  record: GameRegistration | null | undefined
  /** The live record of Humanity, null for none or when it could not be read. */
  humanity: GameRegistration | null
  /** What this worker's own sign-up is doing. */
  signup: { kind: "idle" } | { kind: "busy" | "sent" | "failed"; gameIndex: number; auto?: boolean }
}

/** What the poll does about the game the chain holds. Only `sign-up` costs anything. */
export function autoSignupDecision(input: AutoSignupInput): AutoSignupDecision {
  const wait = (why: AutoSignupWait): AutoSignupDecision => ({ act: "wait", why })
  const { choice, read, signup } = input
  if (choice === undefined) return wait("unread")
  if (choice === null || !choice.on) return wait("off")
  if (read === null) return wait("no-read")
  const running = read.running
  if (running === null) return wait("no-game")
  if (running.phase !== "registration") return wait("not-open")
  const chainNowMs = input.nowMs + read.clockOffsetMs
  if (chainNowMs >= running.registrationEnds * 1000 - AUTO_SIGNUP_CLOSE_MARGIN_MS) return wait("closing")
  if (running.registered === true) return wait("registered")
  // An unread registration is not evidence the player is out.
  if (running.registered !== false) return wait("unknown")
  // As the card holds I'll be there at Opening soon: the ticket of every draw goes in only with the sign-up.
  if (running.drawOpen === false) return wait("draw-not-open")
  if (signup.kind === "busy") return wait("busy")
  if (signup.kind === "sent" && signup.gameIndex === running.index) return wait("busy")
  if (signup.kind === "failed" && signup.gameIndex === running.index && !signup.auto) return wait("player-tried")
  if (input.record === undefined) return wait("record-unread")
  const holds = (record: GameRegistration | null | undefined) => record != null && record.gameIndex === running.index && record.phase !== "failed"
  if (holds(input.record) || holds(input.humanity)) return wait("in-flight")
  // The app's or Humanity's own sign-up for this game just failed: the player
  // was there, and may have turned the signing down. (The chat's own record
  // reads "chat" for a tap and for the worker alike, so its state says.)
  const theirs = (record: GameRegistration | null | undefined) => record != null && record.gameIndex === running.index && record.phase === "failed" && record.surface !== "chat"
  if (theirs(input.record) || theirs(input.humanity)) return wait("player-tried")
  const game = choice.game?.index === running.index ? choice.game : undefined
  if (game?.stopped) return wait("stopped")
  if (game?.open) return wait("cut-short")
  if (game && game.tries >= AUTO_SIGNUP_TRIES) return wait("stopped")
  if (game && input.nowMs < game.retryAt) return wait("backoff")
  return { act: "sign-up", gameIndex: running.index, tries: game?.tries ?? 0 }
}

/**
 * The try about to start, counted, marked open and its wait set before it
 * runs, so a worker stopped in the middle of a sign-up still spends the try:
 * no restart can start more than `AUTO_SIGNUP_TRIES` for one game, and one
 * left open starts none (`AutoSignupGame.open`).
 */
export function claimTry(choice: AutoSignupRecord, gameIndex: number, nowMs: number): AutoSignupGame {
  const same = choice.game?.index === gameIndex ? choice.game : undefined
  const tries = (same?.tries ?? 0) + 1
  return { index: gameIndex, tries, retryAt: nowMs + AUTO_SIGNUP_BACKOFF_MS * 2 ** (tries - 1), open: true, ...(same?.givenBack ? { givenBack: same.givenBack } : {}) }
}

/**
 * What a try a stopped worker left open leaves, found by a run of the worker
 * that is not running it. One that stored its send's marker may have gone
 * out: the game stops as `unconfirmed`. One without it signed nothing, so
 * its try is given back and the usual rules run again after its wait, up to
 * `AUTO_SIGNUP_TRIES` times a game, so a worker that is always stopped at
 * the same step cannot retry for ever; past that it counts.
 */
export function cutShort(game: AutoSignupGame): AutoSignupGame {
  const ended = closed(game)
  if (game.sending) return { ...ended, stopped: "unconfirmed" }
  const givenBack = game.givenBack ?? 0
  if (givenBack < AUTO_SIGNUP_TRIES) return { ...ended, tries: Math.max(0, game.tries - 1), givenBack: givenBack + 1 }
  return ended.tries >= AUTO_SIGNUP_TRIES ? { ...ended, stopped: "tries-spent" } : ended
}

/**
 * What the try leaves for the game, given the game as it stood before the
 * claim (`before`) and the claim itself:
 *
 * - a try that never started (a sign-up of this worker was on its way, or the
 *   record of a stopped worker could not be read) spends nothing but its wait;
 * - a try whose transaction went out and did not end with the chain holding the
 *   player stops the game as `unconfirmed`: it may still land, and the owner's
 *   rule is never a second signature while a first may still land. So does one
 *   whose submit was given up on before its broadcast (`sign-deadline`);
 * - one whose own transaction the chain confirmed marks the game signed up,
 *   so the card can say so; a sign-up a re-read found (after a refusal, a lost
 *   watch, or one the chain held already) may be another surface's, and marks
 *   nothing;
 * - a stop when the same try would fail again or would have to ask the player,
 *   else the wait `claimTry` set.
 */
export function afterTry(before: AutoSignupGame | undefined, claimed: AutoSignupGame, end: SignupEnd | null): AutoSignupGame {
  const ended = closed(claimed)
  if (end === null || end.outcome === "not-started") return { ...closed(before ?? { index: claimed.index, tries: 0, retryAt: 0 }), retryAt: claimed.retryAt }
  if (end.outcome === "sent") return end.confirmed ? { ...ended, signedUp: true } : ended
  // a submit given up on before its broadcast is kept off the wire, but the
  // worker still takes no chance on it
  if (end.broadcast || end.reason === "sign-deadline") return { ...ended, stopped: "unconfirmed" }
  // the player turned it off in the middle, which the choice already says
  if (end.outcome === "withdrawn") return ended
  const stop = stopFor(end)
  if (stop) return { ...ended, stopped: stop }
  return ended.tries >= AUTO_SIGNUP_TRIES ? { ...ended, stopped: "tries-spent" } : ended
}

/** The game with its try ended. */
function closed(game: AutoSignupGame): AutoSignupGame {
  const ended = { ...game }
  delete ended.open
  delete ended.sending
  return ended
}

/** The blocks of the reminder gate that are a refusal: the player said no, or the gate would have to ask them. */
const REFUSED = /^(refused-|would-ask$|reminders-denied$)/

function stopFor(end: SignupEnd): AutoSignupStop | null {
  const reason = end.reason ?? ""
  if (end.outcome === "closed" || reason === "window-closed") return "closed"
  if (end.outcome === "handoff") return reason === "unfunded" ? "unfunded" : reason === "no-signer" ? "no-signer" : null
  if (reason === "signing-refused") return "declined"
  if (reason === "not-eligible") return "ineligible"
  if (end.outcome === "blocked") {
    if (reason === "name-unowned") return "name-unowned"
    if (reason === "reminders-unsupported") return "update"
    if (REFUSED.test(reason)) return "reminders"
    // everything else passes: a deadline, an answer not recorded, a booking
    // that failed, a name link still on its way, a read that failed
    return null
  }
  return null
}
