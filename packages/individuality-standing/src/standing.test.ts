// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import { describe, expect, it } from "vitest"
import type { SeatPath } from "@parity/product-sdk-individuality"
import type { Participation } from "@individuality/shared-records"
import { AT, CHOICES, chain, graceOf, NOW_MS, PLAYERS, rowsFor, RULE_SETS, TAKING_PART } from "./fixtures.test-support"
import { holdsMembership, playerStanding, type ChainSeat, type ChainStanding, type PlayerStanding, type Seat, type StandingRules } from "./standing"

const PLAYING = { seat: "playing" } as const

interface StageRow {
  name: string
  chain: ChainStanding | undefined
  rules?: StandingRules | null
  expected: PlayerStanding
}

/** One row per stage, at a seat that takes part. */
function stageRows(rules: StandingRules): StageRow[] {
  const rows = rowsFor(rules)
  const threshold = rules.personhoodThreshold
  const { window } = graceOf(rules)
  const recent = (history: number) => ({ history, window })
  return [
    { name: "unread", chain: undefined, expected: { stage: "unknown" } },
    { name: "no row, the ring never asked", chain: chain(), expected: { stage: "new" } },
    { name: "no row, the key not in the ring", chain: chain({ ring: "absent" }), expected: { stage: "new" } },
    { name: "no row, the key suspended", chain: chain({ ring: "suspended" }), expected: { stage: "removed" } },
    { name: "no row, removed on Humanity's record", chain: chain({ removedOnRecord: true }), expected: { stage: "removed" } },
    {
      name: "no row, the key included: a member by another road",
      chain: chain({ ring: "included", seat: { list: "none" } }),
      expected: { stage: "member", origin: "other", atRisk: false, tenureGames: null, recent: null, seat: "none" },
    },
    {
      name: "no row, the key queued: finishing by another road",
      chain: chain({ ring: "onboarding", seat: { list: "none" } }),
      expected: { stage: "finishing", step: "ring", reachedPersonhood: false, atRisk: false, tenureGames: null, seat: "none" },
    },
    {
      name: "a candidate one game short",
      chain: chain({ row: rows.candidate }),
      expected: { stage: "candidate", gamesToMembership: 1, progress: { score: threshold - 1, threshold }, ...PLAYING },
    },
    {
      name: "a candidate, the rules unread",
      chain: chain({ row: rows.candidate }),
      rules: null,
      expected: { stage: "candidate", gamesToMembership: null, progress: null, ...PLAYING },
    },
    {
      name: "a candidate again after a kickout, the own key suspended: still removed",
      chain: chain({ row: rows.candidate, ring: "suspended" }),
      expected: { stage: "removed" },
    },
    {
      name: "a candidate whose record says removed: still removed",
      chain: chain({ row: rows.qualified, removedOnRecord: true }),
      expected: { stage: "removed" },
    },
    {
      name: "at the threshold without the flag: the register passes",
      chain: chain({ row: rows.atThreshold }),
      expected: { stage: "finishing", step: "register", reachedPersonhood: false, atRisk: false, tenureGames: null, ...PLAYING },
    },
    {
      name: "qualified by the chain's flag",
      chain: chain({ row: rows.qualified }),
      expected: { stage: "finishing", step: "register", reachedPersonhood: true, atRisk: false, tenureGames: null, ...PLAYING },
    },
    {
      name: "qualified by the flag, the rules unread",
      chain: chain({ row: rows.qualified }),
      rules: null,
      expected: { stage: "finishing", step: "register", reachedPersonhood: true, atRisk: false, tenureGames: null, ...PLAYING },
    },
    {
      name: "at the threshold without the flag, the rules unread: nothing says they are ready",
      chain: chain({ row: rows.atThreshold }),
      rules: null,
      expected: { stage: "candidate", gamesToMembership: null, progress: null, ...PLAYING },
    },
    {
      name: "recognised, the key still queued",
      chain: chain({ row: rows.member, ring: "onboarding" }),
      expected: { stage: "finishing", step: "ring", reachedPersonhood: true, atRisk: false, tenureGames: 12, ...PLAYING },
    },
    {
      name: "recognised, the ring without the key yet",
      chain: chain({ row: rows.member, ring: "absent" }),
      expected: { stage: "finishing", step: "ring", reachedPersonhood: true, atRisk: false, tenureGames: 12, ...PLAYING },
    },
    {
      name: "a member, the key included",
      chain: chain({ row: rows.member, ring: "included" }),
      expected: { stage: "member", origin: "games", atRisk: false, tenureGames: 12, recent: recent(0xff), ...PLAYING },
    },
    {
      name: "a member, the ring never asked",
      chain: chain({ row: rows.member }),
      expected: { stage: "member", origin: "games", atRisk: false, tenureGames: 12, recent: recent(0xff), ...PLAYING },
    },
    {
      name: "a member at risk",
      chain: chain({ row: rows.memberAtRisk, ring: "included" }),
      expected: { stage: "member", origin: "games", atRisk: true, tenureGames: 12, recent: recent(rows.memberAtRisk.participant.attendanceHistory), ...PLAYING },
    },
    {
      name: "a member, the rules unread: no verdict on the risk",
      chain: chain({ row: rows.memberAtRisk }),
      rules: null,
      expected: { stage: "member", origin: "games", atRisk: null, tenureGames: 12, recent: null, ...PLAYING },
    },
    {
      name: "a member, the grace ratio not set yet: no verdict on the risk",
      chain: chain({ row: rows.memberAtRisk }),
      rules: { ...rules, absence: null },
      expected: { stage: "member", origin: "games", atRisk: null, tenureGames: 12, recent: null, ...PLAYING },
    },
    {
      name: "a member recognised by another road, with a row",
      chain: chain({ row: rows.external }),
      expected: { stage: "member", origin: "other", atRisk: false, tenureGames: null, recent: recent(0xff), ...PLAYING },
    },
    {
      name: "a candidate row, the own key included: a member by another road",
      chain: chain({ row: rows.candidate, ring: "included" }),
      expected: { stage: "member", origin: "other", atRisk: false, tenureGames: null, recent: null, ...PLAYING },
    },
    {
      name: "suspended, the restore ready straight away",
      chain: chain({ row: rows.suspendedReady }),
      expected: { stage: "suspended", cause: "missed-games", restore: "ready", tenureGames: 12, ...PLAYING },
    },
    {
      name: "suspended, games to play first",
      chain: chain({ row: rows.suspendedPlay }),
      expected: { stage: "suspended", cause: "missed-games", restore: "play", tenureGames: 12, ...PLAYING },
    },
    {
      name: "suspended, the rules unread",
      chain: chain({ row: rows.suspendedPlay }),
      rules: null,
      expected: { stage: "suspended", cause: "missed-games", restore: null, tenureGames: 12, ...PLAYING },
    },
    {
      name: "recognised by the score, the key suspended by another road",
      chain: chain({ row: rows.member, ring: "suspended" }),
      expected: { stage: "suspended", cause: "administrative", restore: null, tenureGames: 12, ...PLAYING },
    },
  ]
}

interface SeatRow {
  name: string
  seat: ChainSeat | undefined
  choice: Participation
  rules?: StandingRules | null
  nowMs?: number
  seatPath?: SeatPath | null
  expected: Seat
}

function seatRows(rules: StandingRules): SeatRow[] {
  const delay = rules.kickoutDelayBlocks!
  const blockTimeMs = rules.blockTimeMs!
  const players = (registration: "NotRegistered" | "Registered" | "Unregistered"): ChainSeat => ({ list: "players", registration })
  const archived = (archivedSince: number | null): ChainSeat => ({ list: "archived", archivedSince })
  const sittingOut = (why: Extract<Seat, { seat: "sitting-out" }>["why"], held = false): Seat => ({ seat: "sitting-out", why, held })
  /** Archived ten blocks ago: the whole delay but ten blocks still ahead. */
  const recently = AT.number - 10
  const ahead = { afterBlock: recently + delay, aroundMs: NOW_MS + (delay - 10 + 1) * blockTimeMs }
  /** Archived exactly the delay ago: this block is the last the chain refuses a kickout in. */
  const onTheEdge = AT.number - delay
  const edge = { afterBlock: AT.number, aroundMs: NOW_MS + blockTimeMs }
  return [
    { name: "not read", seat: undefined, choice: TAKING_PART, expected: { seat: "unread" } },
    { name: "in neither list", seat: { list: "none" }, choice: TAKING_PART, expected: { seat: "none" } },

    { name: "seated, taking part", seat: players("NotRegistered"), choice: TAKING_PART, expected: { seat: "playing" } },
    { name: "seated and registered, taking part", seat: players("Registered"), choice: TAKING_PART, expected: { seat: "playing" } },
    { name: "seated, left this game", seat: players("Unregistered"), choice: TAKING_PART, expected: sittingOut("unregistered") },
    { name: "seated, no choice on record: taking part (the owner's call of 22 Dec)", seat: players("NotRegistered"), choice: { state: "new" }, expected: { seat: "playing" } },
    { name: "seated, the choice unread: sitting out, never taking part", seat: players("NotRegistered"), choice: { state: "unknown" }, expected: sittingOut("choice-unread") },
    { name: "registered for this game with no choice on record: playing it", seat: players("Registered"), choice: { state: "new" }, expected: { seat: "playing" } },
    { name: "registered for this game, the choice unread: playing it", seat: players("Registered"), choice: { state: "unknown" }, expected: { seat: "playing" } },
    { name: "left this game, no choice on record", seat: players("Unregistered"), choice: { state: "new" }, expected: sittingOut("unregistered") },
    { name: "opted out", seat: players("NotRegistered"), choice: { state: "opted-out" }, expected: sittingOut("opted-out") },
    { name: "opted out, the chain still holding them", seat: players("Registered"), choice: { state: "opted-out-held" }, expected: sittingOut("opted-out", true) },
    { name: "opted out, the choice older than the registration", seat: players("Registered"), choice: { state: "opted-out" }, expected: sittingOut("opted-out", true) },
    { name: "opted out and unregistered: they left the game", seat: players("Unregistered"), choice: { state: "opted-out" }, expected: sittingOut("unregistered") },
    { name: "skipping and unregistered: they left the game", seat: players("Unregistered"), choice: { state: "skipping" }, expected: sittingOut("unregistered") },
    { name: "skipping", seat: players("NotRegistered"), choice: { state: "skipping" }, expected: sittingOut("skipping") },
    { name: "skipping, the chain still holding them", seat: players("Registered"), choice: { state: "skipping-held" }, expected: sittingOut("skipping", true) },

    { name: "archived, the delay ahead", seat: archived(recently), choice: TAKING_PART, expected: { seat: "out", deadline: ahead, comeBack: null } },
    { name: "archived, whatever the choice", seat: archived(recently), choice: { state: "opted-out" }, expected: { seat: "out", deadline: ahead, comeBack: null } },
    { name: "archived, the free seat open", seat: archived(recently), choice: TAKING_PART, seatPath: "free", expected: { seat: "out", deadline: ahead, comeBack: "open" } },
    { name: "archived, a returning seat open", seat: archived(recently), choice: TAKING_PART, seatPath: "returning", expected: { seat: "out", deadline: ahead, comeBack: "open" } },
    // every route the SDK names is a way back, a deposit included, and so is one it cannot fund yet
    ...(["deposit", "unfunded"] as const).map((seatPath): SeatRow => ({
      name: `archived, the seat path ${seatPath}: a way back`,
      seat: archived(recently),
      choice: TAKING_PART,
      seatPath,
      expected: { seat: "out", deadline: ahead, comeBack: "open" },
    })),
    { name: "archived, the seat path ineligible: no way back on this account", seat: archived(recently), choice: TAKING_PART, seatPath: "ineligible", expected: { seat: "out", deadline: ahead, comeBack: "closed" } },
    { name: "archived, the last block a kickout is refused in", seat: archived(onTheEdge), choice: TAKING_PART, expected: { seat: "out", deadline: edge, comeBack: null } },
    {
      name: "archived, one block time later: removable without a new read",
      seat: archived(onTheEdge),
      choice: TAKING_PART,
      nowMs: NOW_MS + blockTimeMs,
      expected: { seat: "removable", deadline: edge, comeBack: null },
    },
    {
      name: "archived past the delay at the read",
      seat: archived(onTheEdge - 1),
      choice: TAKING_PART,
      seatPath: "ineligible",
      expected: { seat: "removable", deadline: { afterBlock: AT.number - 1, aroundMs: NOW_MS }, comeBack: "closed" },
    },
    {
      name: "archived, no block time: a block but no date, and the clock turns nothing",
      seat: archived(onTheEdge),
      choice: TAKING_PART,
      rules: { ...rules, blockTimeMs: null },
      nowMs: NOW_MS + 365 * 86_400_000,
      expected: { seat: "out", deadline: { afterBlock: AT.number, aroundMs: null }, comeBack: null },
    },
    { name: "archived, the constant unread", seat: archived(recently), choice: TAKING_PART, rules: { ...rules, kickoutDelayBlocks: null }, expected: { seat: "out", deadline: null, comeBack: null } },
    { name: "archived, the rules unread", seat: archived(onTheEdge - 1), choice: TAKING_PART, rules: null, expected: { seat: "out", deadline: null, comeBack: null } },
    { name: "an alias seat nobody can kick out", seat: archived(null), choice: TAKING_PART, expected: { seat: "out", deadline: null, comeBack: null } },
  ]
}

const seatPart = (standing: PlayerStanding) => {
  if (!("seat" in standing)) return null
  const { seat } = standing
  return { seat, ...("why" in standing ? { why: standing.why, held: standing.held } : {}), ...("deadline" in standing ? { deadline: standing.deadline, comeBack: standing.comeBack } : {}) }
}

const SEAT_KEYS = new Set(["seat", "why", "held", "deadline", "comeBack"])
const stagePart = (standing: PlayerStanding) => Object.fromEntries(Object.entries(standing).filter(([key]) => !SEAT_KEYS.has(key)))

describe.each(Object.entries(RULE_SETS))("a player's standing on the %s rules", (_, rules: StandingRules) => {
  it.each(stageRows(rules))("stage: $name", (row) => {
    expect(playerStanding(row.chain, row.rules === undefined ? rules : row.rules, TAKING_PART, NOW_MS)).toEqual(row.expected)
  })

  it.each(seatRows(rules))("seat: $name", (row) => {
    const standing = playerStanding(
      chain({ row: rowsFor(rules).candidate, seat: row.seat, seatPath: row.seatPath }),
      row.rules === undefined ? rules : row.rules,
      row.choice,
      row.nowMs ?? NOW_MS,
    )
    expect(seatPart(standing)).toEqual(row.expected)
  })

  it("derives the seat the same way at every stage, and the stage the same way at every seat and choice", () => {
    const seated = stageRows(rules).filter((row) => row.chain !== undefined && "seat" in row.expected)
    expect(seated.map((row) => row.expected.stage)).toEqual(expect.arrayContaining(["candidate", "finishing", "member", "suspended"]))
    const seats = [...new Map(seatRows(rules).map((row) => [JSON.stringify([row.seat, row.seatPath, row.rules, row.nowMs]), row])).values()]
    for (const stage of seated) {
      for (const seat of seats) {
        if (seat.rules !== undefined) continue
        for (const choice of CHOICES) {
          const inputs = { seat: seat.seat, seatPath: seat.seatPath }
          const rowRules = stage.rules === undefined ? rules : stage.rules
          const standing = playerStanding({ ...stage.chain!, ...inputs }, rowRules, choice, seat.nowMs ?? NOW_MS)
          const candidate = playerStanding(chain({ row: rowsFor(rules).candidate, ...inputs }), rowRules, choice, seat.nowMs ?? NOW_MS)
          expect(seatPart(standing), `${stage.name} / ${seat.name} / ${choice.state}`).toEqual(seatPart(candidate))
          // the one exception: a parked suspended member restores only by playing (`parked` in ./standing.ts)
          const parked = stage.expected.stage === "suspended" && stage.expected.cause === "missed-games" && seat.seat?.list === "archived" ? { restore: "play" } : {}
          expect(stagePart(standing), `${stage.name} / ${seat.name} / ${choice.state}`).toEqual({ ...stagePart(stage.expected), ...parked })
        }
      }
    }
  })

  it("never reads an unread choice as taking part while the chain holds no registration, and reads a seat with no choice as taking part", () => {
    const of = (choice: Participation) => seatPart(playerStanding(chain({ row: rowsFor(rules).member, seat: PLAYERS }), rules, choice, NOW_MS))?.seat
    expect(of({ state: "unknown" })).toBe("sitting-out")
    expect(of({ state: "new" })).toBe("playing")
  })

  it("reads a parked suspended member's restore as play, whatever the row says: ready while parked is unreachable on the runtime", () => {
    const rows = rowsFor(rules)
    for (const seat of [{ list: "archived", archivedSince: AT.number - 10 }, { list: "archived", archivedSince: AT.number - rules.kickoutDelayBlocks! - 10 }] as ChainSeat[]) {
      expect(playerStanding(chain({ row: rows.suspendedReady, seat }), rules, TAKING_PART, NOW_MS)).toMatchObject({ stage: "suspended", restore: "play" })
    }
    expect(playerStanding(chain({ row: rows.suspendedReady }), rules, TAKING_PART, NOW_MS)).toMatchObject({ stage: "suspended", seat: "playing", restore: "ready" })
  })

  it("projects the risk for an archived member, whose history a new sign-up keeps", () => {
    const rows = rowsFor(rules)
    const archived: ChainSeat = { list: "archived", archivedSince: AT.number - 10 }
    expect(playerStanding(chain({ row: rows.memberAtRisk, seat: archived }), rules, TAKING_PART, NOW_MS)).toMatchObject({ stage: "member", seat: "out", atRisk: true })
    expect(playerStanding(chain({ row: rows.member, seat: archived }), rules, TAKING_PART, NOW_MS)).toMatchObject({ stage: "member", seat: "out", atRisk: false })
  })

  it("holds Membership for a member and for one whose key waits on the ring, at any seat", () => {
    const rows = rowsFor(rules)
    const archived: ChainSeat = { list: "archived", archivedSince: AT.number - 10 }
    const of = (overrides: Partial<ChainStanding>) => holdsMembership(playerStanding(chain(overrides), rules, TAKING_PART, NOW_MS))
    expect(of({ row: rows.member, seat: archived })).toBe(true)
    expect(of({ row: rows.member, ring: "onboarding" })).toBe(true)
    expect(of({ row: rows.qualified })).toBe(false)
    expect(of({ row: rows.suspendedReady })).toBe(false)
    expect(of({ row: rows.candidate, ring: "suspended" })).toBe(false)
  })
})
