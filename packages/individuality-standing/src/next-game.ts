// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * WHAT THE NEXT-GAME BLOCK SHOWS, decided once for Humanity's home block and
 * Jollity's chat card. Standing changes at a settle or an act of the player,
 * the block every second, so this is a second layer over `playerStanding`:
 *
 *     nextGame(standing, game, choice, nowSeconds, rules)
 *
 * It decides and words nothing: which game the block is about (`gameMoment`),
 * where the player stands with it (going, live, skipping), the one button and
 * what a tap does, the tone, the line under the block (`note`, a key), the
 * game an at-risk member must play, which opt-out line shows (`optOut`, a
 * key), and whether missing the game suspends. Leaf formatting, player counts
 * and every word stay per product. It signs nothing and decides no signing:
 * the chat worker's automatic sign-up keeps its own rule, and a choice of new
 * or unknown never reads as going.
 *
 * A surface that already knows the moment of its game (the chat's card, from
 * its slot) hands it in as one: `nextGameAt(standing, moment, ...)`.
 *
 * `gameMoment`, in order:
 *  - a called-off game wins over every claim, including a stale registered flag;
 *  - a registered player is confirmed exactly while registration is still
 *    open; from then the seat is the hand-off (play-now) while the game is
 *    still played, and its results are pending until the chain has scored it;
 *  - registration is open while the phase is registration and the clock
 *    still precedes its end;
 *  - an unknown registration keeps the game without claiming either way;
 *  - the block points forward: once the running game's play time has passed,
 *    every moment but the hand-off shows the game after it; a game the player
 *    is not in, once its sign-up has shut, gives way to the next at once, and
 *    is kept as `shut` while it is still played: that game can only be
 *    missed now, which for an at-risk member is the miss that suspends.
 */
import type { Participation } from "@individuality/shared-records"
import { atRiskNow, holdsMembership, type PlayerStanding } from "./standing"

/** The game the chain runs, or none, neutral between the two products' reads. Times are Unix seconds. */
export type GameRead =
  | {
      kind: "none"
      /** The index of the last game the chain ran, which numbers the one after; null when unknown. */
      lastIndex: number | null
      next: { startAt: number } | null
    }
  | {
      kind: "game"
      index: number
      phase: "registration" | "shuffle" | "reporting" | "processing" | "cancelling"
      startAt: number
      registrationEndsAt: number
      /** When the last turn ends: reporting runs on past it. */
      playEndsAt: number
      /** Null when the read cannot say. */
      registered: boolean | null
      /** The game after this one on the schedule. */
      next: { startAt: number } | null
      /** A sign-up from this surface is on its way. */
      signingUp?: boolean
    }

export type GameMode =
  | "unread"
  | "no-game"
  | "upcoming"
  | "confirmed"
  | "registration-open"
  | "play-now"
  | "results-pending"
  | "closed"
  | "unknown"
  | "cancelled"

/** Where the game stands for this account, and which game that is. */
export interface GameMoment {
  mode: GameMode
  /** The game the block shows: the running one, or the one after it. Null for none. */
  game: { index: number | null; startAt: number; running: boolean } | null
  /**
   * The game the chain runs, when the player is not in it, its sign-up has
   * shut and it has not finished playing: it can no longer be joined, only
   * missed. The block has moved on past it. Absent otherwise.
   */
  shut?: ShutGame
}

/** A running game the player can only miss: see `GameMoment.shut`. */
export interface ShutGame {
  index: number | null
  startAt: number
}

const upcoming = (index: number | null, startAt: number): GameMoment => ({ mode: "upcoming", game: { index, startAt, running: false } })

/** Where `game` stands at `nowSeconds`. Null is a read that has not answered, or failed. */
export function gameMoment(game: GameRead | null | undefined, nowSeconds: number): GameMoment {
  if (game == null) return { mode: "unread", game: null }
  if (game.kind === "none") {
    const index = game.lastIndex === null ? null : game.lastIndex + 1
    return game.next ? upcoming(index, game.next.startAt) : { mode: "no-game", game: null }
  }
  const { index, startAt, phase, registered, next } = game
  const at = (mode: GameMode): GameMoment => ({ mode, game: { index, startAt, running: true } })
  // the running game's time is behind us: what comes next is the next game
  const behind = startAt <= nowSeconds ? next : null

  if (phase === "cancelling") return behind ? upcoming(index + 1, behind.startAt) : at("cancelled")

  const registrationOpen = phase === "registration" && game.registrationEndsAt > nowSeconds
  const played = phase === "processing" || (phase === "reporting" && nowSeconds >= game.playEndsAt)

  if (registered === null && !registrationOpen) return behind ? upcoming(index + 1, behind.startAt) : at("unknown")
  if (registered === true) {
    if (registrationOpen) return at("confirmed")
    if (!played) return at("play-now")
    // scoring happens in the background: with a game ahead, point straight at it
    return behind ? upcoming(index + 1, behind.startAt) : at("results-pending")
  }
  if (registrationOpen) return at("registration-open")
  // not on it, and its sign-up has shut: the next game is the one to show
  const moment = next ? upcoming(index + 1, next.startAt) : at("closed")
  // until it has been played, the running game is still the one they miss
  const playing = phase !== "processing" && nowSeconds < game.playEndsAt
  return playing ? { ...moment, shut: { index, startAt } } : moment
}

/**
 * The moment the block is decided at, with what the sign-up button needs of
 * the game. `nextGame` reads it off a `GameRead`; a surface that holds the
 * moment already builds one.
 */
export interface NextGameMoment extends GameMoment {
  /** When an open sign-up closes, in Unix seconds; absent when unknown. */
  closesAt?: number
  /** A sign-up from this surface is on its way. */
  signingUp?: boolean
  /** The read cannot say whether the chain holds the player for the game. */
  holdUnknown?: boolean
}

/** The clock values and the taps of the surface the block is decided for, handed in so neither is mirrored here. */
export interface NextGameRules {
  /** No automatic sign-up starts this close to the end of a game's sign-up, so from here a player not signed up gets the sign-up button. */
  closeMarginSeconds: number
  /** The game is live, and Start playing the way in, this long before its start. */
  joinLeadSeconds: number
  /**
   * Whether the sign-up button shows while the choice is unread. False keeps
   * it from flashing up for a player the chat signs up; true keeps a way in
   * on a surface whose choice may never be read.
   */
  signUpWhileChoiceUnread: boolean
  /**
   * What I'll join again does for a player who opted out while the sign-up is
   * open. True signs up, as I'll be there does (the chat's tap); false
   * records the player taking part again, and signs nothing.
   */
  joinAgainSignsUp: boolean
}

export type NextGameAction =
  /**
   * Signs up for the game by hand. `join` is the one tap of a brand-new
   * account (no score row, no choice on record): it records the player
   * taking part as well, so every game after it is the worker's.
   */
  | { does: "sign-up"; reads: "be-there" | "join-again" | "join" }
  /** Hands off to the game. */
  | { does: "start-playing"; reads: "start-playing" }
  /**
   * Records the player taking part (again), and signs nothing. `join` is a
   * brand-new account's one tap before the game's sign-up opens: the worker
   * signs them up when it does.
   */
  | { does: "take-part"; reads: "play-after-all" | "join-again" | "join" }

/**
 * The line under the block of a game ahead, as a key each product words:
 *  - `play-this-game`: a member at risk, who keeps the Membership by playing it;
 *  - `missing-suspends`: the same member sitting it out by a skip or an
 *    opt-out, or who left it (the chain takes no second sign-up);
 *  - `missed-game-suspends`: the same member, when the game the chain runs
 *    shut its sign-up without them and is still played (`shut`): that game
 *    is the miss that suspends, whatever the block shows after it. The one
 *    note also under a block that names no game ahead;
 *  - `out`, `removable`: an archived seat, until the player is going again;
 *  - `cannot-rejoin`: an archived seat with no way back on this account;
 *  - `suspended`, `ended`: the Membership is suspended, or removed.
 */
export type NextGameNote =
  | "play-this-game"
  | "missing-suspends"
  | "missed-game-suspends"
  | "out"
  | "removable"
  | "cannot-rejoin"
  | "suspended"
  | "ended"

/** The game an at-risk member must play to keep their Membership, while they can still act on it. */
export interface MustPlay {
  gameIndex: number
  /** The player sits this game out by a skip or an opt-out: the products raise it once per game, with Take part again. */
  sittingOut: boolean
  /** False when taking part again cannot bring them into this game: they left it, and the chain takes no second sign-up. */
  savable: boolean
}

export interface NextGameBlock {
  mode: GameMode
  game: GameMoment["game"]
  /**
   * `hidden` draws nothing (the game is unread, or the Membership is removed
   * and the block has nothing for the account); `ahead` is a game ahead or
   * on; the rest are a label over a line.
   */
  face: "hidden" | "ahead" | "not-scheduled" | "results-pending" | "cancelled"
  /** Where the player stands with a game ahead. */
  status: "going" | "live" | "skipping" | null
  action: NextGameAction | null
  /** The game is on: a count of players reads playing, not going. */
  playing: boolean
  tone: "at-risk" | "out" | "removable" | null
  /** The line under the block of a game ahead (and `missed-game-suspends` under any); null for none. */
  note: NextGameNote | null
  /** The running game the player can now only miss, while it is played; null for none. A surface names its day from it. */
  shut: ShutGame | null
  mustPlay: MustPlay | null
  /**
   * Which opt-out line sits under the block, null for none: `weekly-games`
   * for a player with no Membership to lose, who only leaves the games (new,
   * a candidate), `membership` for everyone else (finishing, a member,
   * suspended, and while the chain is unread). None for a removed
   * Membership, which takes no automatic sign-up to opt out of.
   */
  optOut: "membership" | "weekly-games" | null
  /** Sitting the next game out suspends the Membership: a member at risk, on a seat the chain records misses for. */
  missSuspends: boolean
}

type Shown = Pick<NextGameBlock, "status" | "action">

const NOTHING: Shown = { status: null, action: null }
const SIGN_UP: Shown = { status: null, action: { does: "sign-up", reads: "be-there" } }
const SIGN_UP_AGAIN: Shown = { status: null, action: { does: "sign-up", reads: "join-again" } }
const JOIN_AGAIN: Shown = { status: null, action: { does: "take-part", reads: "join-again" } }
const JOIN_NOW: Shown = { status: null, action: { does: "sign-up", reads: "join" } }
const JOIN_AHEAD: Shown = { status: null, action: { does: "take-part", reads: "join" } }

/**
 * A brand-new account: no score row, so no Membership and no game behind it.
 * Its one way in reads Join the weekly game (the owner's call of 22 Dec),
 * never a sign-up: the tap records taking part, and the worker does the rest.
 */
const brandNew = (standing: PlayerStanding) => standing.stage === "new"

/**
 * A player who skips or opted out: one who skips reads so, with Play after
 * all; one who opted out sees the block of a player who never signed up,
 * with I'll join again. Both take part again, and sign nothing.
 */
function sittingOut(choice: Participation): Shown | null {
  if (choice.state === "skipping" || choice.state === "skipping-held") {
    return { status: "skipping", action: { does: "take-part", reads: "play-after-all" } }
  }
  if (choice.state === "opted-out" || choice.state === "opted-out-held") return JOIN_AGAIN
  return null
}

type Seated = Extract<PlayerStanding, { seat: string }>

/**
 * A choice the automatic sign-up runs for. A seated player with no act on
 * record reaches here as taking part already (`seated` of the participation
 * machine). Such a player reads going from the moment the block names the
 * game, before the worker's sign-up landed: the surfaces show no sign-up
 * concepts to a player the automatic sign-up covers (the owner's call of
 * 22 Dec), only a real failure (`gave-up`, or the last minute before the
 * sign-up closes).
 */
const takesPart = (choice: Participation) => choice.state === "taking-part"

const sitsOut = (standing: PlayerStanding, ...why: Extract<Seated, { seat: "sitting-out" }>["why"][]) =>
  "seat" in standing && standing.seat === "sitting-out" && why.includes(standing.why)

function shown(standing: PlayerStanding, moment: NextGameMoment, choice: Participation, nowSeconds: number, rules: NextGameRules): Shown {
  const out = sittingOut(choice)
  switch (moment.mode) {
    case "unread":
    case "results-pending":
    case "cancelled":
      return NOTHING
    // No game listed: only the way back for a player who sits out.
    case "no-game":
    case "closed":
      return { status: null, action: (out ?? NOTHING).action }
    // Before sign-up opens there is no way in, only where the player stands.
    case "upcoming":
    case "unknown":
      if (out) return out
      if (takesPart(choice)) return { status: "going", action: null }
      return brandNew(standing) && choice.state === "new" ? JOIN_AHEAD : NOTHING
    case "registration-open": {
      // they left this game, and the chain takes no second sign-up for it: no way back in until the next game
      if (sitsOut(standing, "unregistered")) return { status: out?.status ?? null, action: null }
      const signUp = brandNew(standing) ? JOIN_NOW : SIGN_UP
      if (choice.state === "unknown") return rules.signUpWhileChoiceUnread ? signUp : NOTHING
      if (out) return out === JOIN_AGAIN && rules.joinAgainSignsUp ? SIGN_UP_AGAIN : out
      const gaveUp = choice.state === "taking-part" && choice.game === "gave-up"
      const chatTries = moment.closesAt === undefined || nowSeconds < moment.closesAt - rules.closeMarginSeconds
      // a removed Membership takes no automatic sign-up (`standingEffects`)
      const automatic = takesPart(choice) && standing.stage !== "removed" && !gaveUp && chatTries
      return moment.signingUp === true || automatic ? { status: "going", action: null } : signUp
    }
    case "confirmed":
    case "play-now": {
      const startAt = moment.game?.startAt ?? 0
      const live = nowSeconds >= startAt - rules.joinLeadSeconds
      // Only the chain still holds a player who skips or opted out for this
      // game. Once it is live they may play it after all, with one tap: the
      // product records them taking part again as it hands them to the game.
      if (out && !(moment.mode === "play-now" && live)) return out
      if (!live) return { status: "going", action: null }
      return { status: "live", action: { does: "start-playing", reads: "start-playing" } }
    }
  }
}

const FACES: Record<GameMode, NextGameBlock["face"]> = {
  unread: "hidden",
  "no-game": "not-scheduled",
  closed: "not-scheduled",
  upcoming: "ahead",
  unknown: "ahead",
  "registration-open": "ahead",
  confirmed: "ahead",
  "play-now": "ahead",
  "results-pending": "results-pending",
  cancelled: "cancelled",
}

/** The modes whose block names a game ahead that is not yet played, or none: where the opt-out line sits. */
const BREAK_MODES: ReadonlySet<GameMode> = new Set<GameMode>(["no-game", "upcoming", "registration-open", "confirmed"])

function archived(standing: PlayerStanding): standing is Extract<Seated, { seat: "out" | "removable" }> {
  return "seat" in standing && (standing.seat === "out" || standing.seat === "removable")
}

/** A member whose next recorded miss suspends, on a seat the chain records misses for. */
function missSuspends(standing: PlayerStanding): boolean {
  return atRiskNow(standing) && "seat" in standing && (standing.seat === "playing" || standing.seat === "sitting-out")
}

function noteOf(standing: PlayerStanding, status: NextGameBlock["status"]): NextGameNote | null {
  if (standing.stage === "removed") return "ended"
  if (archived(standing) && standing.comeBack === "closed") return "cannot-rejoin"
  if (standing.stage === "suspended") return "suspended"
  // the surface may know of a sign-up before the standing read does, and then the player is going
  const going = status === "going" || status === "live"
  if (archived(standing)) {
    if (going) return null
    return standing.seat === "removable" && holdsMembership(standing) ? "removable" : "out"
  }
  if (!atRiskNow(standing)) return null
  // a game they left cannot be played again either: no button, and the line says what missing it does
  return sitsOut(standing, "skipping", "opted-out", "unregistered") && !going ? "missing-suspends" : "play-this-game"
}

/** The line under the block: a running game shut without an at-risk member says so under any face, the rest only under a game ahead. */
function lineOf(standing: PlayerStanding, moment: NextGameMoment, face: NextGameBlock["face"], status: NextGameBlock["status"]): NextGameNote | null {
  if (moment.shut !== undefined && missSuspends(standing)) return "missed-game-suspends"
  return face === "ahead" ? noteOf(standing, status) : null
}

function mustPlayOf(standing: PlayerStanding, moment: NextGameMoment): MustPlay | null {
  if (!missSuspends(standing)) return null
  // only a game the player can still act on, and only once the chain says whether it holds them
  if (moment.game === null || moment.game.index === null || moment.holdUnknown === true) return null
  if (moment.mode !== "registration-open" && moment.mode !== "confirmed" && moment.mode !== "play-now") return null
  return { gameIndex: moment.game.index, sittingOut: sitsOut(standing, "skipping", "opted-out"), savable: !sitsOut(standing, "unregistered") }
}

/** The moment of `game` at `nowSeconds`, with what the sign-up button reads of it. */
function momentOf(game: GameRead | null | undefined, nowSeconds: number): NextGameMoment {
  const moment = gameMoment(game, nowSeconds)
  if (game?.kind !== "game") return moment
  return { ...moment, closesAt: game.registrationEndsAt, signingUp: game.signingUp === true, holdUnknown: game.registered === null }
}

/**
 * What the block shows. For a game ahead:
 *  - a player who takes part (a seated one with no act on record included)
 *    reads going from the moment the block names the game, before the
 *    window opens and before the chat's sign-up for them has landed, and so
 *    does one whose own sign-up is on its way: no sign-up concepts for a
 *    player the automatic sign-up covers;
 *  - the sign-up button is for a player who never signed up, and for one
 *    whose sign-up the chat gave up on, or will not start in the last minute,
 *    which are real failures, not a delay;
 *  - a brand-new account (stage new: no score row) reads none of it: its one
 *    tap is Join the weekly game, offered as soon as the block names a game,
 *    before the window opens too, and in every place the sign-up button
 *    would be; it records the player taking part, and signs up at once
 *    while the window is open;
 *  - the opt-out line (and through it, skip) sits under every block of a
 *    game ahead the player takes part in, before its window opens included;
 *  - a player who opted out sees the block of one who never signed up, with
 *    I'll join again; one who skips reads so, with Play after all; once they
 *    left the game (`Game.unregister`), neither, until the next game: the
 *    chain takes no second sign-up for it. A seated player with no choice on
 *    record takes part (the participation machine's `seated`);
 *  - no countdown: Live and Start playing from the join, ahead of the start.
 * On top of that the standing:
 *  - an archived seat that cannot come back on this account has no button,
 *    and no opt-out line, since no miss is recorded for it;
 *  - a removed Membership is offered no way back in: no sign-up and no I'll
 *    join again, and no automatic sign-up, so no going and no opt-out line.
 *    It keeps Start playing for a game the chain holds it for. With nothing,
 *    the block is hidden.
 */
export function nextGame(
  standing: PlayerStanding,
  game: GameRead | null | undefined,
  choice: Participation,
  nowSeconds: number,
  rules: NextGameRules,
): NextGameBlock {
  return nextGameAt(standing, momentOf(game, nowSeconds), choice, nowSeconds, rules)
}

/** `nextGame` for a surface that holds the moment of its game already. */
export function nextGameAt(
  standing: PlayerStanding,
  moment: NextGameMoment,
  choice: Participation,
  nowSeconds: number,
  rules: NextGameRules,
): NextGameBlock {
  const out = archived(standing)
  const removed = standing.stage === "removed"
  const offered = out && standing.comeBack === "closed" ? NOTHING : shown(standing, moment, choice, nowSeconds, rules)
  // a removed Membership is offered no way in, and reads going only for a game the chain holds it for
  const held = moment.mode === "confirmed" || moment.mode === "play-now"
  const action = removed && offered.action?.does !== "start-playing" ? null : offered.action
  const status = removed && !held ? null : offered.status
  const face = FACES[moment.mode]
  const inTheGames = takesPart(choice) || choice.state === "skipping" || choice.state === "skipping-held"
  // no Membership to lose: one who never held it. Unread reads as before, about the Membership.
  const gamesOnly = standing.stage === "new" || standing.stage === "candidate"
  // a removed Membership takes no automatic sign-up, so there is none to opt out of
  const optOut = inTheGames && !out && !removed && BREAK_MODES.has(moment.mode) ? (gamesOnly ? "weekly-games" : "membership") : null
  const tone: NextGameBlock["tone"] = out ? standing.seat : atRiskNow(standing) ? "at-risk" : null
  return {
    mode: moment.mode,
    game: moment.game,
    face: removed && status === null && action === null && optOut === null ? "hidden" : face,
    status,
    action,
    playing: moment.game !== null && face === "ahead" && nowSeconds >= moment.game.startAt - rules.joinLeadSeconds,
    tone,
    note: lineOf(standing, moment, face, status),
    shut: moment.shut ?? null,
    mustPlay: mustPlayOf(standing, moment),
    optOut,
    missSuspends: missSuspends(standing),
  }
}
