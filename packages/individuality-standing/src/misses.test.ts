// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import { describe, expect, it } from "vitest"
import { derivePersonhoodState, type AbsenceGracePolicy, type PersonhoodParticipant } from "@parity/product-sdk-individuality"
import { chain, graceOf, participant, RULE_SETS, NOW_MS, TAKING_PART } from "./fixtures.test-support"
import { nextMissSuspends } from "./misses"
import { playerStanding, type StandingRules } from "./standing"

/** Every (allowed, window) the pallet takes: allowed < window <= 8. */
const POLICIES: AbsenceGracePolicy[] = Array.from({ length: 8 }, (_, w) => w + 1).flatMap((window) =>
  Array.from({ length: window }, (_, allowedMisses) => ({ allowedMisses, window })),
)
const HISTORIES = Array.from({ length: 256 }, (_, history) => history)

/**
 * The pallet's own step for a missed game, for the test alone: it stores the
 * miss, then suspends a recognised participant whose window holds more misses
 * than allowed (individuality-community at 9a964d1a3d,
 * pallets/score/src/lib.rs 1296-1315, pallets/score/src/types.rs 47-60).
 */
function missSuspends(history: number, { allowedMisses, window }: AbsenceGracePolicy): boolean {
  const stored = (history << 1) & 0xff
  let misses = 0
  for (let game = 0; game < Math.min(window, 8); game++) if ((stored & (1 << game)) === 0) misses += 1
  return window === 0 || misses > allowedMisses
}

const member = (attendanceHistory: number): PersonhoodParticipant => participant({ recognition: "Recognized", reachedPersonhood: true, attendanceHistory })

describe("whether the next miss suspends", () => {
  it("is the SDK's Caution for every history, wherever a window is set", () => {
    for (const policy of [...POLICIES, ...Object.values(RULE_SETS).map((rules) => rules.absence)]) {
      for (const history of HISTORIES) {
        const sdk = derivePersonhoodState({ isLitePerson: false, participant: member(history), personhoodThreshold: 1, policy })
        expect(nextMissSuspends(history, policy), `history ${history}, ${policy.allowedMisses} in ${policy.window}`).toBe(sdk.tag === "Caution")
      }
    }
  })

  it("is what the pallet does with the miss", () => {
    for (const policy of POLICIES) {
      for (const history of HISTORIES) expect(nextMissSuspends(history, policy)).toBe(missSuspends(history, policy))
    }
  })

  it("reads a window of 0 as the pallet does, no grace: any miss suspends, as the SDK flags it; no verdict while unread", () => {
    const noGrace = { allowedMisses: 0, window: 0 }
    for (const history of [0xff, 0x00, 0b1010_1010]) {
      expect(nextMissSuspends(history, noGrace)).toBe(true)
      expect(derivePersonhoodState({ isLitePerson: false, participant: member(history), personhoodThreshold: 1, policy: noGrace }).tag).toBe("Caution")
    }
    expect(nextMissSuspends(0xff, null)).toBeNull()
  })

  it.each(Object.entries(RULE_SETS))("is the standing's atRisk for a member on the %s rules, at every history", (_, rules: StandingRules) => {
    for (const history of HISTORIES) {
      const row = { participant: member(history), tenureGames: null }
      const standing = playerStanding(chain({ row }), rules, TAKING_PART, NOW_MS)
      const sdk = derivePersonhoodState({ isLitePerson: false, participant: row.participant, personhoodThreshold: rules.personhoodThreshold, policy: graceOf(rules) })
      expect(standing).toMatchObject({ stage: "member", atRisk: sdk.tag === "Caution" })
    }
  })

  it("never puts at risk a member the pallet would not suspend: the flag unset, or recognised by another road", () => {
    const [rules] = Object.values(RULE_SETS)
    const worst = 0x00
    expect(playerStanding(chain({ row: { participant: participant({ recognition: "Recognized", reachedPersonhood: false, attendanceHistory: worst }), tenureGames: null } }), rules!, TAKING_PART, NOW_MS)).toMatchObject({ stage: "member", atRisk: false })
    expect(playerStanding(chain({ row: { participant: participant({ recognition: "ExternallyRecognized", attendanceHistory: worst }), tenureGames: null } }), rules!, TAKING_PART, NOW_MS)).toMatchObject({ stage: "member", atRisk: false })
  })
})
