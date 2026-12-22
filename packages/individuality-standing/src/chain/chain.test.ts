// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import { describe, expect, it, vi } from "vitest"
import { ringCollectionId, type RegisterChain } from "@parity/product-sdk-individuality"
import type { ArchivedPlayerRow, ParticipantRow, PlayerRow } from "@individuality/people-chain"
import { constantsCache } from "../constants-cache"
import { playerStanding } from "../standing"
import { pinnedBlock, type StandingClient } from "./block"
import { readChainStanding } from "./read-standing"
import { restoreMembershipTx } from "./restore-tx"
import { readMembershipRing } from "./ring"
import { readStandingConstants, readTier, standingRules } from "./rules"

const ACCOUNT = "5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty"
const KEY = `0x${"11".repeat(32)}`
const PEOPLE_RING = `0x${Array.from(ringCollectionId("people"), (byte) => byte.toString(16).padStart(2, "0")).join("")}`
const BEST = { hash: "0xbe57", number: 500, parent: "0x" }
const FINALIZED = { hash: "0xf17a", number: 497, parent: "0x" }

const participant = (overrides: Partial<ParticipantRow> = {}): ParticipantRow => ({
  score: 3,
  streak: { type: "Attended", value: 2 },
  attendance_history: 0b1111_1011,
  last_attended_game: 41,
  recognition: { type: "NotRecognized" },
  reached_personhood: false,
  has_ever_reached_personhood: false,
  ...overrides,
})

interface Fixture {
  participant?: ParticipantRow
  player?: PlayerRow
  archived?: ArchivedPlayerRow
  person?: { key?: string }
  member?: { type: string; value?: unknown }
  ringStatus?: { included?: number }
  threshold?: number
  ratio?: unknown
  kickout?: number
  specVersion?: number
  fail?: string
}

/** A papi client over fixed storage, which records the block every read was made at. */
function fakeClient(fixture: Fixture = {}) {
  const reads: { entry: string; at: unknown; keys: unknown[] }[] = []
  const constantReads: string[] = []
  const entry = (name: string, value: unknown) => ({
    getValue: vi.fn(async (...args: unknown[]) => {
      const options = args[args.length - 1] as { at?: unknown }
      reads.push({ entry: name, at: options?.at, keys: args.slice(0, -1) })
      if (fixture.fail === name) throw new Error(`${name} failed`)
      return value
    }),
  })
  const constant = (name: string, value: unknown) => async () => {
    constantReads.push(name)
    return value
  }
  const api = {
    query: {
      Score: {
        Participants: entry("Score.Participants", fixture.participant),
        PersonhoodThreshold: entry("Score.PersonhoodThreshold", fixture.threshold ?? 1),
        AbsenceGraceRatio: entry("Score.AbsenceGraceRatio", "ratio" in fixture ? fixture.ratio : "0x0506"),
      },
      Game: { Players: entry("Game.Players", fixture.player), ArchivedPlayers: entry("Game.ArchivedPlayers", fixture.archived) },
      People: { People: entry("People.People", fixture.person) },
      Members: { Members: entry("Members.Members", fixture.member), RingKeysStatus: entry("Members.RingKeysStatus", fixture.ringStatus) },
      Timestamp: { Now: entry("Timestamp.Now", 1_800_000_000_000n) },
    },
    constants: {
      Game: { NonPlayingKickoutTime: constant("Game.NonPlayingKickoutTime", fixture.kickout ?? 3_888_000) },
      System: { Version: constant("System.Version", { spec_version: fixture.specVersion ?? 3_007_000 }) },
    },
  }
  const client = {
    getUnsafeApi: () => api,
    getBestBlocks: vi.fn(async () => [BEST, FINALIZED]),
    getFinalizedBlock: vi.fn(async () => FINALIZED),
    getChainSpecData: vi.fn(async () => ({ genesisHash: "0x9e", name: "People", properties: {} })),
  }
  return { client: client as unknown as StandingClient & { getChainSpecData(): Promise<{ genesisHash: string; name: string; properties: unknown }> }, reads, constantReads, raw: client }
}

const entries = (reads: { entry: string }[]) => reads.map((read) => read.entry).sort()

describe("the block a standing is read at", () => {
  it("is the best block, the finalized one, or the one handed in", async () => {
    const { client, raw } = fakeClient()
    await expect(pinnedBlock(client, "best")).resolves.toEqual({ hash: BEST.hash, number: BEST.number })
    await expect(pinnedBlock(client, "finalized")).resolves.toEqual({ hash: FINALIZED.hash, number: FINALIZED.number })
    raw.getBestBlocks.mockClear()
    raw.getFinalizedBlock.mockClear()
    await expect(pinnedBlock(client, { hash: "0xabc", number: 9 })).resolves.toEqual({ hash: "0xabc", number: 9 })
    expect(raw.getBestBlocks).not.toHaveBeenCalled()
    expect(raw.getFinalizedBlock).not.toHaveBeenCalled()
  })
})

describe("the chain standing, read", () => {
  it("makes every read at one block: the row, both seat lists, the ring walk, the clock and the tier", async () => {
    // Given a recognised member whose key the ring root covers
    const { client, reads, raw } = fakeClient({
      participant: participant({ recognition: { type: "Recognized", value: { id: 7n, newly_recognized: false } }, reached_personhood: true, attended_games_while_recognized: 12 }),
      player: { registration: { type: "Registered" } } as PlayerRow,
      person: { key: KEY },
      member: { type: "Included", value: { ring_index: 2, ring_position: 4 } },
      ringStatus: { included: 5 },
    })

    // When
    const read = await readChainStanding(client, { account: ACCOUNT, at: "best" })

    // Then
    expect(raw.getBestBlocks).toHaveBeenCalledTimes(1)
    expect(new Set(reads.map((entry) => entry.at))).toEqual(new Set([BEST.hash]))
    expect(entries(reads)).toEqual([
      "Game.ArchivedPlayers",
      "Game.Players",
      "Members.Members",
      "Members.RingKeysStatus",
      "People.People",
      "Score.AbsenceGraceRatio",
      "Score.Participants",
      "Score.PersonhoodThreshold",
      "Timestamp.Now",
    ])
    expect(read.standing).toEqual({
      at: { hash: BEST.hash, number: BEST.number, timestampMs: 1_800_000_000_000 },
      row: {
        participant: {
          score: 3,
          streak: { tag: "Attended", count: 2 },
          attendanceHistory: 0b1111_1011,
          reachedPersonhood: true,
          hasEverReachedPersonhood: false,
          recognition: "Recognized",
          newlyRecognized: false,
          lastAttendedGame: 41,
        },
        tenureGames: 12,
      },
      seat: { list: "players", registration: "Registered" },
      ring: "included",
    })
    expect(read.tier).toEqual({ personhoodThreshold: 1, absence: { allowedMisses: 5, window: 6 } })
  })

  it("reads the row and both seat lists under the account, and the ring under the people collection", async () => {
    const { client, reads } = fakeClient({
      participant: participant({ recognition: { type: "Recognized", value: 7n }, reached_personhood: true }),
      person: { key: KEY },
      member: { type: "Onboarding" },
    })
    await readChainStanding(client, { account: ACCOUNT, at: "finalized" })
    const keysOf = (entry: string) => reads.find((read) => read.entry === entry)?.keys
    for (const entry of ["Score.Participants", "Game.Players", "Game.ArchivedPlayers"]) expect(keysOf(entry)).toEqual([{ type: "Account", value: ACCOUNT }])
    expect(keysOf("People.People")).toEqual([7n])
    expect(keysOf("Members.Members")).toEqual([PEOPLE_RING, KEY])
    expect(new Set(reads.map((entry) => entry.at))).toEqual(new Set([FINALIZED.hash]))
  })

  it("reads an archived seat with the block it was archived at", async () => {
    const { client } = fakeClient({ participant: participant(), archived: { type: "Kickable", value: { first_game: 3, archived_since: 123_456 } } })
    const { standing } = await readChainStanding(client, { account: ACCOUNT, at: "best" })
    expect(standing.seat).toEqual({ list: "archived", archivedSince: 123_456 })
    expect(standing.row?.tenureGames).toBeNull()
    expect(standing.ring).toBeNull()
  })

  it("reads an alias seat nobody can kick out, a seat in neither list, and a seat on the older runtime's row", async () => {
    const unkickable = fakeClient({ archived: { type: "Unkickable", value: { first_game: 3 } } })
    expect((await readChainStanding(unkickable.client, { account: ACCOUNT, at: "best" })).standing.seat).toEqual({ list: "archived", archivedSince: null })
    const none = await readChainStanding(fakeClient().client, { account: ACCOUNT, at: "best" })
    expect(none.standing).toMatchObject({ row: null, seat: { list: "none" }, ring: null })
    const older = fakeClient({ player: { registered: false } as PlayerRow })
    expect((await readChainStanding(older.client, { account: ACCOUNT, at: "best" })).standing.seat).toEqual({ list: "players", registration: "NotRegistered" })
  })

  it("asks the ring nothing for a row with no personal id to walk from", async () => {
    for (const recognition of [{ type: "NotRecognized" }, { type: "Suspended", value: 7n }, { type: "ExternallyRecognized" }] as ParticipantRow["recognition"][]) {
      const { client, reads } = fakeClient({ participant: participant({ recognition }), member: { type: "Suspended" } })
      const { standing } = await readChainStanding(client, { account: ACCOUNT, at: "best" })
      expect(standing.ring).toBeNull()
      expect(entries(reads)).not.toContain("Members.Members")
    }
  })

  it("asks the ring about the person's own key when handed one, whatever the row, and nothing when told to skip", async () => {
    const own = fakeClient({ participant: participant(), player: { registration: { type: "NotRegistered" } } as PlayerRow, member: { type: "Suspended" } })
    const read = await readChainStanding(own.client, { account: ACCOUNT, at: "best", ring: { key: KEY } })
    expect(read.standing.ring).toBe("suspended")
    expect(entries(own.reads)).not.toContain("People.People")
    // a kicked-out member playing again as a candidate stays removed
    expect(playerStanding(read.standing, standingRules(read.tier, null, null), { state: "taking-part", game: "none" }, 0)).toEqual({ stage: "removed" })

    const skipped = fakeClient({ participant: participant({ recognition: { type: "Recognized", value: 7n } }), person: { key: KEY }, member: { type: "Suspended" } })
    expect((await readChainStanding(skipped.client, { account: ACCOUNT, at: "best", ring: "skip" })).standing.ring).toBeNull()
    expect(entries(skipped.reads)).not.toContain("Members.Members")
  })

  it("rejects when any read fails: a standing is whole or not at all", async () => {
    for (const fail of ["Score.Participants", "Game.ArchivedPlayers", "Timestamp.Now", "Score.AbsenceGraceRatio"]) {
      await expect(readChainStanding(fakeClient({ fail }).client, { account: ACCOUNT, at: "best" })).rejects.toThrow(`${fail} failed`)
    }
  })
})

describe("the Membership ring, read", () => {
  const at = { hash: BEST.hash }
  const ring = (fixture: Fixture, by: { key: string } | { personId: bigint } = { personId: 7n }) => readMembershipRing(fakeClient(fixture).client, by, at)

  it("reads a key as included only once the ring root covers its position", async () => {
    const member = { type: "Included", value: { ring_index: 2, ring_position: 4 } }
    await expect(ring({ person: { key: KEY }, member, ringStatus: { included: 5 } })).resolves.toBe("included")
    await expect(ring({ person: { key: KEY }, member, ringStatus: { included: 4 } })).resolves.toBe("onboarding")
    await expect(ring({ person: { key: KEY }, member, ringStatus: {} })).resolves.toBe("onboarding")
    await expect(ring({ person: { key: KEY }, member })).resolves.toBe("onboarding")
  })

  it("reads the ring index of the key's own ring", async () => {
    const { client, reads } = fakeClient({ member: { type: "Included", value: { ring_index: 2, ring_position: 0 } }, ringStatus: { included: 1 } })
    await readMembershipRing(client, { key: KEY }, at)
    expect(reads.find((read) => read.entry === "Members.RingKeysStatus")?.keys).toEqual([PEOPLE_RING, 2])
  })

  it("reads a queued key, a suspended one, and one the ring does not hold", async () => {
    await expect(ring({ person: { key: KEY }, member: { type: "Onboarding" } })).resolves.toBe("onboarding")
    await expect(ring({ person: { key: KEY }, member: { type: "Suspended" } })).resolves.toBe("suspended")
    await expect(ring({ person: { key: KEY } })).resolves.toBe("absent")
    await expect(ring({ member: { type: "Suspended" } })).resolves.toBe("absent")
    await expect(ring({ person: {} })).resolves.toBe("absent")
  })

  it("refuses a position this build does not know", async () => {
    await expect(ring({ member: { type: "Retired" } }, { key: KEY })).rejects.toThrow("Retired")
  })
})

describe("the rules, read", () => {
  it("reads the tier at the block handed in", async () => {
    const { client, reads } = fakeClient({ threshold: 15, ratio: "0x0102" })
    await expect(readTier(client, { hash: "0xabc" })).resolves.toEqual({ personhoodThreshold: 15, absence: { allowedMisses: 1, window: 2 } })
    expect(reads.map((read) => read.at)).toEqual(["0xabc", "0xabc"])
  })

  it("reads a ratio of (0, 0) as the pallet does: no grace", async () => {
    await expect(readTier(fakeClient({ ratio: "0x0000" }).client, BEST)).resolves.toEqual({ personhoodThreshold: 1, absence: { allowedMisses: 0, window: 0 } })
  })

  it("reads the ratio as bytes or a pair too, and refuses any other shape", async () => {
    await expect(readTier(fakeClient({ ratio: new Uint8Array([5, 6]) }).client, BEST)).resolves.toMatchObject({ absence: { allowedMisses: 5, window: 6 } })
    await expect(readTier(fakeClient({ ratio: [4, 5] }).client, BEST)).resolves.toMatchObject({ absence: { allowedMisses: 4, window: 5 } })
    await expect(readTier(fakeClient({ ratio: { asHex: () => "0x0304" } }).client, BEST)).resolves.toMatchObject({ absence: { allowedMisses: 3, window: 4 } })
    await expect(readTier(fakeClient({ ratio: undefined }).client, BEST)).rejects.toThrow("AbsenceGraceRatio")
    await expect(readTier(fakeClient({ ratio: "0x0606" }).client, BEST)).rejects.toThrow()
  })

  it("reads the kickout delay once per chain and spec_version", async () => {
    const cache = constantsCache()
    const first = fakeClient({ kickout: 1_000 })
    await expect(readStandingConstants(first.client, cache)).resolves.toEqual({ kickoutDelayBlocks: 1_000 })
    expect(cache.snapshot()).toEqual({ genesis: "0x9e", specVersion: 3_007_000, constants: { kickoutDelayBlocks: 1_000 } })

    const again = fakeClient({ kickout: 2_000 })
    await expect(readStandingConstants(again.client, cache)).resolves.toEqual({ kickoutDelayBlocks: 1_000 })
    expect(again.constantReads).toEqual(["System.Version"])

    const upgraded = fakeClient({ kickout: 2_000, specVersion: 3_008_000 })
    await expect(readStandingConstants(upgraded.client, cache)).resolves.toEqual({ kickoutDelayBlocks: 2_000 })
    expect(upgraded.constantReads).toEqual(["System.Version", "Game.NonPlayingKickoutTime"])
    expect(cache.snapshot()?.specVersion).toBe(3_008_000)
  })

  it("reads the constant every time without a cache", async () => {
    const { client, constantReads } = fakeClient()
    await readStandingConstants(client)
    await readStandingConstants(client)
    expect(constantReads.filter((name) => name === "Game.NonPlayingKickoutTime")).toHaveLength(2)
  })

  it("puts a read's tier, the constants and the block time together", () => {
    const tier = { personhoodThreshold: 1, absence: { allowedMisses: 5, window: 6 } }
    expect(standingRules(tier, { kickoutDelayBlocks: 9 }, 2_000)).toEqual({ ...tier, kickoutDelayBlocks: 9, blockTimeMs: 2_000 })
    expect(standingRules(tier, null, null)).toEqual({ ...tier, kickoutDelayBlocks: null, blockTimeMs: null })
  })
})

describe("the restore transaction", () => {
  it("is Score.register with no key, which a Suspended participant must not send", () => {
    const register = vi.fn((args: { key?: [string, string] }) => ({ call: "Score.register", args }))
    const chain: RegisterChain<ReturnType<typeof register>> = { individuality: { tx: { Score: { register } } } }
    const tx = restoreMembershipTx(chain)
    expect(register).toHaveBeenCalledTimes(1)
    expect(tx.args.key).toBeUndefined()
    expect("key" in tx.args).toBe(false)
  })
})
