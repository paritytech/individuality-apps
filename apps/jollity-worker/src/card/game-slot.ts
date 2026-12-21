// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * One pure derivation that decides what the game card says.
 *
 * The worker of jollity kept a phase flag in host storage and morphed the card
 * from scheduled to live to recap when it changed. That made the face of the
 * card depend on what had been written, not on what was true, so a stale flag,
 * a missing recap or a NaN deadline each produced a face nobody meant. Here the
 * face is a function of what the source knows and the clock:
 *
 *     gameSlot({ game, registered, results, nowSeconds })
 *
 * So "render the next game if one is coming, the results if there are any, the
 * missed message if there are none" is a single switch the worker calls, with
 * no React, no host and no storage.
 *
 * After the game the card keeps changing without the game changing. The player
 * opens the collectables screen, the draw is held, they watch it, and a win is claimed.
 * `payoff()` reads those off the results, from what the app recorded the
 * player doing in `seen` and where the draw is in `prize.phase`, and hands the
 * card the short list of what is still to do. When that list is empty the card
 * is the recap, and stays so.
 *
 * The windows are duplicated from JOIN_WINDOW_S in lib/game-source on purpose,
 * since a value import of the doorway would pull the chain client into the
 * chat bundle, and the worker has no doorway at all.
 *
 * The slot says which moment of its game a card is at, and the worker's flow
 * goes by its kind. What the card of a game ahead shows for the player (where
 * they stand with it, the one button, the opt-out line, the line under it) is
 * not decided here: `aheadBlock` hands the moment to `nextGame` of
 * @individuality/standing, which decides it once for this card and for
 * Humanity's block. The cards of a game behind the player (pending, missed,
 * results, cancelled) stay here.
 */
import type { GameStatus } from "@jollity/protocol"
import { JOIN_LEAD_S } from "@individuality/sign-up/reminder"
import type { Participation } from "@individuality/shared-records"
import { nextGameAt, type NextGameBlock, type NextGameMoment, type NextGameRules, type PlayerStanding } from "@individuality/standing"
import { AUTO_SIGNUP_CLOSE_MARGIN_MS } from "../auto-signup-window"

/** Registration opens this long before the game.
 *
 *  It is a hardcoded guess, the same one as REGISTER_BAND_S in lib/game-source.ts.
 *  The worker reads the real window off the chain and passes it as
 *  `SlotInput.window`, so this only stands in for a source that has none, the
 *  test fixtures.
 */
export const REGISTRATION_OPENS_S = 3600
/** Registration closes this long before the game without a window, and the face of a registered player is `starting` from then. */
export const JOIN_WINDOW_S = 300

/** The scheduled or active game as the worker sees it, in seconds. */
export interface SlotGame {
  id: string
  status: GameStatus
  /** Unix seconds when round 0 begins. */
  startAt: number
}

export interface SlotCollectable {
  name: string
  rarity: "rare" | "common"
  /** The Bulletin CID of its picture, which the host fetches, absent when the art could not be read. */
  image?: string
}

/** The ticket of this player in the prize draw of the game, which the chain calls an airdrop. */
export interface SlotPrize {
  /** Whole units of the prize asset, which `formatPrize` names. */
  amountUsd: number
  /** The ticket hash, which the card never shows. */
  ticket: string
  /** Unix seconds when the draw is held. */
  drawAt: number
  /** Waiting before the draw, drawn once the winners are known, and over once the claim window has closed. */
  phase: "waiting" | "drawn" | "over"
  /** Authoritative once drawn, and never decided by the card. */
  won: boolean
  /** Won, inside the claim window, and not yet claimed. */
  claimable: boolean
  /**
   * Won, but the chain will not pay it: the player is not a member, nor over
   * the personhood threshold, after this game. Absent until the chain holds
   * this game's attendance, and for everyone else.
   */
  membersOnly?: boolean
  /**
   * Won, and the chain confirmed the claim landed, through `confirmClaim` of
   * the SDK. Absent until the worker has seen the winning ticket go, and on
   * a stored prize from before the worker asked. The card does not read it
   * yet, and it is the record of the claim.
   */
  claimed?: boolean
}

/** The recap of a finished game for this player, authoritative and never decided by the UI. */
export interface GameResults {
  endedAt: number
  passed: boolean
  /** Null until the worker has read the collectables on Asset Hub, then the tiles the stash would mint. */
  collectables: SlotCollectable[] | null
  /** How many collectibles the game earned the player, from the claims on Asset
   *  Hub. Absent until the worker has read them. */
  earned?: number
  prize: SlotPrize | null
  /** `gamesToMembership` is null when the source cannot count, and the card then
   *  says nothing about progress rather than invent a number. */
  membership: { member: boolean; justBecameMember: boolean; gamesToMembership: number | null }
  /** What the player has already done in the app, from `jollity.seen:<game>`. */
  seen: { chest: boolean; draw: boolean }
}

export interface SlotInput {
  game: SlotGame | null
  registered: boolean
  results: GameResults | null
  /** Whether this player was a member going in. */
  member?: boolean
  /**
   * Where the player stood once the chain had decided the game, derived as
   * the card is drawn from what the outcome stored and the rules of the day.
   * Absent or null for an outcome that stored none, and the card then says
   * only that the game was missed.
   */
  standing?: PlayerStanding | null
  nowSeconds: number
  /** When sign-up opens and closes, from the chain. Without it the card falls
   *  back to the hardcoded guess of REGISTRATION_OPENS_S and JOIN_WINDOW_S. */
  window?: { opensAt: number; closesAt: number }
  /** The chain abandoned the game, too few players or a missed shuffle. */
  cancelled?: boolean
  /** Games left to membership when there are no results to carry the count. */
  gamesToMembership?: number | null
  /** When the chain closes the reports of a game that has been played, after which its results settle. */
  resultsAt?: number
  /** The report of the player landed, by `jollity.seen:<game>` of the app or the stored outcome of the chain. */
  reported?: boolean
  earned?: number
  /** When the game after this one starts, which a card whose sign-up has closed shows instead. */
  nextGameAt?: number
  /** The votes on the player in a game that has been played, and the most that can come, both weights. */
  votes?: Votes
  /** The game before this one has been played and waits for its results, which its first circle counts. */
  previousPending?: boolean
  /** The index of this game on the chain, which the card shows as "#487"; absent when unknown. */
  number?: number
  /** How many players are in this game so far, from the game record of the chain; absent before the chain has created the game, and while the record says no count. */
  players?: number
}

export interface Votes {
  received: number
  most: number
}

/** The games still between a candidate and membership, which the cards of a game ahead count down. Absent or null when unknown, or for a member. */
type Progress = { gamesToMembership?: number | null; counting?: true }

/**
 * The number of the game a card of a game ahead shows, and how many are in
 * it, each absent when unknown. A card whose sign-up closed shows the game
 * after, whose number is one more, and which has no players yet.
 */
export type Ahead = { number?: number; players?: number }

export type GameSlot =
  | { kind: "none" }
  | ({ kind: "cancelled"; startAt: number } & Progress)
  | ({ kind: "next"; startAt: number; opensAt: number } & Progress & Ahead)
  | ({ kind: "register"; startAt: number; closesAt: number } & Progress & Ahead)
  | ({ kind: "registered"; startAt: number } & Progress & Ahead)
  | ({ kind: "starting"; startAt: number } & Progress & Ahead)
  | ({ kind: "closed"; startAt: number; nextStartAt?: number } & Progress & Ahead)
  | ({ kind: "pending"; endedAt: number; resultsAt?: number; votes?: Votes } & Progress)
  | { kind: "results"; results: GameResults }
  | {
      kind: "missed"
      endedAt: number
      reason: "never-registered" | "no-show" | "not-passed"
      /** A member going in. One the chain did not suspend keeps the membership through a miss. */
      member: boolean
      /** Where the player stood after the game: the stage, the seat and the at-risk flag the warning is worded from. Null when unread. */
      standing: PlayerStanding | null
      /** Null when the source cannot count, and the card then gives no number. */
      gamesToMembership: number | null
      earned?: number
    }

type MissedReason = Extract<GameSlot, { kind: "missed" }>["reason"]

export function gameSlot(input: SlotInput): GameSlot {
  const slot = baseSlot(input)
  const progress = input.gamesToMembership ? { gamesToMembership: input.gamesToMembership } : {}
  switch (slot.kind) {
    case "none":
    case "missed":
    case "results":
      return slot
    case "next":
    case "register":
    case "registered":
    case "starting":
    case "closed":
      return { ...slot, ...progress, ...(input.previousPending ? { counting: true as const } : {}), ...ahead(input, slot.kind === "closed" && slot.nextStartAt !== undefined) }
    default:
      return { ...slot, ...progress }
  }
}

function baseSlot(input: SlotInput): GameSlot {
  const { game, registered, results, nowSeconds } = input
  if (!game || game.status === "idle") return { kind: "none" }
  if (input.cancelled) return { kind: "cancelled", startAt: game.startAt }
  const untilStart = game.startAt - nowSeconds
  switch (game.status) {
    case "scheduled": {
      const opensAt = input.window?.opensAt ?? game.startAt - REGISTRATION_OPENS_S
      const closesAt = input.window?.closesAt ?? game.startAt - JOIN_WINDOW_S
      if (nowSeconds < opensAt) return { kind: "next", startAt: game.startAt, opensAt }
      if (registered)
        return untilStart > JOIN_WINDOW_S
          ? { kind: "registered", startAt: game.startAt }
          : { kind: "starting", startAt: game.startAt }
      return nowSeconds < closesAt
        ? { kind: "register", startAt: game.startAt, closesAt }
        : closed(game.startAt, input.nextGameAt)
    }
    case "active":
      // A registered player can join a running game at any turn (lib/late-join.ts,
      // #699), so the way in stays.
      return registered ? { kind: "starting", startAt: game.startAt } : closed(game.startAt, input.nextGameAt)
    case "reporting":
      if (!registered) return missed({ ...input, gamesToMembership: null }, "never-registered")
      return {
        kind: "pending",
        endedAt: game.startAt,
        ...(input.resultsAt === undefined ? {} : { resultsAt: input.resultsAt }),
        ...(input.votes === undefined ? {} : { votes: input.votes }),
      }
    case "finished":
      if (!registered && !input.reported) return missed(input, "never-registered")
      if (results) return { kind: "results", results: { ...results, endedAt: game.startAt } }
      return missed(input, input.reported ? "not-passed" : "no-show")
  }
}

/** The number and the players of the game the card shows: the game after, when `after`, is one more and has no players yet. */
function ahead(input: SlotInput, after: boolean): Ahead {
  if (after) return input.number === undefined ? {} : { number: input.number + 1 }
  return {
    ...(input.number === undefined ? {} : { number: input.number }),
    ...(input.players === undefined ? {} : { players: input.players }),
  }
}

function closed(startAt: number, nextStartAt: number | undefined): GameSlot {
  return { kind: "closed", startAt, ...(nextStartAt === undefined ? {} : { nextStartAt }) }
}

function missed(input: SlotInput, reason: MissedReason): GameSlot {
  return {
    kind: "missed",
    endedAt: input.game?.startAt ?? input.nowSeconds,
    reason,
    member: input.member === true,
    standing: input.standing ?? null,
    gamesToMembership: input.results?.membership.gamesToMembership ?? input.gamesToMembership ?? null,
    ...(reason === "not-passed" && input.earned ? { earned: input.earned } : {}),
  }
}

/** The slots of a game ahead of the player, or of the game after one whose sign-up closed. */
export type AheadSlot = Extract<GameSlot, { kind: "next" | "register" | "registered" | "starting" | "closed" }>

/**
 * The clock values and the taps the card of a game ahead is decided with. The
 * chat signs a player up without knowing their choice where storage gives
 * none (the iOS release runtime), so the sign-up button shows while the
 * choice is unread. While the sign-up is open its I'll join again signs up,
 * as I'll be there does, and it has no tap that records a seated player with
 * no choice as taking part.
 */
export const NEXT_GAME_RULES: NextGameRules = {
  closeMarginSeconds: AUTO_SIGNUP_CLOSE_MARGIN_MS / 1000,
  joinLeadSeconds: JOIN_LEAD_S,
  signUpWhileChoiceUnread: true,
  joinAgainSignsUp: true,
  takePartWithoutChoice: false,
}

/** What the card knows of the player beside its slot. */
export interface AheadPlayer {
  /** Absent while the chain is unread. */
  standing?: PlayerStanding
  /** Absent while the choice is unread. */
  choice?: Participation
  /** A sign-up from this card is on its way. */
  signingUp?: boolean
}

const MODES = { next: "upcoming", register: "registration-open", registered: "confirmed", starting: "play-now" } as const

/**
 * What the card of a game ahead shows the player: `nextGame` of
 * @individuality/standing at the moment the slot already names. A closed
 * sign-up with a game after it is that game still to come, and with none it
 * is no game to show. Either way the game whose sign-up closed is handed on
 * as `shut`: the slot is closed only while that game is still played (once
 * played it is the missed card), and for an at-risk member it is the miss
 * that suspends. It decides and words nothing here, and signs nothing: the
 * worker's automatic sign-up keeps its own rule.
 */
export function aheadBlock(slot: AheadSlot, player: AheadPlayer, nowSeconds: number): NextGameBlock {
  const index = slot.number ?? null
  // a closed slot with a game after it carries that game's number, one more than the shut one's
  const shut = { index: slot.number === undefined ? null : slot.kind === "closed" && slot.nextStartAt !== undefined ? slot.number - 1 : slot.number, startAt: slot.startAt }
  const moment: NextGameMoment =
    slot.kind !== "closed"
      ? { mode: MODES[slot.kind], game: { index, startAt: slot.startAt, running: slot.kind !== "next" } }
      : slot.nextStartAt === undefined
        ? { mode: "closed", game: { index, startAt: slot.startAt, running: true }, shut }
        : { mode: "upcoming", game: { index, startAt: slot.nextStartAt, running: false }, shut }
  if (slot.kind === "register") Object.assign(moment, { closesAt: slot.closesAt, signingUp: player.signingUp === true })
  return nextGameAt(player.standing ?? { stage: "unknown" }, moment, player.choice ?? { state: "unknown" }, nowSeconds, NEXT_GAME_RULES)
}

/**
 * What is still to do after a game, as the to-do list of the results card.
 *
 * The draw is none without a ticket, pending while it is ahead, and ready once
 * drawn and not yet watched. It is claim for a win the chain would pay, which
 * the worker claims by itself, and claimed once that landed, both shown at once
 * whether watched or not. It is members-only for a win the chain will not pay
 * a non-member, shown at once too, so the player learns why there is no prize.
 * It is revealed once seen or over, and the card then states the outcome.
 */
export interface Payoff {
  draw: "none" | "pending" | "ready" | "claim" | "claimed" | "members-only" | "revealed"
}

export function payoff(results: GameResults): Payoff {
  let draw: Payoff["draw"]
  const prize = results.prize
  if (!prize) draw = "none"
  else if (prize.phase === "waiting") draw = "pending"
  else if (prize.won && prize.claimed) draw = "claimed"
  else if (prize.won && prize.claimable) draw = "claim"
  else if (prize.won && prize.membersOnly) draw = "members-only"
  else if (prize.phase === "over" || results.seen.draw) draw = "revealed"
  else draw = "ready"
  return { draw }
}
