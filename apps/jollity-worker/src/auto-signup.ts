// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * TAKE PART EVERY WEEK: the player's choice to be signed up for every game
 * without a tap, and the rules the poll follows to act on it.
 *
 * The choice turns on by itself once the worker sees that the player signed
 * up for a game of their own accord: a sign-up of any surface that landed on
 * the chain while the choice was still open, a game the worker remembers them
 * registered for, or a first game the chain holds for them. A choice the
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
 * The rules mirror the sign-up a held-late reminder sends (`recordLateHold`
 * in ./index.ts): only a read that says the player is out (never one that
 * could not say), only while the window is open on the chain clock, and never
 * while a sign-up of any surface is on its way or has landed.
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
  /** the host is too old to remind */
  | "update"
  /** the chain says the window is closed */
  | "closed"
  /** every try was spent */
  | "tries-spent"

/** The automatic sign-up of one game: how many tries, when the next may start, and how it ended. */
export interface AutoSignupGame {
  index: number
  tries: number
  /** Device-clock milliseconds before which no further try starts. */
  retryAt: number
  /** Set once the worker gave up on this game. */
  stopped?: AutoSignupStop
  /** The worker's own sign-up for this game went out, so the card says it was automatic. */
  signedUp?: boolean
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
   * what lets the silent gate make it (`remindersInPlace` in ./index.ts).
   * Dropped when an automatic try meets a refusal.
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
    const { index, tries, retryAt, stopped, signedUp } = game as Record<string, unknown>
    if (typeof index === "number" && Number.isInteger(index) && typeof tries === "number" && typeof retryAt === "number") {
      record.game = {
        index,
        tries,
        retryAt,
        ...(typeof stopped === "string" ? { stopped: stopped as AutoSignupStop } : {}),
        ...(signedUp === true ? { signedUp: true } : {}),
      }
    }
  }
  return record
}

/**
 * Whether the player has signed up before, as far as the poll already knows:
 * the chain holds them registered for the game it runs, a game the worker
 * remembers had them registered, or the chain names a first game of theirs.
 * Only asked while the choice is open, when the automatic sign-up has never
 * run, so whatever sign-up it finds was the player's own.
 */
export function signedUpBefore(evidence: { read: ChainRead | null; games: readonly { registered: boolean }[]; firstGame: number | null | undefined }): boolean {
  return evidence.read?.running?.registered === true || evidence.games.some((game) => game.registered) || (evidence.firstGame !== null && evidence.firstGame !== undefined)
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
  if (game && game.tries >= AUTO_SIGNUP_TRIES) return wait("stopped")
  if (game && input.nowMs < game.retryAt) return wait("backoff")
  return { act: "sign-up", gameIndex: running.index, tries: game?.tries ?? 0 }
}

/**
 * The try about to start, counted and its wait set before it runs, so a worker
 * stopped in the middle of a sign-up still spends the try: no restart can
 * start more than `AUTO_SIGNUP_TRIES` for one game.
 */
export function claimTry(choice: AutoSignupRecord, gameIndex: number, nowMs: number): AutoSignupGame {
  const tries = (choice.game?.index === gameIndex ? choice.game.tries : 0) + 1
  return { index: gameIndex, tries, retryAt: nowMs + AUTO_SIGNUP_BACKOFF_MS * 2 ** (tries - 1) }
}

/**
 * What the try leaves for the game: a stop when the same try would fail again
 * or would have to ask the player, else the wait `claimTry` set. A try that
 * went out and is left to the poll counts as signed up: its record holds the
 * next try while it may still land, and the chain says after.
 */
export function afterTry(claimed: AutoSignupGame, end: SignupEnd | null): AutoSignupGame {
  // never started: a sign-up of this worker was already on its way
  if (end === null) return claimed
  if (end.outcome === "sent" || end.outcome === "unknown") return { ...claimed, signedUp: true }
  // the player turned it off in the middle, which the choice already says
  if (end.outcome === "withdrawn") return claimed
  const stop = stopFor(end)
  if (stop) return { ...claimed, stopped: stop }
  return claimed.tries >= AUTO_SIGNUP_TRIES ? { ...claimed, stopped: "tries-spent" } : claimed
}

function stopFor(end: SignupEnd): AutoSignupStop | null {
  const reason = end.reason ?? ""
  if (end.outcome === "closed" || reason === "window-closed") return "closed"
  if (end.outcome === "handoff") return reason === "unfunded" ? "unfunded" : reason === "no-signer" ? "no-signer" : null
  if (reason === "signing-refused") return "declined"
  if (end.outcome === "blocked") {
    if (reason === "name-unowned") return "name-unowned"
    if (reason === "reminders-unsupported") return "update"
    // the name link goes on in the background and the next read may answer,
    // so the next try may find either in place
    if (reason === "name-not-linked" || reason === "chain-unread" || reason === "no-game-to-join") return null
    // every other block is the reminders', which a further try would ask the player about
    return "reminders"
  }
  return null
}
