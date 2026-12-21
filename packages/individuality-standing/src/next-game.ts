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
 * what a tap does, the tone, the game an at-risk member must play, whether
 * the opt-out line shows, and what missing the game costs. Leaf formatting,
 * player counts and every word stay per product. It signs nothing and decides
 * no signing: the chat worker's automatic sign-up keeps its own rule, and a
 * choice of new or unknown never reads as going.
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
 *    is not in, once its sign-up has shut, gives way to the next at once.
 */
import type { Participation } from "@individuality/shared-records"
import type { PlayerStanding } from "./standing"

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
  return next ? upcoming(index + 1, next.startAt) : at("closed")
}

/** The clock values the block is decided with: the chat worker's and the reminder's, handed in so neither is mirrored here. */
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
}

export type NextGameAction =
  /** Signs up for the game by hand. */
  | { does: "sign-up"; reads: "be-there" }
  /** Hands off to the game. */
  | { does: "start-playing"; reads: "start-playing" }
  /** Records the player taking part again, and signs nothing. */
  | { does: "take-part"; reads: "play-after-all" | "join-again" }

/** The game an at-risk member must play to keep their Membership. */
export interface MustPlay {
  gameIndex: number
  startAt: number
  /** What the game still takes: a sign-up, nothing more before it starts, or playing it now. */
  by: "registration-open" | "confirmed" | "play-now"
  /** The player sits this game out: the products raise it once per game, with Take part again. */
  sittingOut: boolean
  /** False when taking part again cannot bring them into this game: they left it, and the chain takes no second sign-up. */
  savable: boolean
}

export interface NextGameBlock {
  mode: GameMode
  game: GameMoment["game"]
  /**
   * `hidden` draws nothing (the game is unread, or the Membership is removed);
   * `ahead` is a game ahead or on; the rest are a label over a line.
   */
  face: "hidden" | "ahead" | "not-scheduled" | "results-pending" | "cancelled"
  /** Where the player stands with a game ahead. */
  status: "going" | "live" | "skipping" | null
  action: NextGameAction | null
  /** The game is on: a count of players reads playing, not going. */
  playing: boolean
  tone: "at-risk" | "out" | "removable" | null
  mustPlay: MustPlay | null
  /** Whether the opt-out line shows under the block. */
  offersBreak: boolean
  /**
   * What sitting the next game out does: `suspension` for a member at risk,
   * `a-miss` for a recorded miss, `nothing` where no miss is recorded (a seat
   * that is out, or none). Null when it cannot be said.
   */
  missCosts: "a-miss" | "suspension" | "nothing" | null
}

type Shown = Pick<NextGameBlock, "status" | "action">

const NOTHING: Shown = { status: null, action: null }
const SIGN_UP: Shown = { status: null, action: { does: "sign-up", reads: "be-there" } }
const JOIN_AGAIN: Shown = { status: null, action: { does: "take-part", reads: "join-again" } }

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

/** A seated player with no act on record sits out too: the way in before sign-up opens is the same I'll join again. */
function seatedWithoutChoice(standing: PlayerStanding): boolean {
  return "seat" in standing && standing.seat === "sitting-out" && standing.why === "no-choice"
}

function shown(standing: PlayerStanding, game: GameRead | null | undefined, moment: GameMoment, choice: Participation, nowSeconds: number, rules: NextGameRules): Shown {
  const out = sittingOut(choice)
  switch (moment.mode) {
    case "unread":
    case "results-pending":
    case "cancelled":
      return NOTHING
    // No game listed: only the way back for a player who sits out.
    case "no-game":
    case "closed":
      return { status: null, action: (out ?? (seatedWithoutChoice(standing) ? JOIN_AGAIN : NOTHING)).action }
    // Before sign-up opens there is no way in, only where the player stands.
    case "upcoming":
    case "unknown":
      if (out) return out
      if (seatedWithoutChoice(standing)) return JOIN_AGAIN
      return { status: choice.state === "taking-part" ? "going" : null, action: null }
    case "registration-open": {
      if (choice.state === "unknown") return rules.signUpWhileChoiceUnread ? SIGN_UP : NOTHING
      if (out) return out
      // they left this game, and the chain takes no second sign-up for it
      if ("seat" in standing && standing.seat === "sitting-out" && standing.why === "unregistered") return NOTHING
      const closesAt = game?.kind === "game" ? game.registrationEndsAt : undefined
      const signingUp = game?.kind === "game" && game.signingUp === true
      const gaveUp = choice.state === "taking-part" && choice.game === "gave-up"
      const chatTries = closesAt === undefined || nowSeconds < closesAt - rules.closeMarginSeconds
      const automatic = choice.state === "taking-part" && !gaveUp && chatTries
      return signingUp || automatic ? { status: "going", action: null } : SIGN_UP
    }
    case "confirmed":
    case "play-now": {
      // only the chain still holds a player who skips or opted out for this game
      if (out) return out
      const startAt = moment.game?.startAt ?? 0
      if (nowSeconds < startAt - rules.joinLeadSeconds) return { status: "going", action: null }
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

function archived(standing: PlayerStanding): boolean {
  return "seat" in standing && (standing.seat === "out" || standing.seat === "removable")
}

function missCostsOf(standing: PlayerStanding): NextGameBlock["missCosts"] {
  if (!("seat" in standing)) return standing.stage === "unknown" ? null : "nothing"
  if (standing.seat === "unread") return null
  if (standing.seat === "none" || archived(standing)) return "nothing"
  if (standing.stage !== "member") return "a-miss"
  if (standing.atRisk === null) return null
  return standing.atRisk ? "suspension" : "a-miss"
}

function mustPlayOf(standing: PlayerStanding, game: GameRead | null | undefined, moment: GameMoment): MustPlay | null {
  if (standing.stage !== "member" || standing.atRisk !== true || archived(standing)) return null
  // only a game the player can still act on, and only once the chain says whether it holds them
  if (game?.kind !== "game" || game.registered === null || moment.game === null) return null
  if (moment.mode !== "registration-open" && moment.mode !== "confirmed" && moment.mode !== "play-now") return null
  const out = standing.seat === "sitting-out"
  return {
    gameIndex: game.index,
    startAt: game.startAt,
    by: moment.mode,
    sittingOut: out,
    savable: !(standing.seat === "sitting-out" && standing.why === "unregistered"),
  }
}

/**
 * What the block shows. For a game ahead:
 *  - a player who takes part reads going from the start, before the chat's
 *    sign-up for them has landed, and so does one whose own sign-up is on its
 *    way;
 *  - the sign-up button is for a player who never signed up, and for one
 *    whose sign-up the chat gave up on, or will not start in the last minute;
 *  - a player who opted out sees the block of one who never signed up, with
 *    I'll join again; one who skips reads so, with Play after all; a seated
 *    player with no choice on record gets I'll join again before sign-up
 *    opens, and the sign-up button once it has;
 *  - no countdown: Live and Start playing from the join, ahead of the start.
 * On top of that the standing: a removed Membership draws no block; an
 * archived seat that cannot come back on this account has no button; the
 * opt-out line is not offered where no miss is recorded.
 */
export function nextGame(
  standing: PlayerStanding,
  game: GameRead | null | undefined,
  choice: Participation,
  nowSeconds: number,
  rules: NextGameRules,
): NextGameBlock {
  const moment = gameMoment(game, nowSeconds)
  if (standing.stage === "removed") {
    return { ...moment, face: "hidden", status: null, action: null, playing: false, tone: null, mustPlay: null, offersBreak: false, missCosts: "nothing" }
  }
  const out = archived(standing)
  const cannotReturn = out && "seat" in standing && (standing.seat === "out" || standing.seat === "removable") && standing.comeBack === "closed"
  const { status, action } = cannotReturn ? NOTHING : shown(standing, game, moment, choice, nowSeconds, rules)
  const takesPart = choice.state === "taking-part" || choice.state === "skipping" || choice.state === "skipping-held"
  const tone: NextGameBlock["tone"] =
    "seat" in standing && standing.seat === "removable"
      ? "removable"
      : out
        ? "out"
        : standing.stage === "member" && standing.atRisk === true
          ? "at-risk"
          : null
  return {
    ...moment,
    face: FACES[moment.mode],
    status,
    action,
    playing: moment.game !== null && FACES[moment.mode] === "ahead" && nowSeconds >= moment.game.startAt - rules.joinLeadSeconds,
    tone,
    mustPlay: mustPlayOf(standing, game, moment),
    offersBreak: takesPart && !out && BREAK_MODES.has(moment.mode),
    missCosts: missCostsOf(standing),
  }
}
