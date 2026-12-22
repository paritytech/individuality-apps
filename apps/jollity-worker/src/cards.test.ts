// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Tests that `slotInputFor` turns what the worker knows into the question that
 * `gameSlot()` of src/card answers.
 *
 * They run with no host, no I/O and no clock. The faces themselves are tested
 * with the protocol. These check that the chain, the stored outcome and what
 * the app reports land on the right face. Importing ./index runs its module
 * code, but its boot guard skips `main()` under vitest.
 */
import { describe, expect, it } from "vitest"
import { ACTION_REGISTER, cardCopy, gameCardNode, gameSlot, IDLE_UI, INTRO, introRuleByPicture, type GameResults, type GameSlot, type RenderNode } from "./card"
import { formatGameTime } from "./card/format"
import { backfillOutcome, endedCard, gameNumber, humanitySignup, keepCount, mergePrize, settledCard, signupUi, signupUiWithHumanity, slotInputFor, welcomeCard } from "./index"
import type { ChainRead, RunningGame } from "./chain"
import { UNSEEN, type Seen, type SeenGame, type StoredOutcome } from "./state"
import type { Participation } from "@individuality/shared-records"
import { RULES, SITUATIONS, standingIn, standingRead } from "./testing/standing"

function strings(node: RenderNode): string[] {
  if (node.tag === "String") return [node.value]
  if (node.tag === "Nil") return []
  if (node.tag === "Button") return [`[${node.value.props.text}]`]
  return node.value.children.flatMap(strings)
}

const PLAY = 1_800_000_000
const at = (secondsBeforePlay: number) => (PLAY - secondsBeforePlay) * 1000

function running(overrides: Partial<RunningGame> = {}): RunningGame {
  return {
    index: 7,
    phase: "registration",
    registrationStarts: PLAY - 90 - 2 * 3600,
    registrationEnds: PLAY - 90,
    gamePlayTime: PLAY,
    playEnds: PLAY + 144,
    reportingEnds: PLAY + 600,
    airdropsScheduled: 1,
    registered: false,
    drawOpen: true,
    ...overrides,
  }
}

function read(overrides: Partial<ChainRead> = {}): ChainRead {
  return { running: running(), upcoming: [], clockOffsetMs: 0, member: false, ...overrides }
}

const known = (overrides: Partial<SeenGame> = {}): SeenGame => ({
  index: 7,
  gamePlayTime: PLAY,
  airdropsScheduled: 1,
  endsAt: PLAY + 600,
  registered: true,
  memberBefore: false,
  ...overrides,
})

const RESULTS: GameResults = {
  endedAt: PLAY + 600,
  passed: true,
  collectables: null,
  prize: null,
  membership: { member: false, justBecameMember: false, gamesToMembership: 2 },
  seen: UNSEEN,
}

function slot(
  chainRead: Parameters<typeof slotInputFor>[1],
  nowMs: number,
  games: SeenGame[] = [],
  outcome: StoredOutcome | null = null,
  seen: Seen = UNSEEN,
) {
  return gameSlot(slotInputFor({ gamePlayTime: PLAY }, chainRead, games, outcome, seen, nowMs))
}

describe("older card drawing works", () => {
  it("keeps drawing the welcome card where it was posted, with How it works", () => {
    // Given
    const welcome = welcomeCard()

    // When
    const drawn = strings(welcome)

    // Then
    expect(drawn).toContain("[How it works]")
  })

  it("draws a card from before the chain reads as ended", () => {
    // Given
    const ended = endedCard()

    // When
    const drawn = strings(ended)

    // Then
    expect(drawn).toEqual(["This game has ended."])
  })
})

describe("humanitySignup works", () => {
  const record = (phase: "registering" | "sent" | "registered" | "failed", gameIndex = 7) =>
    ({ gameIndex, phase, surface: "humanity" as const, at: 0, attempt: 1 })

  it("counts a sign-up Humanity has on the wire or landed as registered, for the card's own game", () => {
    expect(humanitySignup(record("sent"), 7)).toBe("registered")
    expect(humanitySignup(record("registered"), 7)).toBe("registered")
  })

  it("counts one between Humanity's tap and the broadcast as registering", () => {
    expect(humanitySignup(record("registering"), 7)).toBe("registering")
  })

  it("counts nothing after a failure, for another game, or without a record or an index", () => {
    expect(humanitySignup(record("failed"), 7)).toBeNull()
    expect(humanitySignup(record("sent", 8), 7)).toBeNull()
    expect(humanitySignup(null, 7)).toBeNull()
    expect(humanitySignup(record("sent"), undefined)).toBeNull()
  })

  it("marks Register busy while Humanity signs up, and leaves the chat's own sign-up its say", () => {
    expect(signupUiWithHumanity({ kind: "idle" }, "registering", 7, "register")).toEqual({ busy: true, notice: null })
    expect(signupUiWithHumanity({ kind: "idle" }, "registered", 7, "register")).toBe(IDLE_UI)
    expect(signupUiWithHumanity({ kind: "idle" }, null, 7, "register")).toBe(IDLE_UI)
    const busy = signupUiWithHumanity({ kind: "busy", gameIndex: 7, step: "sign" }, "registering", 7, "register")
    expect(busy).toEqual({ busy: true, notice: null })
    const failed = signupUiWithHumanity({ kind: "failed", gameIndex: 7, notice: "no" }, "registering", 7, "register")
    expect(failed.busy).toBe(false)
    expect(failed.notice?.text).toBe("no")
  })
})

describe("the number and the count of a game ahead work", () => {
  const after = (gamePlayTime: number) => ({ gamePlayTime, registrationStarts: gamePlayTime - 7200, registrationEnds: gamePlayTime - 90, reportingEnds: gamePlayTime + 600 })

  it("numbers the game the chain runs by its index, and the games after it on from there", () => {
    // Given
    const scheduled = read({ upcoming: [after(PLAY + 86_400), after(PLAY + 2 * 86_400)] })

    // When / Then
    expect(gameNumber(scheduled, PLAY)).toBe(7)
    expect(gameNumber(scheduled, PLAY + 86_400)).toBe(8)
    expect(gameNumber(scheduled, PLAY + 2 * 86_400)).toBe(9)
  })

  it("numbers the games between games on from the index the chain last ran, and the first game 1", () => {
    // When / Then
    expect(gameNumber(read({ running: null, lastIndex: 7, upcoming: [after(PLAY)] }), PLAY)).toBe(8)
    expect(gameNumber(read({ running: null, lastIndex: null, upcoming: [after(PLAY)] }), PLAY)).toBe(1)
  })

  it("gives no number for a game the read lists nowhere, or whose index it does not say", () => {
    // When / Then
    expect(gameNumber(read(), PLAY + 86_400)).toBeUndefined()
    expect(gameNumber(read({ running: null, upcoming: [after(PLAY)] }), PLAY)).toBeUndefined()
    expect(gameNumber(null, PLAY)).toBeUndefined()
  })

  it("keeps the count it last read for the same game through a read without one, until the next count", () => {
    // Given: a count, then the shuffle that carries none, then the final count
    const counted = read({ running: running({ players: 562 }) })
    const shuffling = read({ running: running({ players: null }) })
    const reported = read({ running: running({ phase: "reporting", players: 560 }) })

    // When
    const kept = keepCount(shuffling, counted)
    const next = keepCount(reported, kept)

    // Then
    expect(kept.running?.players).toBe(562)
    expect(next.running?.players).toBe(560)
  })

  it("keeps no count of another game, and none it never read", () => {
    // When / Then
    expect(keepCount(read({ running: running({ index: 8, players: null }) }), read({ running: running({ players: 562 }) })).running?.players).toBeNull()
    expect(keepCount(read({ running: running({ players: null }) }), null).running?.players).toBeNull()
    expect(keepCount(read({ running: null }), read({ running: running({ players: 562 }) })).running).toBeNull()
  })
})

describe("slotInputFor before the game works", () => {
  it("offers registration until registrationEnds, then closes it for the unregistered", () => {
    // Given
    const unregistered = read()

    // When
    const whileOpen = slot(unregistered, at(7200))
    const afterItCloses = slot(unregistered, at(60))

    // Then
    expect(whileOpen).toEqual({ kind: "register", startAt: PLAY, closesAt: PLAY - 90, number: 7 })
    expect(afterItCloses).toEqual({ kind: "closed", startAt: PLAY, number: 7 })
  })

  it("hands the closed card the next game on the schedule", () => {
    // Given
    const after = { gamePlayTime: PLAY + 86_400, registrationStarts: PLAY + 600, registrationEnds: PLAY + 86_310, reportingEnds: PLAY + 87_000 }
    const scheduled = read({ upcoming: [after] })

    // When
    const closed = slot(scheduled, at(60))
    const open = slot(scheduled, at(7200))

    // Then
    expect(closed).toEqual({ kind: "closed", startAt: PLAY, nextStartAt: PLAY + 86_400, number: 8 })
    expect(open).toEqual({ kind: "register", startAt: PLAY, closesAt: PLAY - 90, number: 7 })
  })

  it("tells the card of the next game that the game before waits for results", () => {
    // Given
    const before = PLAY - 86_400
    const upcoming = [{ gamePlayTime: PLAY, registrationStarts: PLAY - 7200, registrationEnds: PLAY - 90, reportingEnds: PLAY + 600 }]
    const played = (overrides: Partial<RunningGame>) =>
      read({ running: running({ index: 6, gamePlayTime: before, playEnds: before + 144, reportingEnds: before + 600, registered: true, ...overrides }), upcoming })
    const nowMs = (before + 300) * 1000

    // When
    const settling = gameSlot(slotInputFor({ gamePlayTime: PLAY }, played({ phase: "settling" }), [], null, UNSEEN, nowMs))
    const reporting = gameSlot(slotInputFor({ gamePlayTime: PLAY }, played({ phase: "reporting" }), [], null, UNSEEN, nowMs))
    const stillPlaying = gameSlot(slotInputFor({ gamePlayTime: PLAY }, played({ phase: "reporting" }), [], null, UNSEEN, (before + 100) * 1000))
    const notSignedUp = gameSlot(slotInputFor({ gamePlayTime: PLAY }, played({ phase: "settling", registered: false }), [], null, UNSEEN, nowMs))
    const seenSignedUp = gameSlot(
      slotInputFor({ gamePlayTime: PLAY }, played({ phase: "settling", registered: null }), [known({ index: 6, gamePlayTime: before })], null, UNSEEN, nowMs),
    )

    // Then
    expect([settling, reporting, stillPlaying, notSignedUp, seenSignedUp].map((face) => "counting" in face && face.counting === true)).toEqual([
      true,
      true,
      false,
      false,
      true,
    ])
  })

  it("holds the card before sign-up, with no Register, while the prize draw takes no entries", () => {
    // Given
    const closedDraw = read({ running: running({ drawOpen: false }) })
    const unknownDraw = read({ running: running({ drawOpen: null }) })

    // When
    const withClosedDraw = slot(closedDraw, at(7200))
    const withUnknownDraw = slot(unknownDraw, at(7200))

    // Then
    expect(withClosedDraw.kind).toBe("next")
    expect(withUnknownDraw.kind).toBe("register")
  })

  it("shows a registered player registered, then the countdown of the last five minutes", () => {
    // Given
    const registered = read({ running: running({ registered: true }) })

    // When
    const beforeTheCountdown = slot(registered, at(7200))
    const inTheCountdown = slot(registered, at(200))

    // Then
    expect(beforeTheCountdown).toEqual({ kind: "registered", startAt: PLAY, number: 7 })
    expect(inTheCountdown).toEqual({ kind: "starting", startAt: PLAY, number: 7 })
  })

  it("a false or unread registration keeps the card of a player the worker saw registered on Registered", () => {
    // Given
    const unread = read({ running: running({ registered: null }) })

    // When
    const kept = slot(unread, at(3600), [known({ registered: true })])
    const unknown = slot(unread, at(3600), [known({ registered: false })])
    const signedOut = slot(read({ running: running({ registered: false }) }), at(3600), [known({ registered: true })])

    // Then
    expect(kept.kind).toBe("registered")
    expect(unknown.kind).toBe("register")
    expect(signedOut.kind).toBe("registered")
  })

  it("keeps a played player's card pending when PlayerProcess resets the registration row", () => {
    // Given
    const started = PLAY - 300
    const settling = read({
      running: running({
        phase: "settling",
        registered: false,
        gamePlayTime: started,
        registrationEnds: started - 90,
        playEnds: started + 144,
        reportingEnds: started + 600,
      }),
    })
    const played = known({ gamePlayTime: started, endsAt: started + 600, registered: true })

    // When
    const face = gameSlot(slotInputFor({ gamePlayTime: started }, settling, [played], null, UNSEEN, PLAY * 1000))

    // Then
    expect(face.kind).toBe("pending")
  })

  it("keeps the card's confirmed seat in memory when its durable game record was not written", () => {
    // Given
    const seated = read({ running: running({ registered: true }) })
    const unread = read({ running: running({ registered: null }) })
    const first = slotInputFor({ gamePlayTime: PLAY }, seated, [], null, UNSEEN, at(3600))

    // When
    const second = gameSlot(slotInputFor({ gamePlayTime: PLAY }, unread, [], null, UNSEEN, at(3600), first.registered))

    // Then
    expect(second.kind).toBe("registered")
  })

  it("keeps a signed-up player registered while the prize draw takes no entries", () => {
    // Given
    const registeredBeforeTheDraw = read({ running: running({ registered: true, drawOpen: false }) })

    // When
    const face = slot(registeredBeforeTheDraw, at(7200))

    // Then
    expect(face.kind).toBe("registered")
  })

  it("switches to the countdown exactly five minutes out, and closes registration at registrationEnds", () => {
    // Given
    const registered = read({ running: running({ registered: true }) })
    const unregistered = read()

    // When
    const fiveMinutesOut = slot(registered, at(300))
    const justBefore = slot(registered, at(301))
    const atTheClose = slot(unregistered, at(90))
    const beforeTheClose = slot(unregistered, at(91))

    // Then
    expect(fiveMinutesOut.kind).toBe("starting")
    expect(justBefore.kind).toBe("registered")
    expect(atTheClose.kind).toBe("closed")
    expect(beforeTheClose.kind).toBe("register")
  })

  it("reads the time on the chain clock", () => {
    // Given
    const clocksInStep = read()
    const chainTenMinutesBehind = read({ clockOffsetMs: -600_000 })

    // When
    const inStep = slot(clocksInStep, at(60))
    const behind = slot(chainTenMinutesBehind, at(60))

    // Then
    expect(inStep.kind).toBe("closed")
    expect(behind.kind).toBe("register")
  })

  it("follows the window of the schedule while the chain has not created the game yet", () => {
    // Given
    const scheduled = read({
      running: null,
      upcoming: [{ gamePlayTime: PLAY, registrationStarts: PLAY - 3600, registrationEnds: PLAY - 90, reportingEnds: PLAY + 600 }],
    })

    // When
    const beforeItOpens = slot(scheduled, at(7200))
    const afterItOpens = slot(scheduled, at(1800))

    // Then
    expect(beforeItOpens).toEqual({ kind: "next", startAt: PLAY, opensAt: PLAY - 3600 })
    expect(afterItOpens.kind).toBe("register")
  })

  it("carries the games a candidate has left to membership onto the cards of a game ahead and its pending results", () => {
    // Given
    const candidate = { gamesToMembership: 3 }
    const registration = { ...read({ running: running({ phase: "registration" }) }), ...candidate }
    const settling = { ...read({ running: running({ phase: "settling", registered: true }) }), ...candidate }
    const upcoming = {
      ...read({ running: null, upcoming: [{ gamePlayTime: PLAY, registrationStarts: PLAY - 3600, registrationEnds: PLAY - 90, reportingEnds: PLAY + 600 }] }),
      ...candidate,
    }
    const unlisted = { ...read({ running: null }), ...candidate }
    const member = { ...read({ running: running({ phase: "registration" }) }), gamesToMembership: null }

    // When
    const ahead = slot(registration, at(1800))
    const pending = slot(settling, at(-900))
    const listedAhead = slot(upcoming, at(1800))
    const scheduledAhead = slot(unlisted, at(1800))
    const asMember = slot(member, at(1800))

    // Then
    expect(ahead).toMatchObject({ kind: "register", gamesToMembership: 3 })
    expect(pending).toEqual({ kind: "pending", endedAt: PLAY, resultsAt: PLAY + 600, gamesToMembership: 3 })
    expect(listedAhead).toMatchObject({ kind: "register", gamesToMembership: 3 })
    expect(scheduledAhead).toMatchObject({ gamesToMembership: 3 })
    expect(asMember).not.toHaveProperty("gamesToMembership")
  })

  it("says a candidate missed a game they never signed up for in the words it used before the count, while the game settles", () => {
    // Given
    const settling = { ...read({ running: running({ phase: "settling" }) }), gamesToMembership: 3 }

    // When
    const drawn = slot(settling, at(-900))

    // Then
    expect(drawn).toMatchObject({ kind: "missed", reason: "never-registered", gamesToMembership: null })
  })

  it("is cancelled when the chain cancels the game, or two reads in a row list it nowhere", () => {
    // Given
    const cancelledByTheChain = read({ running: running({ phase: "cancelled" }) })
    const listedNowhere = read({ running: null })

    // When
    const cancelled = slot(cancelledByTheChain, at(600))
    const unscheduled = gameSlot(slotInputFor({ gamePlayTime: PLAY }, listedNowhere, [], null, UNSEEN, at(3600), false, listedNowhere))

    // Then
    expect(cancelled).toEqual({ kind: "cancelled", startAt: PLAY })
    expect(unscheduled).toEqual({ kind: "cancelled", startAt: PLAY })
  })

  it("counts down to a game one read lists nowhere, since that read can be a gap", () => {
    // Given
    const listed = read()
    const listedNowhere = read({ running: null })

    // When
    const afterAGap = gameSlot(slotInputFor({ gamePlayTime: PLAY }, listedNowhere, [], null, UNSEEN, at(3600), false, listed))

    // Then
    expect(afterAGap.kind).not.toBe("cancelled")
  })
})

describe("slotInputFor after the game works", () => {
  it("keeps the way in for a registered player while the game plays, and waits while it settles", () => {
    // Given
    const registered = { registered: true }
    const playingRegistered = read({ running: running({ phase: "reporting", ...registered }) })
    const playingUnregistered = read({ running: running({ phase: "reporting" }) })
    const settlingRegistered = read({ running: running({ phase: "settling", ...registered }) })

    // When
    const wayIn = slot(playingRegistered, at(-30))
    const noWayIn = slot(playingUnregistered, at(-30))
    const waiting = slot(settlingRegistered, at(-900))

    // Then
    expect(wayIn.kind).toBe("starting")
    expect(noWayIn.kind).toBe("closed")
    expect(waiting).toEqual({ kind: "pending", endedAt: PLAY, resultsAt: PLAY + 600 })
  })

  it("keeps the way in from the play time until the last turn, then waits for the results", () => {
    // Given
    const reporting = read({ running: running({ phase: "reporting", registered: true }) })

    // When
    const atThePlayTime = slot(reporting, at(0))
    const duringTheLastTurn = slot(reporting, at(-143))
    const afterTheLastTurn = slot(reporting, at(-144))

    // Then
    expect(atThePlayTime.kind).toBe("starting")
    expect(duringTheLastTurn.kind).toBe("starting")
    expect(afterTheLastTurn).toEqual({ kind: "pending", endedAt: PLAY, resultsAt: PLAY + 600 })
  })

  it("waits on a past game the chain has let go when the player signed up for it", () => {
    // Given
    const later = read({ running: running({ index: 8, gamePlayTime: PLAY + 86_400 }) })
    const gamesSignedUp = [known()]
    const gamesNotSignedUp = [known({ registered: false })]

    // When
    const signedUp = slot(later, at(-3600), gamesSignedUp)
    const notSignedUp = slot(later, at(-3600), gamesNotSignedUp)

    // Then
    expect(signedUp.kind).toBe("pending")
    expect(notSignedUp.kind).toBe("missed")
  })

  it("draws a backfilled miss as never registered with no word on the Membership, and a backfilled play as succeeded with Play again", () => {
    // Given
    const memberToday = read({ running: running({ index: 8, gamePlayTime: PLAY + 86_400 }), member: true })
    const skipped = backfillOutcome(7, PLAY, false)
    const attended = backfillOutcome(7, PLAY, true)

    // When
    const miss = slot(memberToday, at(-3600), [], skipped)
    const play = slot(memberToday, at(-3600), [], attended)
    const missLines = strings(gameCardNode(miss, IDLE_UI, PLAY + 3600))
    const playLines = strings(gameCardNode(play, IDLE_UI, PLAY + 3600))

    // Then
    expect(miss).toEqual({ kind: "missed", endedAt: PLAY, reason: "never-registered", member: false, standing: null, gamesToMembership: null })
    expect(play).toMatchObject({ kind: "results", results: { endedAt: PLAY } })
    expect(missLines).toEqual([cardCopy.GAME_ENDED, expect.any(String), cardCopy.MISSED])
    expect(playLines).toEqual(expect.arrayContaining([cardCopy.GAME_SUCCEEDED, cardCopy.PLAY_AGAIN]))
    expect(settledCard(skipped, UNSEEN)).toBe(true)
    expect(settledCard(attended, UNSEEN)).toBe(true)
  })

  it("draws the stored results, with what the app says the player has done", () => {
    // Given
    const nothingRunning = read({ running: null })
    const games = [known()]
    const outcome: StoredOutcome = { cancelled: false, results: RESULTS, gamesToMembership: 2 }
    const seen = { chest: true, draw: false }

    // When
    const drawn = slot(nothingRunning, at(-3600), games, outcome, seen)

    // Then
    expect(drawn).toEqual({ kind: "results", results: { ...RESULTS, endedAt: PLAY, seen } })
  })

  it("draws the stored results over a stale sign-up flag", () => {
    // Given
    const nothingRunning = read({ running: null })
    const games = [known({ registered: false })]
    const outcome: StoredOutcome = { cancelled: false, results: RESULTS, gamesToMembership: 2, gameIndex: 7, registered: false, memberBefore: false }

    // When
    const drawn = slot(nothingRunning, at(-3600), games, outcome)

    // Then
    expect(drawn).toEqual({ kind: "results", results: { ...RESULTS, endedAt: PLAY } })
  })

  it("draws the collectables a player who played but did not pass earned", () => {
    // Given
    const nothingRunning = read({ running: null })
    const outcome: StoredOutcome = { cancelled: false, results: null, gamesToMembership: 2, gameIndex: 7, registered: true, earned: 2 }

    // When
    const reportedByTheChain = slot(nothingRunning, at(-3600), [known()], { ...outcome, reported: true })
    const reportedByTheApp = slot(nothingRunning, at(-3600), [known()], outcome, { ...UNSEEN, report: true })

    // Then
    expect(reportedByTheChain).toMatchObject({ kind: "missed", reason: "not-passed", earned: 2 })
    expect(reportedByTheApp).toMatchObject({ kind: "missed", reason: "not-passed", earned: 2 })
  })

  it("draws a stored miss with the count of the chain, and the standing its outcome stored under the tier stored with it", () => {
    // Given
    const nothingRunning = read({ running: null })
    const outcome: StoredOutcome = { cancelled: false, results: null, gamesToMembership: 3 }
    const tier = { personhoodThreshold: RULES.personhoodThreshold, absence: RULES.absence }
    const seenAsNonMember = [known()]
    const seenAsMember = [known({ memberBefore: true })]
    const unreadChoice = { state: "unknown" } as const

    // When
    const nonMember = slot(nothingRunning, at(-3600), seenAsNonMember, outcome)
    const member = slot(nothingRunning, at(-3600), seenAsMember, { ...outcome, standing: SITUATIONS["member, at risk"], tier })
    const suspended = slot(nothingRunning, at(-3600), seenAsMember, { ...outcome, standing: SITUATIONS["suspended, needs games"], tier })
    const noTier = slot({ ...nothingRunning, standing: standingRead("member") }, at(-3600), seenAsMember, { ...outcome, standing: SITUATIONS["member, at risk"] })
    const brokenTier = slot(nothingRunning, at(-3600), seenAsMember, { ...outcome, standing: SITUATIONS["member, at risk"], tier: { personhoodThreshold: "1" } } as unknown as StoredOutcome)
    // a later read moves no past card: neither a stricter tier of today, nor a Membership removed since
    const laterRules = { ...standingRead("removed"), rules: { ...RULES, absence: { allowedMisses: 0, window: 1 } } }
    const later = slot({ ...nothingRunning, standing: laterRules }, at(-3600), seenAsMember, { ...outcome, standing: SITUATIONS.member, tier })

    // Then
    expect(nonMember).toMatchObject({ kind: "missed", reason: "no-show", gamesToMembership: 3, standing: null })
    expect(member).toMatchObject({ member: true, standing: { ...standingIn("member, at risk", unreadChoice), recent: expect.anything() } })
    expect(member).toMatchObject({ standing: { stage: "member", atRisk: true } })
    expect(suspended).toMatchObject({ member: true, standing: { stage: "suspended" } })
    // no tier stored, no verdict: the card then warns of nothing, whatever the rules of today
    expect(noTier).toMatchObject({ member: true, standing: { stage: "member", atRisk: null } })
    expect(brokenTier).toMatchObject({ member: true, standing: { stage: "member", atRisk: null } })
    expect(later).toMatchObject({ standing: { stage: "member", atRisk: false } })
    expect(RULES.absence).not.toBeNull()
  })

  it("draws an outcome of an older build, which kept two words of its own for the standing, as a plain miss", () => {
    // Given: what a build before this one stored, and a standing that does not parse
    const nothingRunning = { ...read({ running: null }), standing: standingRead("member") }
    const older = { cancelled: false, results: null, gamesToMembership: null, paused: true, missesLeft: 0 } as StoredOutcome
    const broken = { cancelled: false, results: null, gamesToMembership: null, standing: { row: { participant: { recognition: "Nope" } } } } as unknown as StoredOutcome

    // When
    const olderFace = slot(nothingRunning, at(-3600), [known({ memberBefore: true })], older)
    const brokenFace = slot(nothingRunning, at(-3600), [known({ memberBefore: true })], broken)

    // Then
    expect(olderFace).toMatchObject({ kind: "missed", member: true, standing: null })
    expect(brokenFace).toMatchObject({ kind: "missed", member: true, standing: null })
    expect(strings(gameCardNode(olderFace, IDLE_UI, PLAY + 3600)).slice(2)).toEqual([cardCopy.MISSED])
  })

  it("draws a stored miss as not passed when the app says the report landed", () => {
    // Given
    const nothingRunning = read({ running: null })
    const outcome: StoredOutcome = { cancelled: false, results: null, gamesToMembership: 3 }
    const reported: Seen = { chest: true, draw: true, report: true }

    // When
    const face = slot(nothingRunning, at(-3600), [known()], outcome, reported)

    // Then
    expect(face).toMatchObject({ kind: "missed", reason: "not-passed", gamesToMembership: 3 })
  })

  it("draws a stored miss as not passed when the chain held the report", () => {
    // Given
    const nothingRunning = read({ running: null })
    const outcome: StoredOutcome = { cancelled: false, results: null, gamesToMembership: 3, reported: true }

    // When
    const face = slot(nothingRunning, at(-3600), [known()], outcome, UNSEEN)

    // Then
    expect(face).toMatchObject({ kind: "missed", reason: "not-passed", gamesToMembership: 3 })
  })

  it("draws an old miss with the sign-up and membership stored with it", () => {
    // Given
    const outcome: StoredOutcome = { cancelled: false, results: null, gamesToMembership: 3, gameIndex: 7, registered: true, memberBefore: false }
    const memberNow = read({ running: null, member: true })

    // When
    const face = slot(memberNow, at(-30 * 86_400), [], outcome)

    // Then
    expect(face).toMatchObject({ kind: "missed", reason: "no-show", standing: null })
  })

  it("draws a stored cancellation as cancelled", () => {
    // Given
    const nothingRunning = read({ running: null })
    const games = [known()]
    const outcome: StoredOutcome = { cancelled: true, results: null, gamesToMembership: null }

    // When
    const drawn = slot(nothingRunning, at(-3600), games, outcome)

    // Then
    expect(drawn.kind).toBe("cancelled")
  })

  it("keeps the circles of a stored cancellation of a candidate", () => {
    // Given
    const nothingRunning = read({ running: null })
    const outcome: StoredOutcome = { cancelled: true, results: null, gamesToMembership: 3 }

    // When
    const drawn = slot(nothingRunning, at(-3600), [known()], outcome)

    // Then
    expect(drawn).toEqual({ kind: "cancelled", startAt: PLAY, gamesToMembership: 3 })
  })
})

describe("slotInputFor without a chain read fails", () => {
  it("counts down on the guess rather than calling the game cancelled", () => {
    // Given
    const noChainRead = null

    // When
    const guessed = slot(noChainRead, at(600))

    // Then
    expect(guessed.kind).toBe("register")
  })
})

describe("prize merging works", () => {
  const WIN = { amountUsd: 200, ticket: "ab", drawAt: PLAY + 3600, phase: "drawn" as const, won: true, claimable: true }

  it("keeps a win once the claim removes its row", () => {
    // Given
    const claimed = { ...WIN, ticket: "", won: false, claimable: false }

    // When
    const merged = mergePrize(WIN, claimed)

    // Then
    expect(merged).toEqual({ ...WIN, claimable: false })
  })

  it("keeps the amount, the time and the win once the draw is gone", () => {
    // Given
    const gone = { amountUsd: 0, ticket: "", drawAt: PLAY + 600, phase: "over" as const, won: false, claimable: false }

    // When
    const merged = mergePrize(WIN, gone)

    // Then
    expect(merged).toEqual({ ...WIN, phase: "over", claimable: false })
  })

  it("keeps a confirmed claim through later readings", () => {
    // Given
    const claimed = { ...WIN, claimable: false, claimed: true }
    const later = { ...WIN, ticket: "", won: false, claimable: false }

    // When
    const merged = mergePrize(claimed, later)

    // Then
    expect(merged).toEqual(claimed)
  })

  it("takes a fresh reading for a ticket that had not won", () => {
    // Given
    const waiting = { ...WIN, phase: "waiting" as const, won: false, claimable: false }

    // When
    const merged = mergePrize(waiting, WIN)

    // Then
    expect(merged).toEqual(WIN)
  })

  it("closes a stored prize whose draw the chain no longer lists", () => {
    // Given
    const noDraw = null

    // When
    const merged = mergePrize(WIN, noDraw)

    // Then
    expect(merged).toEqual({ ...WIN, phase: "over", claimable: false })
  })
})

describe("sign-up on the card works", () => {
  it("marks Register busy while the sign-up goes and says what failed, on the card of that game alone", () => {
    // Given
    // When
    const busy = signupUi({ kind: "busy", gameIndex: 7, step: "route" }, 7)
    const failed = signupUi({ kind: "failed", gameIndex: 7, notice: "Couldn't sign you up." }, 7)
    const quiet = [signupUi({ kind: "busy", gameIndex: 7, step: "route" }, 8), signupUi({ kind: "sent", gameIndex: 7 }, 7), signupUi({ kind: "idle" }, 7)]

    // Then
    expect(busy).toEqual({ busy: true, notice: null })
    expect(failed).toEqual({ busy: false, notice: { text: "Couldn't sign you up.", tone: "fg.error" } })
    expect(quiet).toEqual([IDLE_UI, IDLE_UI, IDLE_UI])
  })
})

describe("the face of a blocked sign-up works", () => {
  it("is drawn from what the sign-up needs, and not from the words of its notice", () => {
    // Given
    const notice = cardCopy.NOTIFICATIONS_REQUIRED

    // When
    const needing = signupUi({ kind: "failed", gameIndex: 7, notice, needs: "notifications" }, 7, "register")
    const plain = signupUi({ kind: "failed", gameIndex: 7, notice }, 7, "register")

    // Then
    expect(needing.notice).toEqual({ text: notice, blocked: true, tone: "fg.error" })
    expect(plain.notice).toEqual({ text: notice, tone: "fg.error" })
  })

  it("draws the bell line with Settings when the host named the notifications as refused", () => {
    // When
    const ui = signupUi({ kind: "failed", gameIndex: 7, notice: cardCopy.NOTIFICATIONS_REQUIRED, needs: "notifications-refused" }, 7, "register")

    // Then
    expect(ui.notice).toEqual({ text: cardCopy.NOTIFICATIONS_REQUIRED, blocked: true, settings: true, tone: "fg.error" })
  })

  it("greys Settings out while the sign-up is busy", () => {
    // Given
    const refused = signupUi({ kind: "failed", gameIndex: 7, notice: cardCopy.NOTIFICATIONS_REQUIRED, needs: "notifications-refused" }, 7, "register")
    const buttons = (node: RenderNode): RenderNode[] =>
      node.tag === "Nil" || node.tag === "String" ? [] : [...(node.tag === "Button" ? [node] : []), ...node.value.children.flatMap(buttons)]

    // When
    const node = gameCardNode({ kind: "register", startAt: PLAY, closesAt: PLAY - 300 }, { ...refused, busy: true }, PLAY - 1200)

    // Then
    expect(buttons(node).map((button) => button.tag === "Button" && button.value.props)).toContainEqual(
      expect.objectContaining({ clickAction: "jollity.notification-settings", enabled: false }),
    )
  })

  it.each(["alarms", "calendar"] as const)("draws the bell line with no Settings when the sign-up needs the %s", (needs) => {
    // When
    const ui = signupUi({ kind: "failed", gameIndex: 7, notice: "Enable it to join game.", needs }, 7, "register")

    // Then
    expect(ui.notice).toEqual({ text: "Enable it to join game.", blocked: true, tone: "fg.error" })
  })

  it("turns Register off under a username nobody owns", () => {
    // When
    const unowned = signupUi({ kind: "failed", gameIndex: 7, notice: cardCopy.NAME_UNOWNED, needs: "username" }, 7, "register", true)

    // Then
    expect(unowned.notice).toEqual({ text: cardCopy.NAME_UNOWNED, tone: "fg.error", registerOff: true })
    expect(cardCopy.NAME_UNOWNED).toBe("Your username isn't registered. Open your membership card to set it up.")
  })

  it("turns Register off in a host too old to remind, since no tap there can sign up", () => {
    // When
    const outdated = signupUi({ kind: "failed", gameIndex: 7, notice: cardCopy.REMINDERS_UNSUPPORTED, needs: "update" }, 7, "register")

    // Then
    expect(outdated.notice).toEqual({ text: cardCopy.REMINDERS_UNSUPPORTED, tone: "fg.error", registerOff: true })
    expect(cardCopy.REMINDERS_UNSUPPORTED).toBe("Update to new version to join game.")
  })

  it("keeps Register to tap again after a sign-up that failed with nothing to wait on", () => {
    // Given
    const failed = { kind: "failed" as const, gameIndex: 7, notice: cardCopy.SIGN_UP_FAILED }

    // When
    const node = gameCardNode({ kind: "register", startAt: PLAY, closesAt: PLAY - 300 }, signupUi(failed, 7, "register"), PLAY - 1200)

    // Then
    expect(strings(node)).toContain(cardCopy.SIGN_UP_FAILED)
    expect(JSON.stringify(node)).toContain('"clickAction":"jollity.register"')
  })

  it("gives Register back once the name gate no longer finds the username unowned", () => {
    // Given
    const stopped = { kind: "failed" as const, gameIndex: 7, notice: cardCopy.NAME_UNOWNED, needs: "username" as const }

    // When
    const owned = signupUi(stopped, 7, "register", false)

    // Then
    expect(owned).toEqual(IDLE_UI)
  })

  it("asks for nothing on the closed face, where turning the notifications on cannot help, and still says the tap came late", () => {
    // Given
    const needing = { kind: "failed" as const, gameIndex: 7, notice: cardCopy.NOTIFICATIONS_REQUIRED, needs: "notifications" as const }
    const late = { kind: "failed" as const, gameIndex: 7, notice: cardCopy.REGISTRATION_CLOSED_NOTICE }

    // When
    const onClosed = signupUi(needing, 7, "closed")
    const lateOnClosed = signupUi(late, 7, "closed")

    // Then
    expect(onClosed).toEqual(IDLE_UI)
    expect(lateOnClosed.notice).toEqual({ text: cardCopy.REGISTRATION_CLOSED_NOTICE, tone: "fg.error" })
  })
})

describe("sign-up on the card of a registered player works", () => {
  it("draws no failed sign-up under the slab once the player is registered", () => {
    // Given: the chat's own sign-up failed while the app's landed
    const failed = { kind: "failed" as const, gameIndex: 7, notice: cardCopy.SIGN_UP_FAILED }

    // When
    const faces = (["registered", "starting", "pending"] as const).map((kind) => signupUi(failed, 7, kind))
    const node = gameCardNode({ kind: "registered", startAt: PLAY }, signupUi(failed, 7, "registered"), PLAY - 600)
    const onRegister = signupUi(failed, 7, "register")

    // Then
    expect(faces).toEqual([IDLE_UI, IDLE_UI, IDLE_UI])
    expect(strings(node)).not.toContain(cardCopy.SIGN_UP_FAILED)
    expect(onRegister.notice).toEqual({ text: cardCopy.SIGN_UP_FAILED, tone: "fg.error" })
  })
})

describe("finding an intro rule by its picture works", () => {
  it("finds every rule that has a picture by the path of that picture", () => {
    // Given
    const pictured = INTRO.filter((rule) => rule.image)

    // When
    const found = pictured.map((rule) => introRuleByPicture(rule.image!.path))

    // Then
    expect(found).toEqual(pictured)
  })

  it.each([
    ["a path no rule names", "chat-intro/gone.png"],
    ["a number", 0],
    ["nothing", undefined],
  ])("finds nothing for %s", (_label, path) => {
    // When
    const found = introRuleByPicture(path)

    // Then
    expect(found).toBeNull()
  })
})

describe("the slide of Register works", () => {
  type Slide = Extract<RenderNode, { tag: "SlideToConfirm" }>
  const slot = { kind: "register" as const, startAt: PLAY, closesAt: PLAY - 90 }
  const now = PLAY - 3600

  function find(node: RenderNode, tag: RenderNode["tag"]): RenderNode[] {
    if (node.tag === "Nil" || node.tag === "String") return []
    return [...(node.tag === tag ? [node] : []), ...node.value.children.flatMap((child) => find(child, tag))]
  }

  it("asks a host that draws one for a slide, with the time on its second line, in place of the Register pill", () => {
    // When
    const node = gameCardNode(slot, IDLE_UI, now, { slide: true })

    // Then
    const [slide] = find(node, "SlideToConfirm") as Slide[]
    expect(find(node, "Button")).toEqual([])
    expect(slide!.value.props).toEqual({
      text: cardCopy.SLIDE_TO_REGISTER,
      secondaryText: formatGameTime(PLAY),
      confirmedText: cardCopy.REGISTERED,
      variant: undefined,
      accent: "fg.warning",
      enabled: true,
      loading: false,
      confirmed: false,
      confirmAction: ACTION_REGISTER,
    })
  })

  it("sends the same action as the Register button it falls back to", () => {
    // When
    const [pill] = find(gameCardNode(slot, IDLE_UI, now), "Button")
    const [slide] = find(gameCardNode(slot, IDLE_UI, now, { slide: true }), "SlideToConfirm") as Slide[]

    // Then
    expect(pill!.tag === "Button" && pill!.value.props.clickAction).toBe(slide!.value.props.confirmAction)
  })

  it("loads and takes no slide while the sign-up is busy", () => {
    // When
    const [slide] = find(gameCardNode(slot, { busy: true, notice: null }, now, { slide: true }), "SlideToConfirm") as Slide[]

    // Then
    expect(slide!.value.props).toMatchObject({ loading: true, confirmAction: undefined })
  })

  it("keeps the pill where Register is off or blocked, whose look says why", () => {
    // Given
    const off = { busy: false, notice: { text: cardCopy.NAME_UNOWNED, tone: "fg.error" as const, registerOff: true } }
    const blocked = { busy: false, notice: { text: cardCopy.NOTIFICATIONS_REQUIRED, blocked: true as const, tone: "fg.error" as const } }

    // When / Then
    for (const ui of [off, blocked]) {
      expect(find(gameCardNode(slot, ui, now, { slide: true }), "SlideToConfirm")).toEqual([])
      expect(gameCardNode(slot, ui, now, { slide: true })).toEqual(gameCardNode(slot, ui, now))
    }
  })
})

describe("the weekly sign-up on the card", () => {
  const actions = (node: RenderNode): string[] => {
    if (node.tag === "String" || node.tag === "Nil") return []
    if (node.tag === "Button") return [node.value.props.clickAction ?? ""]
    return node.value.children.flatMap(actions)
  }
  const participationActions = (node: RenderNode) => actions(node).filter((name) => name.startsWith("jollity.participation"))
  const registered = gameSlot({ game: { id: "7", status: "scheduled", startAt: PLAY }, registered: true, results: null, nowSeconds: PLAY - 86_400, member: false, window: { opensAt: PLAY - 2 * 86_400, closesAt: PLAY - 90 } })
  const opening = gameSlot({ game: { id: "7", status: "scheduled", startAt: PLAY }, registered: false, results: null, nowSeconds: PLAY - 86_400, member: false, window: { opensAt: PLAY - 3600, closesAt: PLAY - 90 } })
  const open = gameSlot({ game: { id: "7", status: "scheduled", startAt: PLAY }, registered: false, results: null, nowSeconds: PLAY - 86_400, member: false, window: { opensAt: PLAY - 2 * 86_400, closesAt: PLAY - 90 } })
  const starting = gameSlot({ game: { id: "7", status: "scheduled", startAt: PLAY }, registered: true, results: null, nowSeconds: PLAY - 30, member: false, window: { opensAt: PLAY - 2 * 86_400, closesAt: PLAY - 90 } })
  const takingPart = (game: Extract<Participation, { state: "taking-part" }>["game"]): Participation => ({ state: "taking-part", game })
  const OUT: Participation = { state: "opted-out" }
  const HELD: Participation = { state: "opted-out-held" }
  const SKIPPING: Participation = { state: "skipping" }
  const SKIPPING_HELD: Participation = { state: "skipping-held" }

  const textProps = (node: RenderNode, line: string): unknown => {
    if (node.tag === "String" || node.tag === "Nil") return undefined
    if (node.tag === "Text" && strings(node)[0] === line) return node.value.props
    return node.value.children.map((child) => textProps(child, line)).find((found) => found !== undefined)
  }
  // Words of how the worker or the chain does it, which no player reads.
  const MECHANICS = /automatic|registration|register|sign-up|signed up|the list/i

  it("words the weekly games in the player's words", () => {
    expect(cardCopy.OPT_OUT).toBe("Opt out of Polkadot membership")
    expect(cardCopy.GOING).toBe("You're going")
    expect(cardCopy.ILL_JOIN_AGAIN).toBe("I'll join again")
    expect(cardCopy.PLAY_AFTER_ALL).toBe("Play after all")
    expect(cardCopy.SKIPPING).toBe("Skipping this game")
    for (const line of [cardCopy.OPT_OUT, cardCopy.GOING, cardCopy.ILL_JOIN_AGAIN, cardCopy.PLAY_AFTER_ALL, cardCopy.SKIPPING, cardCopy.AUTO_SIGN_UP_FAILED]) expect(line).not.toMatch(/automatic|registration|the list/i)
  })

  it("no longer says how a player stands in the words the card had before", () => {
    const copy: Record<string, unknown> = { ...cardCopy }
    for (const gone of ["SEE_YOU_SOON", "LEFT_TO_JOIN", "OPTED_OUT", "OPT_BACK_IN", "GAMES_LEFT"]) expect(copy[gone]).toBeUndefined()
  })

  it.each<[string, Participation]>([
    ["a game the worker signed the player up for", takingPart("signed-up-automatically")],
    ["a game the player signed up for themselves", takingPart("registered")],
  ])("shows the same card on %s, with Opt out of Polkadot membership as its one quiet line", (_case, participation) => {
    const node = gameCardNode(registered, { ...IDLE_UI, participation }, PLAY - 86_400)
    expect(registered.kind).toBe("registered")
    expect(strings(node)).toEqual(strings(gameCardNode(registered, { ...IDLE_UI, participation: takingPart("registered") }, PLAY - 86_400)))
    expect(strings(node)).toEqual(expect.arrayContaining([cardCopy.GOING, cardCopy.OPT_OUT]))
    expect(strings(node).filter((line) => !line.startsWith("[")).join(" ")).not.toMatch(MECHANICS)
    expect(participationActions(node)).toEqual(["jollity.participation.opt-out"])
    expect(actions(node).join()).not.toContain("auto-signup")
  })

  /** The card and the line under it, when the face draws one: the line is outside the card. */
  const underCard = (node: RenderNode): { card: RenderNode; line: RenderNode } | null => {
    if (node.tag !== "Column") return null
    // the line follows the card with no spacer between them, so it reads as the card's own
    const [card, line] = node.value.children
    if (node.value.children.length !== 2 || card === undefined || line?.tag !== "Box" || !strings(line).includes(cardCopy.OPT_OUT)) return null
    return { card, line }
  }

  it("draws Opt out of Polkadot membership under the card, outside it, centred and in the quietest ink, the whole line taking the tap", () => {
    const node = gameCardNode(registered, { ...IDLE_UI, participation: takingPart("registered") }, PLAY - 86_400)
    expect(textProps(node, cardCopy.OPT_OUT)).toEqual({ style: "body.small.regular", color: "fg.tertiary" })
    const split = underCard(node)
    expect(split).not.toBeNull()
    if (split === null || node.tag !== "Column") return
    expect(node.value.props.horizontalAlignment).toBe("center")
    expect(strings(split.card)).not.toContain(cardCopy.OPT_OUT)
    expect(strings(split.card)).toContain(cardCopy.GOING)
    if (split.line.tag !== "Box") return
    expect(split.line.value.props.contentAlignment).toBe("center")
    // held to a line's height, not the button's, so it sits just under the card
    expect(split.line.value.modifiers).toContainEqual({ tag: "height", value: 28 })
    const lineColumn = split.line.value.children.find((child) => child.tag === "Column")
    expect(lineColumn?.tag === "Column" && lineColumn.value.props.horizontalAlignment).toBe("center")
    const find = (n: RenderNode): RenderNode | undefined => {
      if (n.tag === "String" || n.tag === "Nil") return undefined
      if (n.tag === "Box" && strings(n).includes(cardCopy.OPT_OUT)) return n
      return n.value.children.map(find).find((found) => found !== undefined)
    }
    const link = find(node)
    expect(link?.tag).toBe("Box")
    if (link?.tag !== "Box") return
    expect(link.value.modifiers).toContainEqual({ tag: "fillWidth", value: true })
    const tap = link.value.children.find((child) => child.tag === "Button")
    expect(tap?.tag === "Button" && tap.value.props).toMatchObject({ variant: "text", clickAction: "jollity.participation.opt-out", enabled: true })
    expect(tap?.tag === "Button" && tap.value.props.text.trim()).toBe("")
    expect(tap?.tag === "Button" && tap.value.modifiers).toContainEqual({ tag: "fillWidth", value: true })
  })

  it("draws nothing of the weekly games for a new player, or while the standing is unknown", () => {
    for (const participation of [undefined, { state: "new" }, { state: "unknown" }] as const) {
      for (const slot of [opening, open, registered]) {
        const node = gameCardNode(slot, { ...IDLE_UI, participation }, PLAY - 86_400)
        expect(participationActions(node)).toEqual([])
        expect(strings(node)).not.toContain(cardCopy.OPT_OUT)
        expect(strings(node)).not.toContain(cardCopy.SKIPPING)
      }
    }
  })

  // The button rule: I'll be there only for a player who never signed up and
  // one whose automatic sign-up gave up on the game; a player the worker
  // signs up reads that they are going from the start.
  it.each<[string, GameSlot, Participation | undefined, number, string | null, string | null, string[]]>([
    ["never signed up, before sign-up opens", opening, undefined, PLAY - 86_400, null, null, []],
    ["never signed up, sign-up open", open, { state: "new" }, PLAY - 86_400, null, cardCopy.ILL_BE_THERE, ["jollity.register"]],
    ["the worker's player, before sign-up opens", opening, takingPart("none"), PLAY - 86_400, cardCopy.GOING, null, ["jollity.participation.opt-out"]],
    ["the worker's player, sign-up open, before its sign-up landed", open, takingPart("signing"), PLAY - 86_400, cardCopy.GOING, null, ["jollity.participation.opt-out"]],
    ["the worker's player, sign-up open, with none of its own yet", open, takingPart("none"), PLAY - 86_400, cardCopy.GOING, null, ["jollity.participation.opt-out"]],
    ["the worker's player, after its sign-up landed", registered, takingPart("signed-up-automatically"), PLAY - 86_400, cardCopy.GOING, null, ["jollity.participation.opt-out"]],
    ["the worker's player, whose sign-up gave up on the game", open, takingPart("gave-up"), PLAY - 86_400, null, cardCopy.ILL_BE_THERE, ["jollity.register", "jollity.participation.opt-out"]],
    ["a player who skips, before sign-up opens", opening, SKIPPING, PLAY - 86_400, cardCopy.SKIPPING, cardCopy.PLAY_AFTER_ALL, ["jollity.participation.take-part", "jollity.participation.opt-out"]],
    ["a player who skips, sign-up open", open, SKIPPING, PLAY - 86_400, cardCopy.SKIPPING, cardCopy.PLAY_AFTER_ALL, ["jollity.participation.take-part", "jollity.participation.opt-out"]],
    ["a player who skips, on the list", registered, SKIPPING_HELD, PLAY - 86_400, cardCopy.SKIPPING, cardCopy.PLAY_AFTER_ALL, ["jollity.participation.take-part", "jollity.participation.opt-out"]],
    ["a player who opted out, before sign-up opens", opening, OUT, PLAY - 86_400, null, cardCopy.ILL_JOIN_AGAIN, ["jollity.participation.take-part"]],
    ["a player who opted out, sign-up open", open, OUT, PLAY - 86_400, null, cardCopy.ILL_JOIN_AGAIN, ["jollity.register"]],
    ["a player who opted out, on the list", registered, HELD, PLAY - 86_400, null, cardCopy.ILL_JOIN_AGAIN, ["jollity.participation.take-part"]],
    ["a player who is in, once the game is on", starting, takingPart("registered"), PLAY + 10, cardCopy.LIVE_NOW, cardCopy.START_PLAYING, ["jollity.open"]],
  ])("shows %s the line and the one button the rule gives", (_case, slot, participation, now, line, button, taps) => {
    const node = gameCardNode(slot, { ...IDLE_UI, participation }, now)
    const statuses = [cardCopy.GOING, cardCopy.LIVE_NOW, cardCopy.SKIPPING]
    const pills = [cardCopy.ILL_BE_THERE, cardCopy.ILL_JOIN_AGAIN, cardCopy.PLAY_AFTER_ALL, cardCopy.START_PLAYING]
    expect(strings(node).filter((shown) => statuses.includes(shown))).toEqual(line === null ? [] : [line])
    expect(strings(node).filter((shown) => pills.includes(shown))).toEqual(button === null ? [] : [button])
    expect(actions(node).filter((name) => name !== "")).toEqual(taps)
    expect(strings(node).join(" ")).not.toMatch(/You've opted out|Opt back in|See you soon|Left to join/)
  })

  it("shows the face of a player who is going, not I'll be there, at once while their own sign-up runs", () => {
    const node = gameCardNode(open, { busy: true, notice: null, participation: { state: "new" } }, PLAY - 86_400)
    expect(strings(node)).toContain(cardCopy.GOING)
    expect(strings(node)).not.toContain(cardCopy.ILL_BE_THERE)
  })

  it("keeps a failed try of the worker's, which it makes again, off the card of a player it signs up, and keeps what blocks it", () => {
    const participation = takingPart("signing")
    const failed = gameCardNode(open, { ...signupUi({ kind: "failed", gameIndex: 7, notice: cardCopy.SIGN_UP_FAILED, auto: true }, 7), participation }, PLAY - 86_400)
    expect(strings(failed)).toEqual(expect.arrayContaining([cardCopy.GOING, cardCopy.OPT_OUT]))
    expect(strings(failed)).not.toContain(cardCopy.AUTO_SIGN_UP_FAILED)
    const blocked = gameCardNode(open, { ...signupUi({ kind: "failed", gameIndex: 7, notice: cardCopy.NOTIFICATIONS_REQUIRED, needs: "notifications" }, 7), participation }, PLAY - 86_400)
    expect(strings(blocked)).toEqual(expect.arrayContaining([cardCopy.GOING, cardCopy.NOTIFICATIONS_REQUIRED]))
    // the notice is in the card; the line is under it
    expect(strings(underCard(blocked)?.card ?? blocked)).not.toContain(cardCopy.OPT_OUT)
    expect(underCard(blocked)).not.toBeNull()
  })

  it("says so under the card of I'll be there of a player whose sign-up gave up, and under the slide", () => {
    const stopped = takingPart("gave-up")
    const plain = gameCardNode(open, { ...IDLE_UI, participation: stopped }, PLAY - 86_400)
    expect(strings(plain)).toContain(cardCopy.OPT_OUT)
    expect(underCard(plain)).not.toBeNull()
    expect(underCard(gameCardNode(open, { ...IDLE_UI, participation: stopped }, PLAY - 86_400, { slide: true }))).not.toBeNull()
  })

  it("draws a player who opted out the card of one who never signed up, but for the words of the button, with no opt-out line", () => {
    const never = gameCardNode(open, { ...IDLE_UI, participation: { state: "new" } }, PLAY - 86_400)
    const out = gameCardNode(open, { ...IDLE_UI, participation: OUT }, PLAY - 86_400)
    expect(strings(out)).toEqual(strings(never).map((line) => (line === cardCopy.ILL_BE_THERE ? cardCopy.ILL_JOIN_AGAIN : line)))
    expect(strings(out)).not.toContain(cardCopy.OPT_OUT)
    expect(actions(out)).toEqual(["jollity.register"])
  })

  it("shows a game the worker gave up on as any game ahead, I'll be there with the quiet line, and not the failure of its last try (verification 2)", () => {
    const stopped = takingPart("gave-up")
    // from the stored state alone, as after a restart
    const plain = gameCardNode(open, { ...IDLE_UI, participation: stopped }, PLAY - 86_400)
    const never = strings(gameCardNode(open, { ...IDLE_UI, participation: { state: "new" } }, PLAY - 86_400))
    expect(strings(plain).slice(0, never.length)).toEqual(never)
    expect(strings(plain).slice(never.length)).toContain(cardCopy.OPT_OUT)
    expect(actions(plain)).toEqual(expect.arrayContaining(["jollity.register", "jollity.participation.opt-out"]))
    expect(strings(plain).filter((line) => !line.startsWith("[")).join(" ")).not.toMatch(MECHANICS)
    const failed = gameCardNode(open, { ...signupUi({ kind: "failed", gameIndex: 7, notice: cardCopy.SIGN_UP_FAILED, auto: true }, 7), participation: stopped }, PLAY - 86_400)
    expect(strings(failed)).not.toContain(cardCopy.AUTO_SIGN_UP_FAILED)
    expect(strings(failed)).toContain(cardCopy.OPT_OUT)
    // a blocked notice keeps what it waits on
    const blocked = gameCardNode(open, { ...signupUi({ kind: "failed", gameIndex: 7, notice: cardCopy.NOTIFICATIONS_REQUIRED, needs: "notifications", auto: true }, 7), participation: stopped }, PLAY - 86_400)
    expect(strings(blocked)).toContain(cardCopy.NOTIFICATIONS_REQUIRED)
  })

  it("shows a player who opted out while on the list no line and no way in but I'll join again, which signs nothing", () => {
    for (const [slot, now] of [[registered, PLAY - 86_400]] as const) {
      const node = gameCardNode(slot, { ...IDLE_UI, participation: HELD }, now)
      expect(strings(node)).toContain(cardCopy.ILL_JOIN_AGAIN)
      expect(strings(node)).not.toContain(cardCopy.PLAY_AFTER_ALL)
      expect(strings(node)).not.toContain(cardCopy.GOING)
      expect(strings(node)).not.toContain(cardCopy.LIVE_NOW)
      expect(strings(node)).not.toContain(cardCopy.START_PLAYING)
      expect(strings(node)).not.toContain(cardCopy.OPT_OUT)
      expect(actions(node)).toEqual(["jollity.participation.take-part"])
    }
  })

  it("says a player skips the game in one line, with Play after all, before the window opens and in it, and keeps the opt-out line under the card", () => {
    for (const slot of [opening, open]) {
      const node = gameCardNode(slot, { ...IDLE_UI, participation: SKIPPING }, PLAY - 86_400)
      expect(strings(node)).toEqual(expect.arrayContaining([cardCopy.SKIPPING, cardCopy.PLAY_AFTER_ALL, cardCopy.OPT_OUT]))
      expect(underCard(node)).not.toBeNull()
      expect(strings(underCard(node)?.card ?? node)).toEqual(expect.arrayContaining([cardCopy.SKIPPING, cardCopy.PLAY_AFTER_ALL]))
      expect(strings(node)).not.toContain(cardCopy.ILL_BE_THERE)
      expect(participationActions(node)).toEqual(["jollity.participation.take-part", "jollity.participation.opt-out"])
    }
  })

  it("shows a player who skips a game they are on the list of only that, with no countdown and no way in but Play after all", () => {
    // the card of a game ahead keeps the opt-out line under it; the start of the game does not
    const ahead = gameCardNode(registered, { ...IDLE_UI, participation: SKIPPING_HELD }, PLAY - 86_400)
    expect(participationActions(ahead)).toEqual(["jollity.participation.take-part", "jollity.participation.opt-out"])
    expect(underCard(ahead)).not.toBeNull()
    expect(strings(underCard(ahead)?.card ?? ahead)).not.toContain(cardCopy.OPT_OUT)
    for (const [slot, now] of [[registered, PLAY - 86_400]] as const) {
      const node = gameCardNode(slot, { ...IDLE_UI, participation: SKIPPING_HELD }, now)
      expect(strings(node)).toEqual(expect.arrayContaining([cardCopy.SKIPPING, cardCopy.PLAY_AFTER_ALL]))
      expect(strings(node)).not.toContain(cardCopy.ILL_JOIN_AGAIN)
      expect(strings(node)).not.toContain(cardCopy.GOING)
      expect(strings(node)).not.toContain(cardCopy.START_PLAYING)
      expect(actions(node)).toEqual(slot === registered ? ["jollity.participation.take-part", "jollity.participation.opt-out"] : ["jollity.participation.take-part"])
    }
  })

  it("offers a player the chain still holds for a game that is on Start playing, opted out or skipping, which takes part again as it opens the game", () => {
    // live from a minute before its start, as for a player who is in
    for (const [participation, now] of [[HELD, PLAY - 30], [HELD, PLAY + 10], [SKIPPING_HELD, PLAY - 30], [SKIPPING_HELD, PLAY + 10]] as const) {
      const node = gameCardNode(starting, { ...IDLE_UI, participation }, now)
      expect(strings(node)).toEqual(expect.arrayContaining([cardCopy.LIVE_NOW, cardCopy.START_PLAYING]))
      expect(strings(node)).not.toContain(cardCopy.ILL_JOIN_AGAIN)
      expect(strings(node)).not.toContain(cardCopy.PLAY_AFTER_ALL)
      expect(actions(node)).toEqual(["jollity.open"])
    }
  })

  it("leaves out the foot of a card that has neither a count nor where the player stands, and keeps it for one who is going", () => {
    // the players column of the foot, pinned to its width
    const hasFoot = (node: RenderNode): boolean => {
      if (node.tag === "String" || node.tag === "Nil" || node.tag === "Button" || node.tag === "Text") return false
      const pinned = (node.value as { modifiers?: { tag: string; value: unknown }[] }).modifiers?.some((m) => m.tag === "width" && m.value === 116) === true
      return pinned || node.value.children.some(hasFoot)
    }
    const signsUp = gameCardNode(open, { ...IDLE_UI, participation: OUT }, PLAY - 86_400)
    expect(strings(signsUp)).toContain(cardCopy.ILL_JOIN_AGAIN)
    expect(hasFoot(signsUp)).toBe(false)
    const going = gameCardNode(open, { ...IDLE_UI, participation: takingPart("signing") }, PLAY - 86_400)
    expect(strings(going)).toContain(cardCopy.GOING)
    expect(hasFoot(going)).toBe(true)
  })

  it("tells a player who takes part they are going before the window opens, with the opt-out under it", () => {
    const node = gameCardNode(opening, { ...IDLE_UI, participation: takingPart("none") }, PLAY - 86_400)
    expect(strings(node)).toEqual(expect.arrayContaining([cardCopy.GOING, cardCopy.OPT_OUT]))
    expect(strings(node)).not.toContain(cardCopy.ILL_BE_THERE)
  })

  it("offers a brand-new account Join the weekly game, before the window opens and while it is open, and never I'll be there or the slide", () => {
    const fresh = { ...IDLE_UI, participation: { state: "new" } as Participation, standing: standingIn("new", { state: "new" }) }
    const ahead = gameCardNode(opening, fresh, PLAY - 86_400)
    expect(strings(ahead)).toContain(cardCopy.JOIN_WEEKLY_GAME)
    expect(actions(ahead)).toEqual(["jollity.participation.join"])
    for (const options of [undefined, { slide: true }]) {
      const now = gameCardNode(open, fresh, PLAY - 86_400, options)
      expect(strings(now)).toContain(cardCopy.JOIN_WEEKLY_GAME)
      expect(strings(now)).not.toContain(cardCopy.ILL_BE_THERE)
      expect(actions(now)).toEqual(["jollity.participation.join"])
    }
    // the tap took: going at once, with the opt-out under it
    const joined = gameCardNode(opening, { ...fresh, participation: takingPart("none"), standing: standingIn("new", takingPart("none")) }, PLAY - 86_400)
    expect(strings(joined)).toEqual(expect.arrayContaining([cardCopy.GOING, cardCopy.OPT_OUT_GAMES]))
    expect(strings(joined)).not.toContain(cardCopy.JOIN_WEEKLY_GAME)
  })

  it("keeps the camera line beside it", () => {
    const node = gameCardNode(registered, { ...IDLE_UI, camera: "off", participation: takingPart("registered") }, PLAY - 86_400)
    expect(strings(node)).toEqual(expect.arrayContaining([cardCopy.CAMERA_OFF, cardCopy.OPT_OUT]))
  })
  it("words a sign-up the worker tried that failed apart from the player's own, and leaves a reminder notice as it is", () => {
    expect(signupUi({ kind: "failed", gameIndex: 7, notice: cardCopy.SIGN_UP_FAILED, auto: true }, 7).notice?.text).toBe(cardCopy.AUTO_SIGN_UP_FAILED)
    expect(cardCopy.AUTO_SIGN_UP_FAILED).not.toBe(cardCopy.SIGN_UP_FAILED)
    expect(signupUi({ kind: "failed", gameIndex: 7, notice: cardCopy.SIGN_UP_FAILED }, 7).notice?.text).toBe(cardCopy.SIGN_UP_FAILED)
    expect(signupUi({ kind: "failed", gameIndex: 7, notice: cardCopy.NOTIFICATIONS_REQUIRED, needs: "notifications", auto: true }, 7).notice?.text).toBe(cardCopy.NOTIFICATIONS_REQUIRED)
  })
})
