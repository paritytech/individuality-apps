// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * What one more recorded miss costs the player, as numbers a product words:
 * the confirm of a skip or an opt-out that leaves a game the player is
 * signed up for (`Game.unregister`), which counts as a miss.
 *
 *  - a member the score recognised, and one whose key waits on the ring
 *    after the score recognised them (a restore, a first claim), whom the
 *    pallet suspends the same way: what ends their run of misses first, and
 *    after how many more in a row after this one. Either the miss that
 *    suspends (the next-miss projection of ./misses.ts, applied once per
 *    miss; this one when the standing says `atRisk`), or the miss that
 *    takes the score to 0, at which the game pallet archives the seat: out
 *    of the games, no later miss recorded (pallets/game/src/lib.rs 3133-3160
 *    at 9a964d1a3d: `set_attendance` judges the suspension first, then a
 *    zero score archives);
 *  - a candidate: the games to Membership now, and after the miss;
 *  - a suspended member who must play (restore "play"): the games until the
 *    score qualifies the restore again, now and after the miss.
 * Null for anyone else, and whenever the rules or the row are unread: the
 * product then says it without a number.
 *
 * The games are the SDK's own count (`derivePersonhoodState`'s
 * `gamesRemaining`), fed the row before and after one miss. The miss itself
 * is ported from the runtime, since the SDK does not export it
 * (`afterOneMiss`).
 *
 * RE-CHECK ON AN SDK OR RUNTIME BUMP: `set_attendance(false)` in
 * individuality-community at 9a964d1a3d, pallets/score/src/lib.rs 1281-1293
 * (the absence streak grows by one, or starts at one after an attendance;
 * the score loses the new absence streak, saturating at 0, except an
 * externally recognised one; the history shifts in an absent game) and
 * pallets/score/src/types.rs 47-50 and 95-104. ./miss-cost.test.ts holds the
 * port to a step written from those lines.
 */
import { derivePersonhoodState, type PersonhoodParticipant } from "@parity/product-sdk-individuality"
import { nextMissSuspends } from "./misses"
import type { ChainStanding, PlayerStanding, StandingRules } from "./standing"

/** The history is one byte, bit 0 the newest game. */
const HISTORY_MASK = 0xff
/** `Streak` saturates at `u8::MAX`. */
const STREAK_MAX = 0xff

/** What one more recorded miss costs: see the module header. */
export type MissCost =
  /** `suspends`: this miss suspends the Membership. */
  | { stage: "member"; suspends: true }
  /** This miss takes the score to 0: the seat is out of the games, the Membership stands. */
  | { stage: "member"; suspends: false; out: true }
  /** `missesLeft` more in a row after this one do nothing; the one after them suspends, or takes the seat out of the games (`then`). */
  | { stage: "member"; suspends: false; missesLeft: number; then: "suspended" | "out" }
  /** Games to Membership, now and after the miss. */
  | { stage: "candidate"; games: number; gamesAfterMiss: number }
  /** Games until the restore passes, now and after the miss. */
  | { stage: "suspended"; games: number; gamesAfterMiss: number }

/** The row after one more recorded miss, as the pallet stores it. The recognition is left as it is. */
export function afterOneMiss(participant: PersonhoodParticipant): PersonhoodParticipant {
  const absence = participant.streak.tag === "Absent" ? Math.min(participant.streak.count + 1, STREAK_MAX) : 1
  const external = participant.recognition === "ExternallyRecognized"
  return {
    ...participant,
    streak: { tag: "Absent", count: absence },
    score: external ? participant.score : Math.max(0, participant.score - absence),
    attendanceHistory: (participant.attendanceHistory << 1) & HISTORY_MASK,
  }
}

/**
 * The games the SDK counts to `threshold` from this row's score and streak.
 * The SDK counts only for a candidate, and its count reads the score, the
 * streak and the threshold alone, so a suspended row is counted as one.
 */
function gamesTo(participant: PersonhoodParticipant, threshold: number): number {
  const state = derivePersonhoodState({
    isLitePerson: false,
    participant: { ...participant, recognition: "NotRecognized", reachedPersonhood: false },
    personhoodThreshold: threshold,
    policy: { allowedMisses: 0, window: 0 },
  })
  return state.tag === "Candidate" ? state.gamesRemaining : 0
}

/**
 * How many misses in a row the history takes before the one that suspends,
 * under `absence`; null when the window is unread. 0 is at risk, and so is
 * every history under no grace (a window of 0).
 */
export function missesBeforeSuspension(attendanceHistory: number, absence: StandingRules["absence"]): number | null {
  if (nextMissSuspends(attendanceHistory, absence) === null) return null
  let history = attendanceHistory & HISTORY_MASK
  let misses = 0
  // a full window of misses always suspends (allowed < window <= 8), so this ends within nine steps
  while (nextMissSuspends(history, absence) === false && misses <= 8) {
    history = (history << 1) & HISTORY_MASK
    misses += 1
  }
  return misses
}

/** What one more recorded miss costs the player of `standing`, read from `chain` under `rules`; null when it has no number. */
export function missCost(standing: PlayerStanding, chain: ChainStanding | undefined, rules: StandingRules | null): MissCost | null {
  const participant = chain?.row?.participant ?? null
  if (participant === null || rules === null) return null
  switch (standing.stage) {
    case "member":
      // recognised by another road: no miss suspends them
      return standing.origin === "games" ? memberCost(participant, rules) : null
    case "finishing":
      return standing.step === "ring" ? memberCost(participant, rules) : null
    case "candidate":
      return { stage: "candidate", ...gamesBeforeAndAfter(participant, rules.personhoodThreshold) }
    case "suspended":
      if (standing.cause !== "missed-games" || standing.restore !== "play") return null
      return { stage: "suspended", ...gamesBeforeAndAfter(participant, rules.personhoodThreshold) }
    default:
      return null
  }
}

/** More than any run of misses takes to suspend (a full window always does) or to empty a score (the penalty grows each miss). */
const MISSES_TRIED = 64

/** A member's cost, for a row the score recognised with the flag the pallet suspends by; null for any other row. */
function memberCost(participant: PersonhoodParticipant, rules: StandingRules): MissCost | null {
  if (!participant.reachedPersonhood || participant.recognition !== "Recognized" || rules.absence === null) return null
  let row = participant
  for (let miss = 1; miss <= MISSES_TRIED; miss++) {
    // the pallet judges the suspension on the history the miss shifts in, then archives a score of 0
    const suspends = nextMissSuspends(row.attendanceHistory, rules.absence) === true
    row = afterOneMiss(row)
    const out = row.score === 0
    if (!suspends && !out) continue
    if (miss === 1) return suspends ? { stage: "member", suspends: true } : { stage: "member", suspends: false, out: true }
    return { stage: "member", suspends: false, missesLeft: miss - 2, then: suspends ? "suspended" : "out" }
  }
  return null
}

function gamesBeforeAndAfter(participant: PersonhoodParticipant, threshold: number): { games: number; gamesAfterMiss: number } {
  return { games: gamesTo(participant, threshold), gamesAfterMiss: gamesTo(afterOneMiss(participant), threshold) }
}
