// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/** What the tests build a standing from: two rule sets, and rows made from whichever is in force. */
import type { PersonhoodParticipant } from "@parity/product-sdk-individuality"
import type { Participation } from "@individuality/shared-records"
import type { ChainSeat, ChainStanding, StandingRules } from "./standing"

/**
 * Two tiers of the runtime's default schedule (individuality-community,
 * pallets/score/src/lib.rs 111-150), which differ where it matters. On the
 * lenient one (up to 5,000 people: threshold 1, 5 misses in 6) the score
 * reaches 0, and the archive, before a member is suspended. On the strict
 * one (up to 50,000: threshold 15, 1 miss in 2) a member is suspended with a
 * high score, and can restore at once.
 */
export const RULE_SETS = {
  lenient: { personhoodThreshold: 1, absence: { allowedMisses: 5, window: 6 }, kickoutDelayBlocks: 3_888_000, blockTimeMs: 2_000 },
  strict: { personhoodThreshold: 15, absence: { allowedMisses: 1, window: 2 }, kickoutDelayBlocks: 1_000, blockTimeMs: 6_000 },
} satisfies Record<string, StandingRules>

export const NOW_MS = 1_800_000_000_000
/** High enough that a block a whole kickout delay back is still a block. */
export const AT = { hash: "0xb10c", number: 10_000_000, timestampMs: NOW_MS }

export const CHOICES: Participation[] = [
  { state: "unknown" },
  { state: "new" },
  { state: "taking-part", game: "none" },
  { state: "opted-out" },
  { state: "opted-out-held" },
  { state: "skipping" },
  { state: "skipping-held" },
]
export const TAKING_PART: Participation = { state: "taking-part", game: "none" }

export function participant(overrides: Partial<PersonhoodParticipant> = {}): PersonhoodParticipant {
  return {
    score: 0,
    streak: { tag: "Absent", count: 1 },
    attendanceHistory: 0xff,
    reachedPersonhood: false,
    hasEverReachedPersonhood: false,
    recognition: "NotRecognized",
    newlyRecognized: false,
    lastAttendedGame: null,
    ...overrides,
  }
}

/** A history whose newest `misses` games were missed, every older one attended. */
export const historyMissing = (misses: number) => (0xff << misses) & 0xff

/** The rules' grace, which both sets carry. */
export function graceOf(rules: StandingRules) {
  if (rules.absence === null) throw new Error("the rule set holds no grace window")
  return rules.absence
}

export const PLAYERS: ChainSeat = { list: "players", registration: "NotRegistered" }

export function chain(overrides: Partial<ChainStanding> = {}): ChainStanding {
  return { at: AT, row: null, seat: PLAYERS, ring: null, ...overrides }
}

export const row = (overrides: Partial<PersonhoodParticipant> = {}, tenureGames: number | null = null) => ({ participant: participant(overrides), tenureGames })

/** The rows of each stage, built from the rules in force. */
export function rowsFor(rules: StandingRules) {
  const { allowedMisses } = graceOf(rules)
  const threshold = rules.personhoodThreshold
  return {
    candidate: row({ score: threshold - 1 }),
    /** At the threshold, the chain's flag not yet set: the pallet takes the register all the same. */
    atThreshold: row({ score: threshold }),
    qualified: row({ score: threshold, reachedPersonhood: true, hasEverReachedPersonhood: true }),
    member: row({ recognition: "Recognized", score: threshold, reachedPersonhood: true, hasEverReachedPersonhood: true }, 12),
    /** As many misses on record as the tier allows: the next one suspends. */
    memberAtRisk: row({ recognition: "Recognized", score: threshold, reachedPersonhood: true, attendanceHistory: historyMissing(allowedMisses) }, 12),
    external: row({ recognition: "ExternallyRecognized", score: threshold }),
    /** Suspended with the score still at the threshold: the restore passes at once. */
    suspendedReady: row({ recognition: "Suspended", score: threshold, attendanceHistory: historyMissing(allowedMisses + 1) }, 12),
    suspendedPlay: row({ recognition: "Suspended", score: threshold - 1, attendanceHistory: historyMissing(allowedMisses + 1) }, 12),
  }
}
