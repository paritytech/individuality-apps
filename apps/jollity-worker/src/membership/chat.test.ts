// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import { describe, expect, it } from "vitest"
import { playerStanding, type ChainStanding } from "@individuality/standing"
import { ACTION_OPEN_HUMANITY } from "../card"
import { AT, GENESIS, NOW_MS, RULES, SITUATIONS, TAKING_PART, type Situation } from "../testing/standing"
import {
  MEMBERSHIP_COPY,
  blockBefore,
  emptyMembershipRecord,
  foldMembership,
  membershipLineOf,
  membershipTree,
  removedBefore,
  sanitizeMembershipRecord,
  type MembershipRecord,
} from "./chat"

interface Seen {
  claimable?: boolean
  genesis?: string
  /** The rules of the read; null for a read whose rules are still unread. */
  rules?: typeof RULES | null
  chain?: ChainStanding
}

/** One tick: the fold. Returns the record and the kinds posted. */
function tick(record: MembershipRecord, situation: Situation, seen: Seen = {}) {
  const chain = seen.chain ?? SITUATIONS[situation]
  const standing = playerStanding(chain, seen.rules === undefined ? RULES : seen.rules, TAKING_PART, NOW_MS)
  const { record: next, owed } = foldMembership(record, {
    genesis: seen.genesis ?? GENESIS,
    standing,
    claimable: seen.claimable === true,
    block: { number: chain.at.number, timestampMs: chain.at.timestampMs },
    history: chain.row?.participant.attendanceHistory ?? null,
  })
  return { record: next, posted: owed.map(({ kind }) => kind), lines: owed.map(({ line }) => line) }
}

/** A record that has met the player as a member in good standing, so what follows is a change. */
const metAsMember = () => tick(emptyMembershipRecord(), "member").record

describe("membership news", () => {
  it("congratulates a new member once, with the claim button while the name is numbered", () => {
    const first = tick(emptyMembershipRecord(), "candidate")
    expect(first.posted).toEqual([])
    const promoted = tick(first.record, "member", { claimable: true })
    expect(promoted.posted).toEqual(["membership"])
    expect(promoted.lines[0]).toEqual(MEMBERSHIP_COPY.member(true))
    expect(promoted.lines[0]?.claim).toBe(true)
    // the button settled the claim, and nothing repeats
    expect(tick(promoted.record, "member", { claimable: true }).posted).toEqual([])
  })

  it("waits for the ring before it congratulates: a candidate about to register, and a key in the queue, are no member yet", () => {
    const candidate = tick(emptyMembershipRecord(), "candidate").record
    const registering = tick(candidate, "finishing, about to register")
    expect(registering.posted).toEqual([])
    expect(tick(registering.record, "member").posted).toEqual(["membership"])
  })

  it("says nothing stale to a standing member on first boot, but still owes the username claim", () => {
    expect(tick(emptyMembershipRecord(), "member").posted).toEqual([])
    const claimable = tick(emptyMembershipRecord(), "member", { claimable: true })
    expect(claimable.posted).toEqual(["claim"])
    expect(tick(claimable.record, "member", { claimable: true }).posted).toEqual([])
  })

  it("says a suspension once per suspension, and announces the return instead of a second congratulation", () => {
    const record = metAsMember()
    const suspended = tick(record, "suspended, needs games")
    expect(suspended.posted).toEqual(["suspended"])
    expect(suspended.lines[0]?.text).toBe("Your Membership is suspended. Play games to rebuild your score and it comes back.")
    expect(tick(suspended.record, "suspended, needs games").posted).toEqual([])
    const back = tick(suspended.record, "member")
    expect(back.posted).toEqual(["restored"])
    expect(back.lines[0]?.text).toBe("Your Membership is back.")
    expect(tick(back.record, "member").posted).toEqual([])
    // a second episode is told again
    const again = tick(back.record, "suspended, needs games")
    expect(again.posted).toEqual(["suspended"])
    expect(tick(again.record, "member").posted).toEqual(["restored"])
    expect(record.announced).toContain("membership")
  })

  it("says nothing to someone first met while suspended (the baseline speaks only of out and removable), and tells one suspended since", () => {
    const met = tick(emptyMembershipRecord(), "suspended, needs games")
    expect(met.posted).toEqual([])
    expect(met.record.announced).toContain("suspended")
    expect(tick(met.record, "suspended, needs games").posted).toEqual([])
    expect(tick(metAsMember(), "suspended, needs games").posted).toEqual(["suspended"])
  })

  it("says a restore is ready once, and opens Humanity for it, which alone may sign for the person", () => {
    const suspended = tick(metAsMember(), "suspended, needs games").record
    const ready = tick(suspended, "suspended, restore ready")
    expect(ready.posted).toEqual(["restore-ready"])
    expect(ready.lines[0]).toEqual({ text: "Your Membership is ready to come back. Open Humanity to restore it.", status: "suspended", humanity: true })
    expect(tick(ready.record, "suspended, restore ready").posted).toEqual([])
    // suspended and ready in one step says both, the suspension first
    expect(tick(metAsMember(), "suspended, restore ready").posted).toEqual(["suspended", "restore-ready"])
  })

  it("says nothing of a restore to a parked suspended member, whose restore reads play: ready while parked is unreachable", () => {
    const suspended = tick(metAsMember(), "suspended, needs games").record
    expect(tick(suspended, "suspended, parked").posted).toEqual([])
  })

  it("draws Open Humanity under the restore line, and reads it back from a posted payload", () => {
    const line = MEMBERSHIP_COPY.restoreReady
    expect(JSON.stringify(membershipTree(line))).toContain(ACTION_OPEN_HUMANITY)
    expect(JSON.stringify(membershipTree(line))).toContain("Open Humanity")
    expect(membershipLineOf(JSON.parse(JSON.stringify(line)))).toEqual(line)
    expect(JSON.stringify(membershipTree(MEMBERSHIP_COPY.suspended))).not.toContain(ACTION_OPEN_HUMANITY)
  })

  it("says the Membership is back only once the member is one again, not while the key still waits on the ring", () => {
    const suspended = tick(metAsMember(), "suspended, restore ready").record
    const queued = tick(suspended, "finishing, waiting on the ring")
    expect(queued.posted).toEqual([])
    expect(tick(queued.record, "finishing, waiting on the ring").posted).toEqual([])
    expect(tick(queued.record, "member").posted).toEqual(["restored"])
  })

  it("does not tell a member suspended by another road to play games", () => {
    const suspended = tick(metAsMember(), "suspended by another road")
    expect(suspended.lines.map(({ text }) => text)).toEqual(["Your Membership is suspended."])
  })

  it("warns a member once when the next miss suspends them, and again the next time it comes to that", () => {
    const atRisk = tick(metAsMember(), "member, at risk")
    expect(atRisk.posted).toEqual(["at-risk"])
    expect(atRisk.lines[0]?.text).toBe("Your Membership is at risk. Play the next game to keep it.")
    expect(tick(atRisk.record, "member, at risk").posted).toEqual([])
    const safe = tick(atRisk.record, "member")
    expect(safe.posted).toEqual([])
    expect(tick(safe.record, "member, at risk").posted).toEqual(["at-risk"])
  })

  it("does not warn again when only the tier moved, with no game recorded since the warning", () => {
    const atRisk = tick(metAsMember(), "member, at risk").record
    const relaxed = { ...RULES, absence: { allowedMisses: 7, window: 8 } }
    const eased = tick(atRisk, "member, at risk", { rules: relaxed })
    expect(playerStanding(SITUATIONS["member, at risk"], relaxed, TAKING_PART, NOW_MS)).toMatchObject({ atRisk: false })
    expect(eased.posted).toEqual([])
    expect(tick(eased.record, "member, at risk").posted).toEqual([])
    // a record from before the byte was kept arms as it did
    const unknown = tick({ ...atRisk, atRiskHistory: null }, "member, at risk", { rules: relaxed }).record
    expect(tick(unknown, "member, at risk").posted).toEqual(["at-risk"])
  })

  it("warns a member restored a moment ago, the key still waiting on the ring, as a member at risk", () => {
    const suspended = tick(metAsMember(), "suspended, needs games").record
    const restored = tick(suspended, "member, at risk", { chain: { ...SITUATIONS["member, at risk"], ring: "onboarding" } })
    expect(restored.posted).toEqual(["at-risk"])
  })

  it("keeps the warning it gave while the rules are unread, and gives none", () => {
    const atRisk = tick(metAsMember(), "member, at risk").record
    const unread = tick(atRisk, "member, at risk", { rules: null })
    expect(unread.posted).toEqual([])
    expect(tick(unread.record, "member, at risk").posted).toEqual([])
    expect(tick(metAsMember(), "member, at risk", { rules: null }).posted).toEqual([])
  })

  it("tells a member who is out of the games once, with the date around which the Membership can be removed", () => {
    const out = tick(metAsMember(), "member, out of the games")
    expect(out.posted).toEqual(["out"])
    expect(out.lines[0]?.text).toMatch(/^You're out of the games\. Your Membership stands until around [A-Z][a-z]{2} \d{1,2}(st|nd|rd|th)\. Play a game before then to keep it\.$/)
    expect(tick(out.record, "member, out of the games").posted).toEqual([])
    // back in a seat, and out again later: told again
    const back = tick(out.record, "member")
    expect(tick(back.record, "member, out of the games").posted).toEqual(["out"])
  })

  it("holds the out line while its date is still to be read, and says it without one only where none will come", () => {
    const noBlockTime = { ...RULES, blockTimeMs: null }
    const waiting = tick(metAsMember(), "member, out of the games", { rules: noBlockTime })
    expect(waiting.posted).toEqual([])
    expect(tick(waiting.record, "member, out of the games").posted).toEqual(["out"])
    // a seat nobody can kick out has no date to wait for
    const NO_DATE = ["You're out of the games. Your Membership stands. Play a game soon to keep it."]
    const undated = tick(metAsMember(), "member, out of the games, no date")
    expect(undated.lines.map(({ text }) => text)).toEqual(NO_DATE)
    // nor has a chain whose kickout delay cannot be read, whatever the block time: the line never waits for good
    for (const blockTimeMs of [RULES.blockTimeMs, null]) {
      const unreadable = tick(metAsMember(), "member, out of the games", { rules: { ...RULES, kickoutDelayBlocks: null, blockTimeMs } })
      expect(unreadable.lines.map(({ text }) => text)).toEqual(NO_DATE)
    }
  })

  it("tells a member who can be removed that alone, once", () => {
    const removable = tick(metAsMember(), "member, can be removed")
    expect(removable.posted).toEqual(["removable"])
    expect(removable.lines[0]?.text).toBe("Anyone can now remove your Membership. Play the next game to keep it.")
    expect(tick(removable.record, "member, can be removed").posted).toEqual([])
    // out first, removable later: one line each
    const out = tick(metAsMember(), "member, out of the games")
    expect(tick(out.record, "member, can be removed").posted).toEqual(["removable"])
  })

  it("tells a candidate once that their progress went back to the start: archived, then kicked out", () => {
    const candidate = tick(emptyMembershipRecord(), "candidate").record
    const archived = tick(candidate, "candidate, out of the games")
    expect(archived.posted).toEqual(["candidate-reset"])
    expect(archived.lines[0]?.text).toBe("Your progress went back to the start. Play a game to begin again.")
    expect(tick(archived.record, "candidate, out of the games").posted).toEqual([])
    // the kickout that follows deletes the row, and is the same news
    expect(tick(archived.record, "new").posted).toEqual([])
    // a candidate whose row is gone with no archive seen in between
    expect(tick(candidate, "new").posted).toEqual(["candidate-reset"])
    // someone who never had a row hears nothing
    expect(tick(tick(emptyMembershipRecord(), "new").record, "new").posted).toEqual([])
  })

  it("tells a removed account once, and says nothing else to it", () => {
    const removed = tick(metAsMember(), "removed")
    expect(removed.posted).toEqual(["removed"])
    expect(removed.lines[0]?.text).toBe(
      "Your Membership has ended. This account was removed after a long time out of the games, so it can't become a member again. To come back you would start over as a new person.",
    )
    expect(tick(removed.record, "removed").posted).toEqual([])
  })

  it("says nothing of the player's own skip or opt-out: the choice moves no line", () => {
    const record = metAsMember()
    for (const state of ["opted-out", "opted-out-held", "skipping", "skipping-held", "new", "unknown"] as const) {
      const standing = playerStanding(SITUATIONS.member, RULES, { state }, NOW_MS)
      expect(foldMembership(record, { genesis: GENESIS, standing, claimable: false, block: AT }).owed).toEqual([])
    }
  })
})

describe("the first observation is a quiet baseline", () => {
  const QUIET: Situation[] = [
    "member, at risk",
    "suspended, restore ready",
    "suspended, parked",
    "candidate, out of the games",
    "removed",
    "candidate",
    "new",
    "finishing, waiting on the ring",
  ]

  it.each(QUIET)("marks %s without a line, but for a suspension", (situation) => {
    const first = tick(emptyMembershipRecord(), situation)
    expect(first.posted.filter((kind) => kind !== "suspended")).toEqual([])
    expect(tick(first.record, situation).posted).toEqual([])
  })

  it("tells a member who is out of the games, or can be removed, their one line", () => {
    expect(tick(emptyMembershipRecord(), "member, out of the games").posted).toEqual(["out"])
    expect(tick(emptyMembershipRecord(), "member, can be removed").posted).toEqual(["removable"])
  })

  it("is quiet for a record of the version before, which keeps all it announced and starts from the baseline", () => {
    const v1 = { version: 1, standing: "member", claimable: false, restoredPending: false, announced: ["membership", "claim"] }
    const record = sanitizeMembershipRecord(v1)
    expect(record.announced).toEqual(["membership", "claim"])
    expect(record.stage).toBeNull()
    const atRisk = tick(record, "member, at risk", { claimable: true })
    // no second congratulation, no second claim, and no warning for what was already so
    expect(atRisk.posted).toEqual([])
    // from then on a change is said
    expect(tick(tick(atRisk.record, "member").record, "member, at risk").posted).toEqual(["at-risk"])
    expect(tick(record, "member, out of the games").posted).toEqual(["out"])
  })

  it("congratulates a player first met while their key waits on the ring, once it is in", () => {
    // a v1 record that never said it, and an empty one: the baseline is the ring, not the Membership
    for (const record of [sanitizeMembershipRecord({ version: 1, standing: "finishing", claimable: false, restoredPending: false, announced: [] }), emptyMembershipRecord()]) {
      const queued = tick(record, "finishing, waiting on the ring")
      expect(queued.posted).toEqual([])
      expect(queued.record.announced).not.toContain("membership")
      const member = tick(queued.record, "member", { claimable: true })
      expect(member.posted).toEqual(["membership"])
      expect(member.lines[0]).toEqual(MEMBERSHIP_COPY.member(true))
    }
  })

  it("carries a suspension said under the version before, and says a new one", () => {
    const suspended = sanitizeMembershipRecord({ version: 1, standing: "suspended", claimable: false, restoredPending: false, announced: ["membership", "suspended"] })
    expect(tick(suspended, "suspended, needs games").posted).toEqual([])
    const member = sanitizeMembershipRecord({ version: 1, standing: "member", claimable: false, restoredPending: false, announced: ["membership"] })
    // the version before names no stage: its first read is the quiet baseline, and the one after it speaks
    const baseline = tick(member, "member")
    expect(baseline.posted).toEqual([])
    expect(tick(baseline.record, "suspended, needs games").posted).toEqual(["suspended"])
    // the one line the move to the baseline can cost: a return that landed across the two versions
    expect(tick(suspended, "member").posted).toEqual([])
  })

  it("starts from no stage on another chain, and keeps what was announced", () => {
    const record = tick(metAsMember(), "member, at risk").record
    const elsewhere = tick(record, "member, at risk", { genesis: "0xfeed" })
    expect(elsewhere.posted).toEqual([])
    expect(elsewhere.record.genesis).toBe("0xfeed")
    expect(elsewhere.record.announced).toEqual(expect.arrayContaining(["membership", "at-risk"]))
  })
})

describe("a Membership removed, which the chain cannot tell the worker", () => {
  const recognition = (situation: Situation) => SITUATIONS[situation].row?.participant.recognition ?? null

  it.each<Situation>(["member", "member, at risk", "member, out of the games", "finishing, waiting on the ring", "suspended, needs games"])(
    "reads a score row gone after %s as removed",
    (situation) => {
      const { record } = tick(emptyMembershipRecord(), situation)
      expect(removedBefore(record, GENESIS, recognition(situation))).toBe(false)
      expect(removedBefore(record, GENESIS, null)).toBe(true)
    },
  )

  it.each<Situation>(["new", "candidate", "candidate, out of the games", "finishing, about to register"])("reads a score row gone after %s as a new player", (situation) => {
    expect(removedBefore(tick(emptyMembershipRecord(), situation).record, GENESIS, null)).toBe(false)
  })

  it("stays removed when the account takes a seat again as a candidate, until a row with a recognition is seen", () => {
    const { record } = tick(metAsMember(), "removed")
    expect(removedBefore(record, GENESIS, null)).toBe(true)
    expect(removedBefore(record, GENESIS, "NotRecognized")).toBe(true)
    expect(removedBefore(record, GENESIS, "Recognized")).toBe(false)
    expect(removedBefore(record, GENESIS, "Suspended")).toBe(false)
  })

  it("reads a chain that started over under the same genesis as a new player, and starts from no stage there", () => {
    const record = metAsMember()
    const restarted = { ...SITUATIONS.new, at: { ...AT, number: 120, timestampMs: AT.timestampMs + 1_000 } }
    expect(removedBefore(record, GENESIS, null, { number: AT.number + 5, timestampMs: AT.timestampMs + 30_000 })).toBe(true)
    expect(removedBefore(record, GENESIS, null, restarted.at)).toBe(false)
    expect(removedBefore(tick(record, "removed").record, GENESIS, null, restarted.at)).toBe(false)
    const after = tick(record, "new", { chain: restarted })
    expect(after.posted).toEqual([])
    expect(after.record).toMatchObject({ stage: "new", held: false, block: { number: 120 } })
    // a candidate before the restart hears nothing of a reset either
    expect(tick(tick(emptyMembershipRecord(), "candidate").record, "new", { chain: restarted }).posted).toEqual([])
  })

  it("sees a restart above the oldest block it saw: a block below the newest, made after it", () => {
    // seen at AT, then much later; the chain starts over and is read at a block between the two
    const later = { ...SITUATIONS.member, at: { ...AT, number: AT.number + 100_000, timestampMs: AT.timestampMs + 600_000_000 } }
    const record = tick(metAsMember(), "member", { chain: later }).record
    expect(record).toMatchObject({ block: { number: AT.number }, newest: { number: AT.number + 100_000 } })
    const restarted = { number: AT.number + 500, timestampMs: later.at.timestampMs + 60_000 }
    expect(removedBefore(record, GENESIS, null, restarted)).toBe(false)
    expect(blockBefore(record, GENESIS, restarted)).toBeNull()
    const after = tick(record, "new", { chain: { ...SITUATIONS.new, at: { ...AT, ...restarted } } })
    expect(after.posted).toEqual([])
    expect(after.record).toMatchObject({ stage: "new", held: false, block: { number: restarted.number }, newest: { number: restarted.number } })
    // the same chain read behind its tip, by another node: a lower block, made earlier, is no restart
    const behind = { number: later.at.number - 3, timestampMs: later.at.timestampMs - 18_000 }
    expect(removedBefore(record, GENESIS, null, behind)).toBe(true)
    expect(blockBefore(record, GENESIS, behind)).toEqual({ number: AT.number, timestampMs: AT.timestampMs })
    expect(tick(record, "member", { chain: { ...SITUATIONS.member, at: { ...AT, ...behind } } }).record).toMatchObject({ stage: "member", held: true, newest: { number: later.at.number } })
  })

  it("holds only for the chain the Membership was seen on, and never for a record of the version before", () => {
    expect(removedBefore(metAsMember(), "0xfeed", null)).toBe(false)
    const v1 = sanitizeMembershipRecord({ version: 1, standing: "member", claimable: false, restoredPending: false, announced: ["membership"] })
    expect(removedBefore(v1, GENESIS, null)).toBe(false)
    expect(removedBefore(emptyMembershipRecord(), GENESIS, null)).toBe(false)
  })

  it("keeps the oldest block it saw on a chain, to measure the block time from", () => {
    const first = metAsMember()
    expect(blockBefore(first, GENESIS)).toEqual({ number: AT.number, timestampMs: AT.timestampMs })
    expect(blockBefore(first, "0xfeed")).toBeNull()
    const later = { ...SITUATIONS.member, at: { ...AT, number: AT.number + 500, timestampMs: AT.timestampMs + 1_000_000 } }
    expect(blockBefore(tick(first, "member", { chain: later }).record, GENESIS)).toEqual({ number: AT.number, timestampMs: AT.timestampMs })
    expect(blockBefore(tick(first, "member", { genesis: "0xfeed", chain: later }).record, "0xfeed")).toEqual({ number: AT.number + 500, timestampMs: AT.timestampMs + 1_000_000 })
  })
})

describe("storage", () => {
  it("starts over from anything it cannot read", () => {
    expect(sanitizeMembershipRecord(null)).toEqual(emptyMembershipRecord())
    expect(sanitizeMembershipRecord({ version: 3 })).toEqual(emptyMembershipRecord())
    expect(sanitizeMembershipRecord({ version: 1, standing: "weird" })).toEqual(emptyMembershipRecord())
    expect(sanitizeMembershipRecord({ version: 2, stage: "weird" })).toEqual(emptyMembershipRecord())
    // a stage this build does not know costs the baseline, never what was announced
    expect(sanitizeMembershipRecord({ version: 2, stage: "other", genesis: GENESIS, held: true, announced: ["membership", "claim"] })).toEqual({
      ...emptyMembershipRecord(),
      announced: ["membership", "claim"],
    })
  })

  it("round-trips a record and drops unknown kinds", () => {
    const { record } = tick(tick(metAsMember(), "member, out of the games").record, "suspended, needs games")
    const stored = JSON.parse(JSON.stringify({ ...record, announced: [...record.announced, "nope"] }))
    expect(sanitizeMembershipRecord(stored)).toEqual(record)
  })

  it("reads back a posted payload, one posted before this build too, and refuses anything else", () => {
    for (const line of [MEMBERSHIP_COPY.suspended, MEMBERSHIP_COPY.atRisk, MEMBERSHIP_COPY.out(null), MEMBERSHIP_COPY.member(true)]) {
      expect(membershipLineOf(JSON.parse(JSON.stringify(line)))).toEqual(line)
    }
    expect(membershipLineOf({ text: "x", status: "paused" })).toEqual({ text: "x", status: "suspended" })
    expect(membershipLineOf({ text: "x", status: "unknown" })).toBeNull()
    expect(membershipLineOf("x")).toBeNull()
  })

  it("says every line in ASCII, as the host reads the worker bundle as Latin-1", () => {
    const lines = [...Object.values(MEMBERSHIP_COPY).map((line) => (typeof line === "function" ? null : line)), MEMBERSHIP_COPY.member(true), MEMBERSHIP_COPY.out(null), MEMBERSHIP_COPY.out(NOW_MS)]
    for (const line of lines) if (line) expect(line.text).toMatch(/^[\x20-\x7e]+$/)
  })
})
