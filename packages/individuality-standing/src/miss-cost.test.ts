// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import { describe, expect, it } from "vitest"
import { derivePersonhoodState, type AbsenceGracePolicy, type PersonhoodParticipant } from "@parity/product-sdk-individuality"
import { chain, graceOf, participant, RULE_SETS, NOW_MS, TAKING_PART, rowsFor } from "./fixtures.test-support"
import { afterOneMiss, missCost, missesBeforeSuspension } from "./miss-cost"
import { playerStanding, type StandingRules } from "./standing"

/**
 * The pallet's own step for a missed game, for the test alone, written from
 * `set_attendance(false)` (individuality-community at 9a964d1a3d,
 * pallets/score/src/lib.rs 1258-1350, types.rs 47-50 and 95-104): the
 * absence streak, the score's penalty, the history, and the suspension.
 */
function palletMiss(p: PersonhoodParticipant, threshold: number, { allowedMisses, window }: AbsenceGracePolicy): PersonhoodParticipant {
  const external = p.recognition === "ExternallyRecognized"
  let score = external ? threshold : p.score
  const streak = p.streak.tag === "Absent" ? { tag: "Absent" as const, count: Math.min(p.streak.count + 1, 255) } : { tag: "Absent" as const, count: 1 }
  if (!external) score = Math.max(0, score - streak.count)
  const history = ((p.attendanceHistory << 1) | 0) & 0xff
  let misses = 0
  for (let game = 0; game < Math.min(window, 8); game++) if ((history & (1 << game)) === 0) misses += 1
  const suspend =
    p.reachedPersonhood &&
    (p.recognition === "Recognized" ? window === 0 || misses > allowedMisses : p.recognition === "NotRecognized" ? window === 0 || misses > allowedMisses || score < threshold : false)
  return {
    ...p,
    score,
    streak,
    attendanceHistory: history,
    recognition: suspend && p.recognition === "Recognized" ? "Suspended" : p.recognition,
    reachedPersonhood: suspend ? false : p.reachedPersonhood,
  }
}

const STREAKS: PersonhoodParticipant["streak"][] = [
  { tag: "Attended", count: 0 },
  { tag: "Attended", count: 3 },
  { tag: "Absent", count: 1 },
  { tag: "Absent", count: 4 },
  { tag: "Absent", count: 255 },
]
const RECOGNITIONS: PersonhoodParticipant["recognition"][] = ["NotRecognized", "Recognized", "Suspended", "ExternallyRecognized"]

describe("one more recorded miss", () => {
  it("moves the score, the streak and the history as the pallet does, at every score, streak and history", () => {
    for (const rules of Object.values(RULE_SETS)) {
      for (const recognition of RECOGNITIONS) {
        for (const streak of STREAKS) {
          for (let score = 0; score <= 21; score++) {
            for (const attendanceHistory of [0x00, 0x0f, 0x55, 0xfe, 0xff]) {
              const p = participant({ recognition, streak, score, attendanceHistory })
              const ours = afterOneMiss(p)
              const pallet = palletMiss(p, rules.personhoodThreshold, rules.absence)
              // the recognition and the flag are the standing's to read after the settle; the score of an
              // externally recognised row is pinned to the threshold by the pallet and no count reads it
              expect({ streak: ours.streak, history: ours.attendanceHistory }).toEqual({ streak: pallet.streak, history: pallet.attendanceHistory })
              if (recognition !== "ExternallyRecognized") expect(ours.score, `${recognition} ${score} ${JSON.stringify(streak)}`).toBe(pallet.score)
            }
          }
        }
      }
    }
  })
})

describe.each(Object.entries(RULE_SETS))("what one more miss costs, on the %s rules", (_, rules: StandingRules) => {
  const cost = (p: PersonhoodParticipant, choiceRules: StandingRules | null = rules) => {
    const read = chain({ row: { participant: p, tenureGames: null } })
    return missCost(playerStanding(read, choiceRules, TAKING_PART, NOW_MS), read, choiceRules)
  }

  /** The pallets, miss after miss, until the score pallet suspends or the game pallet archives a score of 0: which, and at which miss. */
  const palletRun = (member: PersonhoodParticipant): { ends: "suspended" | "out"; at: number } => {
    let row = member
    for (let at = 1; ; at++) {
      row = palletMiss(row, rules.personhoodThreshold, graceOf(rules))
      if (row.recognition === "Suspended") return { ends: "suspended", at }
      if (row.score === 0) return { ends: "out", at }
    }
  }
  const expectedOf = ({ ends, at }: { ends: "suspended" | "out"; at: number }) =>
    at === 1 ? (ends === "suspended" ? { stage: "member", suspends: true } : { stage: "member", suspends: false, out: true }) : { stage: "member", suspends: false, missesLeft: at - 2, then: ends }

  it("tells a member how many more misses in a row follow this one before the one that suspends, as the pallet counts them", () => {
    for (let history = 0; history < 256; history++) {
      const member = participant({ recognition: "Recognized", reachedPersonhood: true, hasEverReachedPersonhood: true, score: 100, attendanceHistory: history })
      // a score no run of misses empties first: the history alone decides
      const run = palletRun(member)
      expect(run.ends).toBe("suspended")
      expect(missesBeforeSuspension(history, rules.absence)).toBe(run.at - 1)
      expect(cost(member), `history ${history}`).toEqual(expectedOf(run))
    }
  })

  it("says which comes first at a low score, the suspension or out of the games at score 0, and after how many misses, as the pallets do", () => {
    const scores = [1, 2, 3, 5, 8, rules.personhoodThreshold, 30]
    const streaks: PersonhoodParticipant["streak"][] = [{ tag: "Attended", count: 1 }, { tag: "Attended", count: 4 }, { tag: "Absent", count: 1 }]
    let out = 0
    for (let history = 0; history < 256; history += 3) {
      for (const score of scores) {
        for (const streak of streaks) {
          const member = participant({ recognition: "Recognized", reachedPersonhood: true, hasEverReachedPersonhood: true, score, streak, attendanceHistory: history })
          const run = palletRun(member)
          if (run.ends === "out") out += 1
          expect(cost(member), `history ${history}, score ${score}, ${streak.tag} ${streak.count}`).toEqual(expectedOf(run))
        }
      }
    }
    // the low scores do reach 0 first
    expect(out).toBeGreaterThan(0)
  })

  it("says this miss suspends exactly when the standing says the member is at risk", () => {
    for (let history = 0; history < 256; history++) {
      const member = participant({ recognition: "Recognized", reachedPersonhood: true, score: rules.personhoodThreshold, attendanceHistory: history })
      const standing = playerStanding(chain({ row: { participant: member, tenureGames: null } }), rules, TAKING_PART, NOW_MS)
      expect(standing.stage === "member" && standing.atRisk).toBe(cost(member)?.stage === "member" && (cost(member) as { suspends: boolean }).suspends)
    }
  })

  it("counts a candidate's games to Membership now and after the miss, by the SDK's own count", () => {
    for (const streak of STREAKS) {
      for (let score = 0; score < rules.personhoodThreshold; score++) {
        const candidate = participant({ score, streak })
        const sdk = (p: PersonhoodParticipant) => {
          const state = derivePersonhoodState({ isLitePerson: false, participant: p, personhoodThreshold: rules.personhoodThreshold, policy: graceOf(rules) })
          return state.tag === "Candidate" ? state.gamesRemaining : 0
        }
        const result = cost(candidate)
        expect(result).toEqual({ stage: "candidate", games: sdk(candidate), gamesAfterMiss: sdk(palletMiss(candidate, rules.personhoodThreshold, graceOf(rules))) })
      }
    }
  })

  it("counts a suspended member's games until the restore passes, now and after the miss", () => {
    const rows = rowsFor(rules)
    const result = cost(rows.suspendedPlay.participant)
    expect(result).toMatchObject({ stage: "suspended" })
    const { games, gamesAfterMiss } = result as { games: number; gamesAfterMiss: number }
    expect(games).toBeGreaterThan(0)
    expect(gamesAfterMiss).toBeGreaterThanOrEqual(games)
    // nothing to count where the restore passes already
    expect(cost(rows.suspendedReady.participant)).toBeNull()
  })

  it("costs a key waiting on the ring after the score recognised it as a member's, since the pallet suspends it the same way", () => {
    for (let history = 0; history < 256; history++) {
      const restored = participant({ recognition: "Recognized", reachedPersonhood: true, score: rules.personhoodThreshold, attendanceHistory: history })
      for (const ring of ["onboarding", "absent"] as const) {
        const read = chain({ row: { participant: restored, tenureGames: null }, ring })
        const standing = playerStanding(read, rules, TAKING_PART, NOW_MS)
        expect(standing).toMatchObject({ stage: "finishing", step: "ring" })
        expect(missCost(standing, read, rules)).toEqual(cost(restored))
        // and the standing says so: at risk exactly when this miss suspends
        expect(standing.stage === "finishing" && standing.atRisk).toBe((cost(restored) as { suspends: boolean }).suspends)
      }
    }
    // a key queued before the score recognised it is not yet a member's: the pallet suspends no one on it
    const queued = chain({ row: { participant: participant({ reachedPersonhood: true, score: rules.personhoodThreshold }), tenureGames: null }, ring: "onboarding" })
    const before = playerStanding(queued, rules, TAKING_PART, NOW_MS)
    expect(before).toMatchObject({ stage: "finishing", step: "ring", atRisk: false })
    expect(missCost(before, queued, rules)).toBeNull()
  })

  it("reads no grace (a window of 0) as the pallet does: every miss of a member suspends", () => {
    const noGrace: StandingRules = { ...rules, absence: { allowedMisses: 0, window: 0 } }
    for (const history of [0x00, 0xff, 0b1010_1010]) {
      const member = participant({ recognition: "Recognized", reachedPersonhood: true, score: rules.personhoodThreshold, attendanceHistory: history })
      expect(palletMiss(member, rules.personhoodThreshold, noGrace.absence!).recognition).toBe("Suspended")
      expect(cost(member, noGrace)).toEqual({ stage: "member", suspends: true })
      expect(playerStanding(chain({ row: { participant: member, tenureGames: null } }), noGrace, TAKING_PART, NOW_MS)).toMatchObject({ stage: "member", atRisk: true })
    }
  })

  it("has no number while the rules are unread, nor for a member no miss suspends", () => {
    const rows = rowsFor(rules)
    expect(cost(rows.member.participant, null)).toBeNull()
    expect(cost(rows.candidate.participant, null)).toBeNull()
    expect(cost(rows.external.participant)).toBeNull()
    expect(cost(participant({ recognition: "Recognized", reachedPersonhood: false, attendanceHistory: 0 }))).toBeNull()
    expect(cost(rows.member.participant, { ...rules, absence: null })).toBeNull()
  })
})
