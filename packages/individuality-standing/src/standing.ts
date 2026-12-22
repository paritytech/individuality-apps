// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * WHERE A PLAYER STANDS, defined once for Humanity and Jollity.
 *
 * Two axes the runtime keeps in two pallets and moves separately, and one flag:
 *
 *   stage (Score.Participants.recognition, the Membership ring)
 *     unknown    the chain is unread
 *     new        no score row, the person's key not suspended. A kicked-out
 *                candidate is here again and may sign up on the same account
 *                from score 0.
 *     candidate  NotRecognized, and Score.register would not pass yet
 *     finishing  step "register": NotRecognized and Score.register would pass
 *                (qualified, or score >= the threshold in force: the SDK's
 *                `readyToRegister`), the key not sent yet;
 *                step "ring": Recognized, or recognised by another road, with
 *                the key not yet under a ring root that covers it
 *     member     Recognized and the ring included or never asked;
 *                ExternallyRecognized; or the person's key included whatever
 *                the row says (origin "other", never at risk)
 *     suspended  Suspended(id) (cause "missed-games"), or Recognized with the
 *                ring suspended (cause "administrative"). restore "ready" when
 *                qualified or score >= the threshold in force:
 *                Score.register(None) passes now, which can hold straight
 *                after the suspension. "play" when it takes games first, and
 *                always on an archived seat (`suspendedParkedPlays`).
 *     removed    the person's key suspended (or Humanity's removed record
 *                saying so) with no row, or with a NotRecognized one: a member
 *                or a suspended member who was kicked out or offboarded, and
 *                who may have taken a seat again since. The Membership is gone
 *                for good on this account: Score.register would send the same
 *                key and be refused (KeyAlreadyInUse). A person root suspended
 *                who never had a row reads the same, so the words must not say
 *                "kicked out".
 *
 *   seat (Game.Players, Game.ArchivedPlayers, the choice)
 *     playing      in Game.Players and taking part, or registered for the game
 *                  the chain runs with no word against it. A seat with no
 *                  choice on record (`new`) takes part: the participation
 *                  machine of @individuality/shared-records reads it so when
 *                  handed the seat (`seated`), and this reads it the same for
 *                  a caller that did not hand it in
 *     sitting-out  in Game.Players and opted out, skipping, Unregistered for
 *                  this game (`Game.unregister`, whatever the choice), or
 *                  with the choice unread (`unknown` is never read as taking
 *                  part, and nothing signs for it): every game played without
 *                  them is a recorded miss
 *     out          in Game.ArchivedPlayers: no misses recorded. The way back is
 *                  a sign-up, which the SDK routes; `comeBack` is "closed"
 *                  only when the SDK's seat path is `ineligible`, and this
 *                  account cannot take a seat again.
 *     removable    archived, and the chain is past archived_since +
 *                  Game.NonPlayingKickoutTime: anyone may submit Game.kickout
 *     none         neither list holds the account
 *     unread       the seat was not read
 *
 *   atRisk  a member the game recognised whose next recorded miss suspends,
 *           and one whose key waits on the ring after the game recognised
 *           them (finishing "ring" after a restore or a first claim), since
 *           the pallet reads no ring to suspend:
 *           under the tier in force, the window after one more miss holds
 *           more than allowedMisses. The score is not part of it: on a strict
 *           tier a member is suspended with a high score. For a seat that is
 *           out it is a projection: a sign-up keeps the history, so the first
 *           miss after it is judged the same way.
 *
 *   transition                                             trigger             who submits
 *     new --sign-up-->                    candidate        Game.sign_up_*      the player (a surface), or the chat worker
 *     candidate --score reaches threshold--> finishing(register)  the settle   the chain
 *     finishing(register) --a miss under the threshold--> candidate  the settle  the chain
 *     finishing(register) --Score.register(key)--> finishing(ring)             Humanity, by itself
 *     finishing(ring) --the ring is built--> member                            the chain
 *     member --a miss past the grace window--> suspended   the settle          the chain
 *     suspended(play) --score reaches threshold--> suspended(ready)  the settle  the chain
 *     suspended(ready) --Score.register(None)--> finishing(ring)               Humanity, by itself (./restore.ts)
 *     playing <--> sitting-out                             the choice          the player, in Humanity or the chat
 *     playing, sitting-out --score 0 at a settle--> out    the settle          the chain
 *     out --the kickout delay passes--> removable          the block number    nobody
 *     out, removable --sign-up--> playing (score 0, history kept)              the player, where comeBack is open
 *     candidate + out/removable --Game.kickout--> new      after the delay     any signed account
 *     member, suspended + out/removable --Game.kickout--> removed              any signed account
 *     any seat --Game.offboard--> new (candidate), removed (member, suspended) the player; neither product offers it
 *
 * Holds no number of its own: every threshold comes in as `rules`, read from
 * the chain. With rules null the stage and seat are still derived, and
 * atRisk, restore, the games to Membership and the removal date are null,
 * never guessed. A grace ratio of (0, 0) is no grace: a recognised member's
 * next miss suspends. Pure: no product, no I/O. The current
 * block is projected from `chain.at` and `rules.blockTimeMs`, so "removable"
 * turns without a new read.
 *
 * Nothing here is the runtime's arithmetic copied: the misses in a window,
 * the games to the threshold and the registration guard are the SDK's
 * (`missesInWindow`, `derivePersonhoodState`, `readyToRegister`). What is
 * ported from the runtime is named in ./misses.ts, ./restore.ts and here:
 * the kickout guard `now > archived_since + NonPlayingKickoutTime`
 * (individuality-community at 9a964d1a3d, pallets/game/src/lib.rs 1453-1465).
 */
import {
  derivePersonhoodState,
  readyToRegister,
  type AbsenceGracePolicy,
  type PersonhoodParticipant,
  type PlayerRegistrationState,
  type SeatPath,
} from "@parity/product-sdk-individuality"
import type { Participation } from "@individuality/shared-records"
import { nextMissSuspends } from "./misses"

/** Where the person's key stands with the Membership ring. `included` means under a root that covers it. */
export type RingStanding = "onboarding" | "included" | "suspended" | "absent"

/** The block a standing was read at. */
export interface StandingBlock {
  hash: string
  number: number
  /** `Timestamp.Now` of that block, in milliseconds. */
  timestampMs: number
}

/** The account's game seat as the chain stores it. */
export type ChainSeat =
  | { list: "players"; registration: PlayerRegistrationState }
  /** `archivedSince` is the block of `Kickable.archived_since`; null for `Unkickable`. */
  | { list: "archived"; archivedSince: number | null }
  | { list: "none" }

/** What the chain holds for one account, read at one block. */
export interface ChainStanding {
  at: StandingBlock
  /** The `Score.Participants` row under the account, as the SDK decodes it; null for none. */
  row: {
    participant: PersonhoodParticipant
    /** `attended_games_while_recognized`; null on a runtime that keeps no count. */
    tenureGames: number | null
  } | null
  /** `Game.Players` / `Game.ArchivedPlayers`; undefined when not read. */
  seat: ChainSeat | undefined
  /**
   * The Membership ring's answer for the person's key; null when never asked
   * (no key from the host, and no personal id on the row to walk from).
   */
  ring: RingStanding | null
  /**
   * The SDK's seat path for the account (`readGameSeat`, `deriveSeat`), read
   * with whether the person holds the lite key where the product can ask the
   * host. Absent or null when unread. It decides whether an archived player
   * can take a seat again.
   */
  seatPath?: SeatPath | null
  /**
   * Humanity's removed record for this network and account
   * (`@individuality/shared-records`), for a product that cannot ask the ring
   * about the person's own key.
   */
  removedOnRecord?: boolean
}

/**
 * Every number the machine uses, all read from the chain. Null as a whole
 * when unread.
 */
export interface StandingRules {
  /** `Score.PersonhoodThreshold` at the row's block: what `Score.register` checks. */
  personhoodThreshold: number
  /** `Score.AbsenceGraceRatio` at the row's block; null while unread. (0, 0) is no grace: any absence suspends. */
  absence: AbsenceGracePolicy | null
  /** The constant `Game.NonPlayingKickoutTime`, in blocks; null when unread. */
  kickoutDelayBlocks: number | null
  /** Measured between two blocks (./block-time.ts); null until it is, and no date is shown. */
  blockTimeMs: number | null
}

/**
 * The block from which anyone may submit `Game.kickout`: the chain refuses it
 * up to and including `afterBlock`. `aroundMs` is an estimate from the block
 * time, null without one; a new sign-up resets both.
 */
export interface RemovalDeadline {
  afterBlock: number
  aroundMs: number | null
}

/** Whether an archived player can take a seat again on this account; null when the seat path is unread. */
export type ComeBack = "open" | "closed" | null

export type SittingOutWhy =
  | "opted-out"
  | "skipping"
  /** Left this game with `Game.unregister`: the chain takes no second sign-up for it. */
  | "unregistered"
  /** The choice is unread (`unknown`): nothing signs until it is known. */
  | "choice-unread"

export type Seat =
  | { seat: "unread" }
  | { seat: "none" }
  | { seat: "playing" }
  /** `held`: the chain holds them for the game it runs all the same. */
  | { seat: "sitting-out"; why: SittingOutWhy; held: boolean }
  /** `deadline` null: an alias seat nobody can kick out, or the rules are unread. */
  | { seat: "out"; deadline: RemovalDeadline | null; comeBack: ComeBack }
  | { seat: "removable"; deadline: RemovalDeadline; comeBack: ComeBack }

export type PlayerStanding =
  | { stage: "unknown" }
  | { stage: "new" }
  | ({
      stage: "candidate"
      /** The SDK's count of attended games still needed; null when the rules are unread. */
      gamesToMembership: number | null
      progress: { score: number; threshold: number } | null
    } & Seat)
  | ({
      stage: "finishing"
      step: "register" | "ring"
      /**
       * The chain's own `reached_personhood`, which the SDK's `MembershipReady`
       * asks for: a product keeps that narrower rule where it must.
       */
      reachedPersonhood: boolean
      /**
       * Step "ring" of a member the game recognised (after a restore, or a
       * first claim): the pallet suspends them on a miss as a member, ring
       * or not, so the next miss is projected as a member's. False for one
       * not recognised by the game; null when the grace window is unread.
       */
      atRisk: boolean | null
      tenureGames: number | null
    } & Seat)
  | ({
      stage: "member"
      /** "games": recognised by the score. "other": by another road, which no miss suspends. */
      origin: "games" | "other"
      /** Null when the grace window is unread. */
      atRisk: boolean | null
      tenureGames: number | null
      /** The attendance byte and how many of its games count; null when the window is unread or there is no row. */
      recent: { history: number; window: number } | null
    } & Seat)
  | ({
      stage: "suspended"
      cause: "missed-games" | "administrative"
      /** Whether `Score.register(None)` passes its score guard now; null when unread, or not theirs to send. */
      restore: "ready" | "play" | null
      tenureGames: number | null
    } & Seat)
  | { stage: "removed" }

export type Stage = PlayerStanding["stage"]

/** Where `chain` puts the player under `rules`, given their `choice`. `chain` undefined is unread. */
export function playerStanding(
  chain: ChainStanding | undefined,
  rules: StandingRules | null,
  choice: Participation,
  nowMs: number,
): PlayerStanding {
  if (chain === undefined) return { stage: "unknown" }
  const seat = seatOf(chain, rules, choice, nowMs)
  const participant = chain.row?.participant ?? null
  const tenureGames = chain.row?.tenureGames ?? null
  const keyGone = chain.ring === "suspended" || chain.removedOnRecord === true

  if (participant === null || participant.recognition === "NotRecognized") {
    if (keyGone) return { stage: "removed" }
    if (chain.ring === "included") return { stage: "member", origin: "other", atRisk: false, tenureGames, recent: null, ...seat }
    const reachedPersonhood = participant?.reachedPersonhood ?? false
    if (chain.ring === "onboarding") return { stage: "finishing", step: "ring", reachedPersonhood, atRisk: false, tenureGames, ...seat }
    if (participant === null) return { stage: "new" }
    // without the threshold only the chain's own flag can say
    if (rules === null ? participant.reachedPersonhood : readyToRegister(participant, rules.personhoodThreshold)) {
      return { stage: "finishing", step: "register", reachedPersonhood, atRisk: false, tenureGames, ...seat }
    }
    return { stage: "candidate", ...candidateProgress(participant, rules), ...seat }
  }

  switch (participant.recognition) {
    case "Suspended":
      return { stage: "suspended", cause: "missed-games", restore: parked(seat) ? "play" : restoreOf(participant, rules), tenureGames, ...seat }
    case "ExternallyRecognized":
      if (chain.ring === "suspended") return { stage: "suspended", cause: "administrative", restore: null, tenureGames, ...seat }
      return { stage: "member", origin: "other", atRisk: false, tenureGames, recent: recentOf(participant, rules), ...seat }
    case "Recognized": {
      if (chain.ring === "suspended") return { stage: "suspended", cause: "administrative", restore: null, tenureGames, ...seat }
      // the pallet suspends only a participant whose flag is set, and reads no ring to do it
      const atRisk = participant.reachedPersonhood ? nextMissSuspends(participant.attendanceHistory, rules?.absence ?? null) : false
      if (chain.ring === "onboarding" || chain.ring === "absent") {
        return { stage: "finishing", step: "ring", reachedPersonhood: participant.reachedPersonhood, atRisk, tenureGames, ...seat }
      }
      return {
        stage: "member",
        origin: "games",
        atRisk,
        tenureGames,
        recent: recentOf(participant, rules),
        ...seat,
      }
    }
  }
}

function candidateProgress(
  participant: PersonhoodParticipant,
  rules: StandingRules | null,
): { gamesToMembership: number | null; progress: { score: number; threshold: number } | null } {
  if (rules === null) return { gamesToMembership: null, progress: null }
  // the candidate count is the SDK's, which exports it only inside the state
  const state = derivePersonhoodState({
    isLitePerson: false,
    participant,
    personhoodThreshold: rules.personhoodThreshold,
    policy: rules.absence ?? { allowedMisses: 0, window: 0 },
  })
  return {
    gamesToMembership: state.tag === "Candidate" ? state.gamesRemaining : null,
    progress: { score: participant.score, threshold: rules.personhoodThreshold },
  }
}

/**
 * A suspended member on an archived seat restores only by playing: the
 * runtime makes "ready while parked" unreachable, by three rules
 * (individuality-community at 9a964d1a3d):
 *  - a seat is parked only at score 0 (pallets/game/src/lib.rs 3140-3160,
 *    `ArchiveKickable` when `participant.score == 0`);
 *  - the suspension clears `reached_personhood` (pallets/score/src/lib.rs
 *    1343-1347), and no game is played while parked to set it again;
 *  - `PersonhoodThreshold` is above 0, so score 0 is under it.
 * So `Score.register(None)` cannot pass for a parked suspended member, and
 * the restore reads "play" whatever the row says. Held in the SDK-bump
 * checklist (../AGENTS.md).
 */
function parked(seat: Seat): boolean {
  return seat.seat === "out" || seat.seat === "removable"
}

function restoreOf(participant: PersonhoodParticipant, rules: StandingRules | null): "ready" | "play" | null {
  if (participant.reachedPersonhood) return "ready"
  if (rules === null) return null
  return participant.score >= rules.personhoodThreshold ? "ready" : "play"
}

function recentOf(participant: PersonhoodParticipant, rules: StandingRules | null): { history: number; window: number } | null {
  const window = rules?.absence?.window
  // no grace (a window of 0): no game counts toward one, so there is no window to show
  return window === undefined || window === 0 ? null : { history: participant.attendanceHistory, window }
}

function seatOf(chain: ChainStanding, rules: StandingRules | null, choice: Participation, nowMs: number): Seat {
  const seat = chain.seat
  if (seat === undefined) return { seat: "unread" }
  if (seat.list === "none") return { seat: "none" }
  if (seat.list === "archived") {
    const comeBack = comeBackOf(chain.seatPath)
    const deadline = removalDeadline(seat.archivedSince, chain.at, rules)
    if (deadline !== null && blockAt(chain.at, rules, nowMs) > deadline.afterBlock) return { seat: "removable", deadline, comeBack }
    return { seat: "out", deadline, comeBack }
  }
  const registered = seat.registration === "Registered"
  // they left the game the chain runs, which takes no second sign-up for it: whatever the choice, they sit it out
  if (seat.registration === "Unregistered") return { seat: "sitting-out", why: "unregistered", held: false }
  switch (choice.state) {
    case "opted-out":
    case "opted-out-held":
      return { seat: "sitting-out", why: "opted-out", held: registered || choice.state === "opted-out-held" }
    case "skipping":
    case "skipping-held":
      return { seat: "sitting-out", why: "skipping", held: registered || choice.state === "skipping-held" }
    // a seat with no choice on record takes part (the owner's call of 22 Dec)
    case "taking-part":
    case "new":
      return { seat: "playing" }
    case "unknown":
      return registered ? { seat: "playing" } : { seat: "sitting-out", why: "choice-unread", held: false }
  }
}

function comeBackOf(path: SeatPath | null | undefined): ComeBack {
  if (path === null || path === undefined) return null
  // every route the SDK names is a way back, a deposit included; only an account it rules out has none
  return path === "ineligible" ? "closed" : "open"
}

function removalDeadline(archivedSince: number | null, at: StandingBlock, rules: StandingRules | null): RemovalDeadline | null {
  const delay = rules?.kickoutDelayBlocks ?? null
  if (archivedSince === null || delay === null) return null
  const afterBlock = archivedSince + delay
  const blockTimeMs = usableBlockTime(rules)
  // the first block the chain takes a kickout in is the one after
  return { afterBlock, aroundMs: blockTimeMs === null ? null : at.timestampMs + (afterBlock + 1 - at.number) * blockTimeMs }
}

/** The block the chain is at by `nowMs`, projected from the read; the read's own block without a block time. */
function blockAt(at: StandingBlock, rules: StandingRules | null, nowMs: number): number {
  const blockTimeMs = usableBlockTime(rules)
  if (blockTimeMs === null || nowMs <= at.timestampMs) return at.number
  return at.number + Math.floor((nowMs - at.timestampMs) / blockTimeMs)
}

function usableBlockTime(rules: StandingRules | null): number | null {
  const blockTimeMs = rules?.blockTimeMs ?? null
  return blockTimeMs !== null && Number.isFinite(blockTimeMs) && blockTimeMs > 0 ? blockTimeMs : null
}

/**
 * Whether the next recorded miss suspends the player: a member at risk, or
 * one whose key waits on the ring after the game recognised them (a restore
 * or a first claim), whom the pallet suspends the same way.
 */
export function atRiskNow(standing: PlayerStanding): boolean {
  return (standing.stage === "member" || standing.stage === "finishing") && standing.atRisk === true
}

/** Whether the standing still holds Membership, whatever the seat: a member, or one whose key waits on the ring. */
export function holdsMembership(standing: PlayerStanding): boolean {
  return standing.stage === "member" || (standing.stage === "finishing" && standing.step === "ring")
}
