// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import { describe, expect, it } from "vitest"
import type { Participation } from "@individuality/shared-records"
import { AT, chain, CHOICES, NOW_MS, rowsFor, RULE_SETS, TAKING_PART } from "./fixtures.test-support"
import { gameMoment, nextGame, nextGameAt, type GameMode, type GameRead, type NextGameBlock, type NextGameRules } from "./next-game"
import { playerStanding, type ChainSeat, type ChainStanding, type PlayerStanding, type StandingRules } from "./standing"

const NOW = 1_800_000_000
const RULES: NextGameRules = { closeMarginSeconds: 60, joinLeadSeconds: 60, signUpWhileChoiceUnread: false, joinAgainSignsUp: false }
const START = NOW + 3_600
const NEXT = { startAt: START + 7 * 86_400 }

type Game = Extract<GameRead, { kind: "game" }>
const game = (overrides: Partial<Game> = {}): Game => ({
  kind: "game",
  index: 7,
  phase: "registration",
  startAt: START,
  registrationEndsAt: START - 300,
  playEndsAt: START + 600,
  registered: false,
  next: NEXT,
  ...overrides,
})

const running = { index: 7, startAt: START, running: true }
const after = { index: 8, startAt: NEXT.startAt, running: false }
const shut = { index: 7, startAt: START }

describe("which game the block is about", () => {
  const rows: { name: string; game: GameRead | null; now?: number; mode: GameMode; shows: unknown; shut?: unknown }[] = [
    { name: "a read that has not answered", game: null, mode: "unread", shows: null },
    { name: "no game and none listed", game: { kind: "none", lastIndex: 6, next: null }, mode: "no-game", shows: null },
    { name: "no game, the next one listed", game: { kind: "none", lastIndex: 6, next: { startAt: START } }, mode: "upcoming", shows: { index: 7, startAt: START, running: false } },
    { name: "no game ever, the first one listed", game: { kind: "none", lastIndex: null, next: { startAt: START } }, mode: "upcoming", shows: { index: null, startAt: START, running: false } },
    { name: "sign-up open, not on it", game: game(), mode: "registration-open", shows: running },
    { name: "sign-up open, on it", game: game({ registered: true }), mode: "confirmed", shows: running },
    { name: "sign-up open, the registration unread", game: game({ registered: null }), mode: "registration-open", shows: running },
    { name: "the phase still registration, the clock past its end, on it", game: game({ registered: true }), now: START - 300, mode: "play-now", shows: running },
    { name: "the shuffle, on it", game: game({ phase: "shuffle", registered: true }), now: START - 100, mode: "play-now", shows: running },
    { name: "reporting before the last turn ends, on it", game: game({ phase: "reporting", registered: true }), now: START + 599, mode: "play-now", shows: running },
    { name: "reporting past the last turn, on it: the game after", game: game({ phase: "reporting", registered: true }), now: START + 600, mode: "upcoming", shows: after },
    { name: "reporting past the last turn, on it, none after", game: game({ phase: "reporting", registered: true, next: null }), now: START + 600, mode: "results-pending", shows: running },
    { name: "processing, on it, none after", game: game({ phase: "processing", registered: true, next: null }), now: START + 900, mode: "results-pending", shows: running },
    { name: "sign-up shut, not on it: the game after at once, the running one kept as shut", game: game({ phase: "shuffle" }), now: START - 100, mode: "upcoming", shows: after, shut },
    { name: "sign-up shut, not on it, none after", game: game({ phase: "shuffle", next: null }), now: START - 100, mode: "closed", shows: running, shut },
    { name: "the phase still registration, the clock past its end, not on it: shut", game: game(), now: START - 300, mode: "upcoming", shows: after, shut },
    { name: "reporting before the last turn ends, not on it: still shut", game: game({ phase: "reporting" }), now: START + 599, mode: "upcoming", shows: after, shut },
    { name: "reporting past the last turn, not on it: played, no longer shut", game: game({ phase: "reporting" }), now: START + 600, mode: "upcoming", shows: after },
    { name: "processing, not on it: played, no longer shut", game: game({ phase: "processing", next: null }), now: START + 300, mode: "closed", shows: running },
    { name: "sign-up shut, the registration unread, before the start", game: game({ phase: "shuffle", registered: null }), now: START - 100, mode: "unknown", shows: running },
    { name: "sign-up shut, the registration unread, past the start", game: game({ phase: "reporting", registered: null }), now: START + 1, mode: "upcoming", shows: after },
    { name: "called off before its time, whatever the registration", game: game({ phase: "cancelling", registered: true }), mode: "cancelled", shows: running },
    { name: "called off, its time behind: the game after", game: game({ phase: "cancelling", registered: true }), now: START, mode: "upcoming", shows: after },
  ]
  it.each(rows)("$name", (row) => {
    expect(gameMoment(row.game, row.now ?? NOW)).toEqual({ mode: row.mode, game: row.shows, ...(row.shut === undefined ? {} : { shut: row.shut }) })
  })
})

const [rules]: StandingRules[] = Object.values(RULE_SETS)
const standingOf = (overrides: Partial<ChainStanding>, choice: Participation): PlayerStanding => playerStanding(chain(overrides), rules!, choice, NOW_MS)
const ROWS = rowsFor(rules!)
const candidate = (choice: Participation) => standingOf({ row: ROWS.candidate }, choice)

type Shown = [NextGameBlock["status"], NonNullable<NextGameBlock["action"]>["reads"] | null]
const shown = (block: NextGameBlock): Shown => [block.status, block.action?.reads ?? null]

describe("what the block shows a seated player, by where the game stands and their choice", () => {
  const taking = (game: Extract<Participation, { state: "taking-part" }>["game"]): Participation => ({ state: "taking-part", game })
  const beforeSignUp: GameRead = { kind: "none", lastIndex: 6, next: { startAt: START } }
  const rows: { name: string; game: GameRead | null; now?: number; choice: Participation; expected: Shown; face?: NextGameBlock["face"] }[] = [
    { name: "unread: nothing", game: null, choice: TAKING_PART, expected: [null, null], face: "hidden" },

    { name: "before sign-up, taking part: going", game: beforeSignUp, choice: TAKING_PART, expected: ["going", null] },
    { name: "before sign-up, skipping: the way back", game: beforeSignUp, choice: { state: "skipping" }, expected: ["skipping", "play-after-all"] },
    { name: "before sign-up, opted out: the way back", game: beforeSignUp, choice: { state: "opted-out" }, expected: [null, "join-again"] },
    { name: "before sign-up, seated with no choice handed in: taking part, so no button", game: beforeSignUp, choice: { state: "new" }, expected: [null, null] },
    { name: "before sign-up, the choice unread: no button", game: beforeSignUp, choice: { state: "unknown" }, expected: [null, null] },

    { name: "sign-up open, taking part: going before the chat's sign-up lands", game: game(), choice: taking("signing"), expected: ["going", null] },
    { name: "sign-up open, the chat gave up: the sign-up button", game: game(), choice: taking("gave-up"), expected: [null, "be-there"] },
    { name: "sign-up open, taking part, inside the last minute: the sign-up button", game: game(), now: START - 300 - 60, choice: taking("signing"), expected: [null, "be-there"] },
    { name: "sign-up open, taking part, a second before the last minute: going", game: game(), now: START - 300 - 61, choice: taking("signing"), expected: ["going", null] },
    { name: "sign-up open, a sign-up from here on its way: going", game: game({ signingUp: true }), choice: { state: "new" }, expected: ["going", null] },
    { name: "sign-up open, no choice on record: the sign-up button", game: game(), choice: { state: "new" }, expected: [null, "be-there"] },
    { name: "sign-up open, the choice unread: no button", game: game(), choice: { state: "unknown" }, expected: [null, null] },
    { name: "sign-up open, skipping: Play after all, which signs nothing", game: game(), choice: { state: "skipping" }, expected: ["skipping", "play-after-all"] },
    { name: "sign-up open, opted out: I'll join again, which signs nothing", game: game(), choice: { state: "opted-out" }, expected: [null, "join-again"] },

    { name: "on it, sign-up open: going", game: game({ registered: true }), choice: taking("registered"), expected: ["going", null] },
    { name: "on it, a second before the join: going", game: game({ registered: true, phase: "shuffle" }), now: START - 61, choice: taking("registered"), expected: ["going", null] },
    { name: "on it, from the join: live", game: game({ registered: true, phase: "shuffle" }), now: START - 60, choice: taking("registered"), expected: ["live", "start-playing"] },
    { name: "on it with no choice on record: live all the same", game: game({ registered: true, phase: "reporting" }), now: START + 10, choice: { state: "new" }, expected: ["live", "start-playing"] },
    { name: "on it, skipping, the chain still holding them", game: game({ registered: true }), choice: { state: "skipping-held" }, expected: ["skipping", "play-after-all"] },
    { name: "on it, opted out, the chain still holding them, before the join", game: game({ registered: true, phase: "shuffle" }), now: START - 3_600, choice: { state: "opted-out-held" }, expected: [null, "join-again"] },
    // once the game is live, one tap plays it after all (the product records them taking part as it hands them over)
    { name: "on it, opted out, the chain still holding them, from the join: live", game: game({ registered: true, phase: "shuffle" }), now: START - 10, choice: { state: "opted-out-held" }, expected: ["live", "start-playing"] },
    { name: "on it, skipping, the chain still holding them, from the join: live", game: game({ registered: true, phase: "reporting" }), now: START + 10, choice: { state: "skipping-held" }, expected: ["live", "start-playing"] },

    { name: "none listed, taking part", game: { kind: "none", lastIndex: 6, next: null }, choice: TAKING_PART, expected: [null, null], face: "not-scheduled" },
    { name: "none listed, opted out: the way back", game: { kind: "none", lastIndex: 6, next: null }, choice: { state: "opted-out" }, expected: [null, "join-again"], face: "not-scheduled" },
    { name: "shut and none after, skipping: the way back, and no status", game: game({ phase: "shuffle", next: null }), now: START - 100, choice: { state: "skipping" }, expected: [null, "play-after-all"], face: "not-scheduled" },
    { name: "results pending", game: game({ phase: "processing", registered: true, next: null }), now: START + 900, choice: TAKING_PART, expected: [null, null], face: "results-pending" },
    { name: "called off", game: game({ phase: "cancelling" }), choice: TAKING_PART, expected: [null, null], face: "cancelled" },
  ]
  it.each(rows)("$name", (row) => {
    const registration = row.game?.kind === "game" && row.game.registered ? "Registered" : "NotRegistered"
    const standing = standingOf({ row: ROWS.candidate, seat: { list: "players", registration } }, row.choice)
    const block = nextGame(standing, row.game, row.choice, row.now ?? NOW, RULES)
    expect(shown(block)).toEqual(row.expected)
    expect(block.face).toBe(row.face ?? "ahead")
  })

  it("offers the sign-up button while the choice is unread on a surface that asks for it", () => {
    const choice: Participation = { state: "unknown" }
    expect(shown(nextGame(candidate(choice), game(), choice, NOW, { ...RULES, signUpWhileChoiceUnread: true }))).toEqual([null, "be-there"])
  })

  it("makes I'll join again the sign-up while it is open, on a surface whose tap signs up", () => {
    const choice: Participation = { state: "opted-out" }
    const signs = { ...RULES, joinAgainSignsUp: true }
    expect(nextGame(candidate(choice), game(), choice, NOW, signs).action).toEqual({ does: "sign-up", reads: "join-again" })
    // before the sign-up opens, and for a skip, it still records the player taking part
    expect(nextGame(candidate(choice), { kind: "none", lastIndex: 6, next: { startAt: START } }, choice, NOW, signs).action).toEqual({ does: "take-part", reads: "join-again" })
    expect(nextGame(candidate({ state: "skipping" }), game(), { state: "skipping" }, NOW, signs).action).toEqual({ does: "take-part", reads: "play-after-all" })
  })

  it("reads a player who takes part as going, with the opt-out under it, from the moment the block names the game: no sign-up concepts for them (the owner's call of 22 Dec)", () => {
    // a seat with no act on record reads as taking part, with no try of the worker's on record yet
    const signing: Participation = { state: "taking-part", game: "signing" }
    const none: Participation = { state: "taking-part", game: "none" }
    const blocks = [
      // before the window opens
      nextGame(candidate(none), { kind: "none", lastIndex: 6, next: { startAt: START } }, none, NOW, RULES),
      // the running game played, the next one ahead
      nextGame(candidate(none), game({ phase: "reporting", registered: true }), none, START + 600, RULES),
      // open, the worker's sign-up not landed yet
      nextGame(candidate(signing), game(), signing, NOW, RULES),
      // the chain holds them
      nextGame(candidate(signing), game({ registered: true }), signing, NOW, RULES),
    ]
    for (const block of blocks) expect(block).toMatchObject({ status: "going", action: null, optOut: "weekly-games" })
    expect(blocks.map((block) => block.mode)).toEqual(["upcoming", "upcoming", "registration-open", "confirmed"])
  })

  it("offers the sign-up button to a player who takes part only at a real failure: the worker gave up, or the last minute before the window closes", () => {
    const signing: Participation = { state: "taking-part", game: "signing" }
    const gaveUp: Participation = { state: "taking-part", game: "gave-up" }
    expect(shown(nextGame(candidate(gaveUp), game(), gaveUp, NOW, RULES))).toEqual([null, "be-there"])
    expect(shown(nextGame(candidate(signing), game(), signing, START - 300 - 60, RULES))).toEqual([null, "be-there"])
    expect(shown(nextGame(candidate(signing), game(), signing, START - 300 - 61, RULES))).toEqual(["going", null])
  })

  it("takes Play after all and I'll join again away once the player left the open game: the chain takes no second sign-up", () => {
    const left = (choice: Participation) => standingOf({ row: ROWS.member, seat: { list: "players", registration: "Unregistered" } }, choice)
    expect(shown(nextGame(left({ state: "skipping" }), game(), { state: "skipping" }, NOW, RULES))).toEqual(["skipping", null])
    expect(shown(nextGame(left({ state: "opted-out" }), game(), { state: "opted-out" }, NOW, { ...RULES, joinAgainSignsUp: true }))).toEqual([null, null])
  })

  it("decides the same from a moment handed in as from the game it was read off", () => {
    const block = nextGame(candidate(TAKING_PART), game(), TAKING_PART, NOW, RULES)
    expect(nextGameAt(candidate(TAKING_PART), { mode: "registration-open", game: running, closesAt: START - 300 }, TAKING_PART, NOW, RULES)).toEqual(block)
    // without the close of the sign-up the chat is taken to try still
    expect(nextGameAt(candidate(TAKING_PART), { mode: "registration-open", game: running }, TAKING_PART, START - 301, RULES).status).toBe("going")
  })

  it("counts players as playing from the join", () => {
    const on = game({ registered: true, phase: "shuffle" })
    expect(nextGame(candidate(TAKING_PART), on, TAKING_PART, START - 61, RULES).playing).toBe(false)
    expect(nextGame(candidate(TAKING_PART), on, TAKING_PART, START - 60, RULES).playing).toBe(true)
  })

  it("offers a brand-new account one tap, Join the weekly game, whenever the block names a game, and going once it took part", () => {
    const choice: Participation = { state: "new" }
    const unseated = standingOf({ seat: { list: "none" } }, choice)
    expect(unseated).toEqual({ stage: "new" })
    const upcoming: GameRead = { kind: "none", lastIndex: 6, next: { startAt: START } }
    // before the window: it records taking part, and the worker signs when it opens
    expect(nextGame(unseated, upcoming, choice, NOW, RULES)).toMatchObject({ status: null, action: { does: "take-part", reads: "join" }, optOut: null })
    // the window open: it signs up at once, as a tap's sign-up does
    expect(nextGame(unseated, game(), choice, NOW, RULES).action).toEqual({ does: "sign-up", reads: "join" })
    // no game named: nothing to join
    expect(nextGame(unseated, { kind: "none", lastIndex: 6, next: null }, choice, NOW, RULES).action).toBeNull()
    // the tap took: going at once, with the opt-out under it
    const joined: Participation = { state: "taking-part", game: "none" }
    const after = standingOf({ seat: { list: "none" } }, joined)
    expect(nextGame(after, upcoming, joined, NOW, RULES)).toMatchObject({ status: "going", action: null, optOut: "weekly-games" })
    // the worker gave up on the game (its silent gate would have to ask): Join again, never a sign-up word
    const gaveUp: Participation = { state: "taking-part", game: "gave-up" }
    expect(nextGame(standingOf({ seat: { list: "none" } }, gaveUp), game(), gaveUp, NOW, RULES).action).toEqual({ does: "sign-up", reads: "join" })
  })

  it("keeps I'll be there for an account with a score row and no choice", () => {
    const choice: Participation = { state: "new" }
    expect(nextGame(candidate(choice), game(), choice, NOW, RULES).action).toEqual({ does: "sign-up", reads: "be-there" })
    expect(nextGame(candidate(choice), { kind: "none", lastIndex: 6, next: { startAt: START } }, choice, NOW, RULES).action).toBeNull()
  })
})

describe("the opt-out line", () => {
  const MODES: [GameMode, GameRead | null, number][] = [
    ["unread", null, NOW],
    ["no-game", { kind: "none", lastIndex: 6, next: null }, NOW],
    ["upcoming", { kind: "none", lastIndex: 6, next: { startAt: START } }, NOW],
    ["registration-open", game(), NOW],
    ["confirmed", game({ registered: true }), NOW],
    ["play-now", game({ registered: true, phase: "shuffle" }), START - 100],
    ["results-pending", game({ registered: true, phase: "processing", next: null }), START + 900],
    ["closed", game({ phase: "shuffle", next: null }), START - 100],
    ["unknown", game({ phase: "shuffle", registered: null }), START - 100],
    ["cancelled", game({ phase: "cancelling" }), NOW],
  ]
  const OFFERED = new Set<GameMode>(["no-game", "upcoming", "registration-open", "confirmed"])
  const TAKES_PART = new Set(["taking-part", "skipping", "skipping-held"])

  it("shows for a player who takes part or skips, only while the block names a game ahead or none", () => {
    for (const [mode, read, now] of MODES) {
      for (const choice of CHOICES) {
        const block = nextGame(candidate(choice), read, choice, now, RULES)
        expect(block.mode).toBe(mode)
        expect(block.optOut, `${mode} / ${choice.state}`).toBe(OFFERED.has(mode) && TAKES_PART.has(choice.state) ? "weekly-games" : null)
      }
    }
  })

  it("is about the Membership only for a player whose Membership the misses put at stake", () => {
    const line = (overrides: Partial<ChainStanding>) => nextGame(standingOf(overrides, TAKING_PART), game(), TAKING_PART, NOW, RULES).optOut
    for (const row of [ROWS.qualified, ROWS.member, ROWS.memberAtRisk, ROWS.external, ROWS.suspendedReady, ROWS.suspendedPlay]) expect(line({ row })).toBe("membership")
    expect(line({ row: ROWS.member, ring: "onboarding" })).toBe("membership")
    expect(line({ row: ROWS.candidate })).toBe("weekly-games")
    expect(line({ seat: { list: "none" } })).toBe("weekly-games")
    // unread: the line it always was, until the chain says who this is
    expect(nextGame({ stage: "unknown" }, game(), TAKING_PART, NOW, RULES).optOut).toBe("membership")
  })

  it("never shows where no miss is recorded: an archived seat", () => {
    const archived: ChainSeat = { list: "archived", archivedSince: AT.number - 10 }
    expect(nextGame(standingOf({ row: ROWS.member, seat: archived }, TAKING_PART), game(), TAKING_PART, NOW, RULES).optOut).toBeNull()
  })

  it("is not offered to a removed Membership, which takes no automatic sign-up to opt out of", () => {
    for (const choice of CHOICES) expect(nextGame({ stage: "removed" }, game(), choice, NOW, RULES).optOut).toBeNull()
  })
})

describe("what the standing adds to the block", () => {
  const archived = (since = AT.number - 10): ChainSeat => ({ list: "archived", archivedSince: since })

  it("offers a removed Membership no way back in, at any choice or moment", () => {
    const reads: [GameRead, number][] = [[game(), NOW], [{ kind: "none", lastIndex: 6, next: { startAt: START } }, NOW], [{ kind: "none", lastIndex: 6, next: null }, NOW]]
    for (const rules of [RULES, { ...RULES, signUpWhileChoiceUnread: true, joinAgainSignsUp: true }]) {
      for (const choice of CHOICES) {
        for (const [read, now] of reads) {
          expect(nextGame({ stage: "removed" }, read, choice, now, rules), choice.state).toMatchObject({ action: null, tone: null, mustPlay: null, missSuspends: false })
        }
      }
    }
  })

  it("keeps Start playing for a removed account the chain holds for the running game", () => {
    const block = nextGame({ stage: "removed" }, game({ registered: true, phase: "shuffle" }), TAKING_PART, START - 10, RULES)
    expect(block).toMatchObject({ face: "ahead", status: "live", action: { does: "start-playing" }, note: "ended" })
  })

  it("draws no block for a removed Membership the chain does not hold for a game, whatever the choice: it takes no part", () => {
    for (const choice of CHOICES) {
      expect(nextGame({ stage: "removed" }, game(), choice, NOW, RULES), choice.state).toMatchObject({ face: "hidden", status: null, action: null, optOut: null })
    }
  })

  it("keeps the sign-up for an archived player who can come back, in the tone of their seat", () => {
    const choice: Participation = { state: "new" }
    const out = standingOf({ row: ROWS.member, seat: archived(), seatPath: "free" }, choice)
    expect(nextGame(out, game(), choice, NOW, RULES)).toMatchObject({ action: { does: "sign-up" }, tone: "out", note: "out", missSuspends: false, mustPlay: null })
    const removable = standingOf({ row: ROWS.member, seat: archived(AT.number - rules!.kickoutDelayBlocks! - 1) }, choice)
    expect(nextGame(removable, game(), choice, NOW, RULES)).toMatchObject({ action: { does: "sign-up" }, tone: "removable", note: "removable" })
  })

  it("offers an archived player who cannot come back on this account nothing to tap, at any choice", () => {
    for (const choice of CHOICES) {
      const out = standingOf({ row: ROWS.member, seat: archived(), seatPath: "ineligible" }, choice)
      for (const read of [game(), { kind: "none", lastIndex: 6, next: { startAt: START } } as GameRead]) {
        expect(nextGame(out, read, choice, NOW, RULES)).toMatchObject({ status: null, action: null, tone: "out", note: "cannot-rejoin", optOut: null })
      }
    }
  })

  it("offers nothing for a game the player left, which the chain takes no second sign-up for", () => {
    const left = standingOf({ row: ROWS.member, seat: { list: "players", registration: "Unregistered" } }, TAKING_PART)
    expect(shown(nextGame(left, game(), TAKING_PART, NOW, RULES))).toEqual([null, null])
    // the game after it is theirs again
    expect(shown(nextGame(left, game({ phase: "shuffle" }), TAKING_PART, START - 100, RULES))).toEqual(["going", null])
  })

  it("names the game an at-risk member must play, while they can still act on it", () => {
    const atRisk = standingOf({ row: ROWS.memberAtRisk }, TAKING_PART)
    const must = (read: GameRead | null, now = NOW) => nextGame(atRisk, read, TAKING_PART, now, RULES)
    expect(must(game())).toMatchObject({ tone: "at-risk", missSuspends: true, mustPlay: { gameIndex: 7, sittingOut: false, savable: true } })
    expect(must(game({ registered: true })).mustPlay?.gameIndex).toBe(7)
    expect(must(game({ registered: true, phase: "shuffle" }), START - 10).mustPlay?.gameIndex).toBe(7)
    // nothing to act on: unread, no game, the registration unread, sign-up shut, the game over
    expect(must(null).mustPlay).toBeNull()
    expect(must({ kind: "none", lastIndex: 6, next: { startAt: START } }).mustPlay).toBeNull()
    expect(must(game({ registered: null })).mustPlay).toBeNull()
    expect(must(game({ phase: "shuffle" }), START - 100).mustPlay).toBeNull()
    expect(must(game({ registered: true, phase: "processing" }), START + 900).mustPlay).toBeNull()
    // the tone stays, whatever the game
    expect(must(null).tone).toBe("at-risk")
  })

  it("treats a key waiting on the ring after a restore as a member at risk: the pallet suspends it the same way", () => {
    for (const ring of ["onboarding", "absent"] as const) {
      const restored = standingOf({ row: ROWS.memberAtRisk, ring }, TAKING_PART)
      expect(restored).toMatchObject({ stage: "finishing", step: "ring", atRisk: true })
      expect(nextGame(restored, game(), TAKING_PART, NOW, RULES)).toMatchObject({ tone: "at-risk", missSuspends: true, mustPlay: { gameIndex: 7 } })
      const skipping = standingOf({ row: ROWS.memberAtRisk, ring }, { state: "skipping" })
      expect(nextGame(skipping, game(), { state: "skipping" }, NOW, RULES).mustPlay).toMatchObject({ sittingOut: true })
    }
    // one the score has not recognised yet is no member to suspend
    const queued = standingOf({ row: ROWS.qualified, ring: "onboarding" }, TAKING_PART)
    expect(queued).toMatchObject({ stage: "finishing", step: "ring", atRisk: false })
    expect(nextGame(queued, game(), TAKING_PART, NOW, RULES)).toMatchObject({ tone: null, missSuspends: false, mustPlay: null })
  })

  it("marks an at-risk member who sits the game out by a skip or an opt-out, for the sheet with Take part again", () => {
    for (const choice of [{ state: "skipping" }, { state: "opted-out" }] as Participation[]) {
      const sitting = standingOf({ row: ROWS.memberAtRisk }, choice)
      expect(nextGame(sitting, game(), choice, NOW, RULES).mustPlay, choice.state).toMatchObject({ sittingOut: true, savable: true })
    }
    // no act of theirs to undo: no choice on record, or a game they left
    const unchosen = standingOf({ row: ROWS.memberAtRisk }, { state: "new" })
    expect(nextGame(unchosen, game(), { state: "new" }, NOW, RULES).mustPlay).toMatchObject({ sittingOut: false, savable: true })
    const left = standingOf({ row: ROWS.memberAtRisk, seat: { list: "players", registration: "Unregistered" } }, TAKING_PART)
    expect(nextGame(left, game(), TAKING_PART, NOW, RULES).mustPlay).toMatchObject({ sittingOut: false, savable: false })
  })

  it("names no game for a member who is not at risk, nor for anyone else", () => {
    for (const row of [ROWS.member, ROWS.candidate, ROWS.qualified, ROWS.suspendedReady, ROWS.external]) {
      expect(nextGame(standingOf({ row }, TAKING_PART), game(), TAKING_PART, NOW, RULES)).toMatchObject({ mustPlay: null, tone: null })
    }
  })

  it("says whether sitting the next game out suspends", () => {
    const suspends = (overrides: Partial<ChainStanding>, standingRules = rules!) => nextGame(playerStanding(chain(overrides), standingRules, TAKING_PART, NOW_MS), game(), TAKING_PART, NOW, RULES).missSuspends
    expect(suspends({ row: ROWS.memberAtRisk })).toBe(true)
    for (const row of [ROWS.member, ROWS.candidate, ROWS.suspendedPlay]) expect(suspends({ row })).toBe(false)
    // never claimed where it cannot be said, or where no miss is recorded
    expect(suspends({ row: ROWS.memberAtRisk }, { ...rules!, absence: null })).toBe(false)
    expect(suspends({ row: ROWS.memberAtRisk, seat: undefined })).toBe(false)
    expect(suspends({ row: ROWS.memberAtRisk, seat: { list: "archived", archivedSince: 1 } })).toBe(false)
    expect(nextGame({ stage: "unknown" }, game(), TAKING_PART, NOW, RULES).missSuspends).toBe(false)
  })

  it("words the line under a game ahead once, as a key", () => {
    const note = (overrides: Partial<ChainStanding>, choice: Participation = TAKING_PART, read: GameRead = game()) =>
      nextGame(standingOf(overrides, choice), read, choice, NOW, RULES).note
    expect(note({ row: ROWS.member })).toBeNull()
    expect(note({ row: ROWS.candidate })).toBeNull()
    expect(note({ row: ROWS.suspendedPlay })).toBe("suspended")
    expect(note({ row: ROWS.suspendedReady, seat: archived() })).toBe("suspended")
    // at risk: which game keeps the Membership, and what missing it does only for a skip or an opt-out
    expect(note({ row: ROWS.memberAtRisk })).toBe("play-this-game")
    expect(note({ row: ROWS.memberAtRisk }, { state: "skipping" })).toBe("missing-suspends")
    expect(note({ row: ROWS.memberAtRisk }, { state: "opted-out" })).toBe("missing-suspends")
    for (const state of ["new", "unknown"] as const) expect(note({ row: ROWS.memberAtRisk }, { state })).toBe("play-this-game")
    // a game they left cannot be played again: no button, and the line says what missing it does
    expect(note({ row: ROWS.memberAtRisk, seat: { list: "players", registration: "Unregistered" } })).toBe("missing-suspends")
    // archived: how to come back, until the player is going again
    expect(note({ row: ROWS.member, seat: archived() }, { state: "new" })).toBe("out")
    expect(note({ row: ROWS.candidate, seat: archived(AT.number - rules!.kickoutDelayBlocks! - 1) }, { state: "new" })).toBe("out")
    expect(note({ row: ROWS.member, seat: archived(AT.number - rules!.kickoutDelayBlocks! - 1) }, { state: "new" })).toBe("removable")
    expect(note({ row: ROWS.member, seat: archived() })).toBeNull()
    expect(note({ row: ROWS.member, seat: archived(AT.number - rules!.kickoutDelayBlocks! - 1) })).toBeNull()
    // only under a game ahead
    expect(note({ row: ROWS.memberAtRisk }, TAKING_PART, { kind: "none", lastIndex: 6, next: null })).toBeNull()
  })

  it("says the running game is the miss that suspends, once it shut without an at-risk member, until it has been played", () => {
    const block = (standing: PlayerStanding, read: GameRead, now: number, choice: Participation = TAKING_PART) => nextGame(standing, read, choice, now, RULES)
    const atRisk = standingOf({ row: ROWS.memberAtRisk }, TAKING_PART)
    // going for the game after, and still told the running one suspends
    expect(block(atRisk, game({ phase: "shuffle" }), START - 100)).toMatchObject({ mode: "upcoming", status: "going", note: "missed-game-suspends", shut, mustPlay: null })
    expect(block(atRisk, game({ phase: "reporting" }), START + 599)).toMatchObject({ note: "missed-game-suspends", shut })
    // with no game after it, under the block that names none
    expect(block(atRisk, game({ phase: "shuffle", next: null }), START - 100)).toMatchObject({ face: "not-scheduled", note: "missed-game-suspends", shut })
    // whatever the choice: a skip, an opt-out, or a game they left
    for (const choice of [{ state: "skipping" }, { state: "opted-out" }] as Participation[]) {
      expect(block(standingOf({ row: ROWS.memberAtRisk }, choice), game({ phase: "shuffle" }), START - 100, choice).note, choice.state).toBe("missed-game-suspends")
    }
    const left = standingOf({ row: ROWS.memberAtRisk, seat: { list: "players", registration: "Unregistered" } }, TAKING_PART)
    expect(block(left, game({ phase: "shuffle" }), START - 100).note).toBe("missed-game-suspends")
    // once played, the miss is the chain's to record: the block is about the game after again
    expect(block(atRisk, game({ phase: "reporting" }), START + 600)).toMatchObject({ note: "play-this-game", shut: null })
    expect(block(atRisk, game({ phase: "processing" }), START + 300)).toMatchObject({ note: "play-this-game", shut: null })
    // in the game, the sign-up still open, or called off: not shut
    expect(block(atRisk, game({ phase: "shuffle", registered: true }), START - 100)).toMatchObject({ note: "play-this-game", shut: null })
    expect(block(atRisk, game(), NOW)).toMatchObject({ note: "play-this-game", shut: null })
    expect(block(atRisk, game({ phase: "cancelling" }), START - 100)).toMatchObject({ shut: null })
    // only for a member the miss suspends
    for (const row of [ROWS.member, ROWS.candidate, ROWS.suspendedPlay]) {
      expect(block(standingOf({ row }, TAKING_PART), game({ phase: "shuffle" }), START - 100).note).not.toBe("missed-game-suspends")
    }
    // the moment a surface hands in says the same
    const moment = { mode: "upcoming" as const, game: after, shut }
    expect(nextGameAt(atRisk, moment, TAKING_PART, START - 100, RULES)).toMatchObject({ note: "missed-game-suspends", shut })
  })

  it("decides the block from the choice alone while the chain standing is unread", () => {
    expect(nextGame({ stage: "unknown" }, game(), TAKING_PART, NOW, RULES)).toMatchObject({ status: "going", action: null, tone: null, optOut: "membership" })
  })
})
