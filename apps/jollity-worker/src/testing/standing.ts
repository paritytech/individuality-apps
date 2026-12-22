// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Every situation a player can stand in, for the tests and for the preview
 * of the chat's words (./standing-preview.ts): built from the fixtures of
 * @individuality/standing, so a situation here is one `playerStanding` can
 * really return, under rules the chain can really hold.
 */
import { derivePersonhoodState } from "@parity/product-sdk-individuality"
import { playerStanding, type ChainStanding, type PlayerStanding, type StandingRules } from "@individuality/standing"
import type { Participation } from "@individuality/shared-records"
import { AT, NOW_MS, PLAYERS, RULE_SETS, TAKING_PART, chain, rowsFor } from "../../../../packages/individuality-standing/src/fixtures.test-support"
import type { StandingRead } from "../chain"

export { AT, NOW_MS, RULE_SETS, TAKING_PART }

/** The genesis the situations are read on. */
export const GENESIS = "0x91b171bb158e2d3848fa23a9f1c25182fb8e20313b2c1eb49219da7a70ce90c3"

/** The rules the situations are built from: the tier both live networks run. */
export const RULES: StandingRules = RULE_SETS.lenient

const rows = rowsFor(RULES)
/** Archived a while ago, well inside the kickout delay. */
const OUT = { list: "archived" as const, archivedSince: AT.number - 1_000 }
/** Archived for longer than the kickout delay. */
const REMOVABLE = { list: "archived" as const, archivedSince: AT.number - RULE_SETS.lenient.kickoutDelayBlocks - 10 }

/** What the chain holds in each situation, by name. */
export const SITUATIONS = {
  new: chain({ row: null, seat: { list: "none" } }),
  candidate: chain({ row: rows.candidate }),
  "candidate, out of the games": chain({ row: rows.candidate, seat: OUT }),
  "finishing, about to register": chain({ row: rows.qualified }),
  "finishing, waiting on the ring": chain({ row: rows.member, ring: "onboarding" }),
  member: chain({ row: rows.member, ring: "included" }),
  "member, at risk": chain({ row: rows.memberAtRisk, ring: "included" }),
  "member, out of the games": chain({ row: rows.member, ring: "included", seat: OUT }),
  "member, out of the games, no date": chain({ row: rows.member, ring: "included", seat: { list: "archived", archivedSince: null } }),
  "member, can be removed": chain({ row: rows.member, ring: "included", seat: REMOVABLE }),
  "suspended, needs games": chain({ row: rows.suspendedPlay }),
  "suspended, restore ready": chain({ row: rows.suspendedReady }),
  /** Suspended with a qualifying row and parked: unreachable on the runtime, so it reads restore "play" (the standing's `parked`). */
  "suspended, parked": chain({ row: rows.suspendedReady, seat: OUT }),
  "suspended by another road": chain({ row: rows.member, ring: "suspended" }),
  removed: chain({ row: null, seat: { list: "none" }, removedOnRecord: true }),
} satisfies Record<string, ChainStanding>

export type Situation = keyof typeof SITUATIONS

/** Where the player stands in a situation, for a choice (taking part unless said). */
export function standingIn(situation: Situation, choice: Participation = TAKING_PART, rules: StandingRules | null = RULES): PlayerStanding {
  return playerStanding(SITUATIONS[situation], rules, choice, NOW_MS)
}

/** The situation as chain.ts reads it, for a test that fakes the read. `member` is the SDK's own rule there. */
export function standingRead(situation: Situation, overrides: Partial<StandingRead> = {}): StandingRead {
  const held = SITUATIONS[situation]
  const state = held.row
    ? derivePersonhoodState({
        isLitePerson: false,
        participant: held.row.participant,
        personhoodThreshold: RULES.personhoodThreshold,
        policy: RULES.absence ?? { allowedMisses: 0, window: 0 },
      })
    : null
  return {
    genesis: GENESIS,
    chain: held,
    rules: RULES,
    member: state?.tag === "Member" || state?.tag === "Caution" || state?.tag === "MembershipReady",
    gamesToMembership: state?.tag === "Candidate" && state.gamesRemaining > 0 ? state.gamesRemaining : null,
    ...overrides,
  }
}

/** A seat in `Game.Players`, for a test that moves a situation's seat. */
export { PLAYERS }
