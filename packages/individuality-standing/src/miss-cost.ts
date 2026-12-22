// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * What one more recorded miss costs the player, as numbers a product words:
 * the confirm of a skip or an opt-out that leaves a game the player is
 * signed up for (`Game.unregister`), which counts as a miss.
 *
 *  - a member the score recognised: how many more misses in a row after this
 *    one before the one that suspends, or that this one suspends (the
 *    standing's `atRisk`). The next-miss projection of ./misses.ts, applied
 *    once per miss;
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
  /** `suspends`: this miss suspends the Membership. Else `missesLeft` more in a row after it do not. */
  | { stage: "member"; suspends: true }
  | { stage: "member"; suspends: false; missesLeft: number }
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
 * under `absence`; null when the window is unset or unread. 0 is at risk.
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
    case "member": {
      // recognised by another road, or a flag the pallet suspends no one without: no miss suspends them
      if (standing.origin !== "games" || !participant.reachedPersonhood || participant.recognition !== "Recognized") return null
      const before = missesBeforeSuspension(participant.attendanceHistory, rules.absence)
      if (before === null) return null
      return before === 0 ? { stage: "member", suspends: true } : { stage: "member", suspends: false, missesLeft: before - 1 }
    }
    case "candidate":
      return { stage: "candidate", ...gamesBeforeAndAfter(participant, rules.personhoodThreshold) }
    case "suspended":
      if (standing.cause !== "missed-games" || standing.restore !== "play") return null
      return { stage: "suspended", ...gamesBeforeAndAfter(participant, rules.personhoodThreshold) }
    default:
      return null
  }
}

function gamesBeforeAndAfter(participant: PersonhoodParticipant, threshold: number): { games: number; gamesAfterMiss: number } {
  return { games: gamesTo(participant, threshold), gamesAfterMiss: gamesTo(afterOneMiss(participant), threshold) }
}
