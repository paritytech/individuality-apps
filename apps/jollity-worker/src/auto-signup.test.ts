// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * The rules of the weekly sign-up, as a table: what the poll does about the
 * game the chain holds in every state it can be in, when a sign-up the chain
 * shows counts as the player taking part, and what one try leaves for the next.
 */
import { describe, expect, it } from "vitest"
import { participation, type GameRegistration, type Participation } from "@individuality/shared-records"
import {
  AUTO_SIGNUP_BACKOFF_MS,
  AUTO_SIGNUP_CLOSE_MARGIN_MS,
  AUTO_SIGNUP_LAST_TRY_LEAD_MS,
  AUTO_SIGNUP_RESTORE_WAIT_MS,
  AUTO_SIGNUP_TRIES,
  afterTry,
  autoSignupDecision,
  claimTry,
  cutShort,
  parseAutoSignup,
  takesOverFailedTap,
  tookPartSeen,
  type AutoSignupInput,
  type AutoSignupRecord,
} from "./auto-signup"
import type { PlayerStanding } from "@individuality/standing"
import type { ChainRead, RunningGame } from "./chain"

const NOW = 1_800_000_000_000
const OPEN_FOR = 3600

function game(overrides: Partial<RunningGame> = {}): RunningGame {
  const registrationEnds = NOW / 1000 + OPEN_FOR
  return {
    index: 7,
    phase: "registration",
    registrationStarts: registrationEnds - 7200,
    registrationEnds,
    gamePlayTime: registrationEnds + 90,
    playEnds: registrationEnds + 300,
    reportingEnds: registrationEnds + 900,
    airdropsScheduled: 1,
    registered: false,
    drawOpen: true,
    ...overrides,
  }
}

const read = (running: RunningGame | null = game(), overrides: Partial<ChainRead> = {}): ChainRead => ({
  running,
  upcoming: [],
  clockOffsetMs: 0,
  member: null,
  ...overrides,
})

const ON: AutoSignupRecord = { tookPartAt: 1 }
const TAKING_PART: Participation = { state: "taking-part", game: "signing" }
const record = (phase: GameRegistration["phase"], surface: GameRegistration["surface"] = "chat", gameIndex = 7): GameRegistration => ({
  gameIndex,
  phase,
  surface,
  at: NOW,
  attempt: 1,
})

/** The one state that acts: taking part, the window open, the player out, nothing on its way. */
const MEMBER = { stage: "member" } as PlayerStanding
const acting: AutoSignupInput = { standing: TAKING_PART, membership: MEMBER, choice: ON, read: read(), nowMs: NOW, record: null, humanity: null, restoring: false, signup: { kind: "idle" } }
const decide = (overrides: Partial<AutoSignupInput>) => autoSignupDecision({ ...acting, ...overrides })
const tried = (game: Partial<AutoSignupRecord["game"]> & { tries: number }): AutoSignupRecord => ({ ...ON, game: { index: 7, retryAt: 0, ...game } })

describe("the weekly sign-up decides", () => {
  it("signs up while the player takes part, the window is open, the player is out and nothing is on its way", () => {
    expect(autoSignupDecision(acting)).toEqual({ act: "sign-up", gameIndex: 7, tries: 0 })
  })

  it.each<[string, Partial<AutoSignupInput>, string]>([
    // the standing
    ["the player is new to the weekly games", { standing: { state: "new" }, choice: null }, "off"],
    ["the player opted out", { standing: { state: "opted-out" } }, "off"],
    ["the player opted out and is still on the list", { standing: { state: "opted-out-held" } }, "off"],
    ["the player skips this game", { standing: { state: "skipping" } }, "off"],
    ["the player skips this game and is on the list", { standing: { state: "skipping-held" } }, "off"],
    ["the standing is unknown", { standing: { state: "unknown" } }, "unread"],
    ["Jollity's record could not be read", { choice: undefined }, "unread"],
    // the owner's call of 22 Dec: a removed Membership takes no automatic sign-up
    ["the Membership was removed", { membership: { stage: "removed" } as PlayerStanding }, "off"],
    // a Membership never read may be removed: nothing is signed in its name
    ["where the player stands on the chain was never read", { membership: undefined }, "unread"],
    // the chain
    ["the chain could not be read", { read: null }, "no-read"],
    ["no game is scheduled", { read: read(null) }, "no-game"],
    ["a game is scheduled but not created, so its window is not open", { read: read(null, { upcoming: [{ gamePlayTime: 1, registrationStarts: 1, registrationEnds: 1, reportingEnds: 1 }] }) }, "no-game"],
    ["registration closed: the shuffle", { read: read(game({ phase: "shuffle" })) }, "not-open"],
    ["the game is about to start or is on", { read: read(game({ phase: "reporting" })) }, "not-open"],
    ["the game is over and settling, the next not scheduled", { read: read(game({ phase: "settling" })) }, "not-open"],
    ["the game was called off", { read: read(game({ phase: "cancelled" })) }, "not-open"],
    ["the window closed on the chain clock", { read: read(game({ registrationEnds: NOW / 1000 - 1 })) }, "closing"],
    ["the window closes within the margin", { read: read(game({ registrationEnds: (NOW + AUTO_SIGNUP_CLOSE_MARGIN_MS - 1) / 1000 })) }, "closing"],
    ["the chain clock is past the close the device clock is not", { read: read(game(), { clockOffsetMs: OPEN_FOR * 1000 }) }, "closing"],
    ["a draw does not take entries yet", { read: read(game({ drawOpen: false })) }, "draw-not-open"],
    ["the chain holds the player", { read: read(game({ registered: true })) }, "registered"],
    // the chain takes no second sign-up for a game the player left (`UnregisteredFromGame`)
    ["the player left this game", { read: read(game({ registered: false, left: true })) }, "left"],
    ["the registration read failed", { read: read(game({ registered: null })) }, "unknown"],
    // this worker's own sign-up
    ["a sign-up of this worker is busy", { signup: { kind: "busy", gameIndex: 7 } }, "busy"],
    ["a sign-up of this worker is busy for another game", { signup: { kind: "busy", gameIndex: 6 } }, "busy"],
    ["a sign-up of this worker is on the wire", { signup: { kind: "sent", gameIndex: 7 } }, "busy"],
    ["the player's own tap failed for this game", { signup: { kind: "failed", gameIndex: 7 } }, "player-tried"],
    // the records of every surface
    ["the record of the chat or the app could not be read", { record: undefined }, "record-unread"],
    ["the chat's sign-up is on its way", { record: record("registering") }, "in-flight"],
    ["the chat's sign-up is on the wire", { record: record("sent") }, "in-flight"],
    ["the chat's sign-up landed", { record: record("registered") }, "in-flight"],
    ["the app's sign-up is on its way", { record: record("registering", "app") }, "in-flight"],
    ["the app's sign-up landed", { record: record("registered", "app") }, "in-flight"],
    ["Humanity's sign-up is on its way", { humanity: record("registering", "humanity") }, "in-flight"],
    ["Humanity's sign-up is on the wire", { humanity: record("sent", "humanity") }, "in-flight"],
    ["the app's sign-up just failed", { record: record("failed", "app") }, "player-tried"],
    ["Humanity's sign-up just failed", { humanity: record("failed", "humanity") }, "player-tried"],
    // the restore of a suspended Membership goes first, on the same one-at-a-time allowance
    ["Humanity's restore is on its way, or went out a few blocks ago", { restoring: true }, "restoring"],
    ["Humanity's restore mark could not be read", { restoring: undefined }, "record-unread"],
    // the tries
    ["the worker gave up on this game", { choice: tried({ tries: 1, stopped: "declined" }) }, "stopped"],
    ["every try is spent, the last left unrecorded by a restart", { choice: tried({ tries: AUTO_SIGNUP_TRIES }) }, "stopped"],
    ["the last try's wait is not over", { choice: tried({ tries: 1, retryAt: NOW + 1 }) }, "backoff"],
    // finding 2: a stopped worker cannot say whether its try went out
    ["a stopped worker left its try open, past its wait", { choice: tried({ tries: 1, retryAt: NOW - 1, open: true }) }, "cut-short"],
    ["the try went out and the chain never confirmed it", { choice: tried({ tries: 1, retryAt: NOW - 1, stopped: "unconfirmed" }) }, "stopped"],
  ])("waits when %s", (_case, overrides, why) => {
    expect(decide(overrides)).toEqual({ act: "wait", why })
  })

  it.each<[string, Partial<AutoSignupInput>, number]>([
    ["a record of another game is in the way of nothing", { record: record("registering", "app", 6), humanity: record("sent", "humanity", 6) }, 0],
    ["a failed record of the chat holds nothing, its state says whose it was", { record: record("failed") }, 0],
    ["a failed record of another game holds nothing", { record: record("failed", "app", 6), humanity: record("failed", "humanity", 6) }, 0],
    ["the player took part in Humanity only, so Jollity keeps no record yet", { choice: null }, 0],
    ["its own last try failed and the wait is over", { choice: tried({ tries: 1, retryAt: NOW }), signup: { kind: "failed", gameIndex: 7, auto: true } }, 1],
    ["the tries were for another game", { choice: { ...ON, game: { index: 6, tries: AUTO_SIGNUP_TRIES, retryAt: NOW + 1, stopped: "declined" } } }, 0],
    ["the sign-up of this worker went out for another game", { signup: { kind: "sent", gameIndex: 6 } }, 0],
    ["the chain clock runs behind the device's", { read: read(game({ registrationEnds: NOW / 1000 + 30 }), { clockOffsetMs: -10 * 60_000 }) }, 0],
  ])("signs up when %s", (_case, overrides, tries) => {
    expect(decide(overrides)).toEqual({ act: "sign-up", gameIndex: 7, tries })
  })
})

describe("the weekly sign-up keeps its tries inside the window", () => {
  /** A window that closes so soon that the try's wait would run past it. */
  const short = read(game({ registrationEnds: NOW / 1000 + 4 * 60 }))
  const lastTry = NOW + 4 * 60_000 - AUTO_SIGNUP_CLOSE_MARGIN_MS - AUTO_SIGNUP_LAST_TRY_LEAD_MS

  it("cuts a wait that would run past the window to the last try", () => {
    const choice = tried({ tries: 1, retryAt: NOW + AUTO_SIGNUP_BACKOFF_MS })
    expect(decide({ read: short, choice, nowMs: lastTry - 1 })).toEqual({ act: "wait", why: "backoff" })
    expect(decide({ read: short, choice, nowMs: lastTry })).toEqual({ act: "sign-up", gameIndex: 7, tries: 1 })
  })

  it("keeps the whole wait while the window has room for it", () => {
    expect(decide({ choice: tried({ tries: 1, retryAt: NOW + AUTO_SIGNUP_BACKOFF_MS }), nowMs: NOW + 60_000 })).toEqual({ act: "wait", why: "backoff" })
  })
})

describe("the weekly sign-up takes over a tap that failed for the moment", () => {
  it("while the player takes part, the records are read and the window has room for a try", () => {
    expect(takesOverFailedTap(true, read(), ON, 7, NOW)).toBe(true)
    expect(takesOverFailedTap(true, read(), null, 7, NOW)).toBe(true)
  })

  it.each<[string, boolean, ChainRead | null, AutoSignupRecord | null | undefined, number]>([
    ["the player does not take part", false, read(), ON, 7],
    ["the record could not be read", true, read(), undefined, 7],
    ["the chain is unread", true, null, ON, 7],
    ["the tap was for another game", true, read(), ON, 8],
    ["the game is past its sign-up", true, read(game({ phase: "shuffle" })), ON, 7],
    ["the window has no room for a try", true, read(game({ registrationEnds: NOW / 1000 + 60 })), ON, 7],
    ["the worker gave up on the game", true, read(), tried({ tries: 1, stopped: "declined" }), 7],
    ["every try is spent", true, read(), tried({ tries: AUTO_SIGNUP_TRIES }), 7],
  ])("never when %s", (_case, takesPart, chain, choice, gameIndex) => {
    expect(takesOverFailedTap(takesPart, chain, choice, gameIndex, NOW)).toBe(false)
  })
})

describe("a sign-up the chain shows is the player taking part", () => {
  const held = read(game({ registered: true }))
  const OPTED_OUT_HELD: Participation = { state: "opted-out-held" }

  it("for a new player, once a sign-up of any surface landed for the game the chain runs", () => {
    expect(tookPartSeen({ state: "new" }, held, null, null)).toBe(true)
  })

  it("for a player who opted out, once a sign-up landed for a game the poll saw them off the list of (the app's Register)", () => {
    expect(tookPartSeen(OPTED_OUT_HELD, held, 7, ON)).toBe(true)
  })

  it("for a player who skips the game, as for one who opted out", () => {
    expect(tookPartSeen({ state: "skipping-held" }, held, 7, ON)).toBe(true)
    expect(tookPartSeen({ state: "skipping-held" }, held, 7, ON, false)).toBe(true)
    expect(tookPartSeen({ state: "skipping-held" }, held, null, ON, true)).toBe(true)
    expect(tookPartSeen({ state: "skipping-held" }, held, null, ON)).toBe(false)
  })

  it.each<[string, Participation, ChainRead | null, number | null, AutoSignupRecord | null | undefined]>([
    ["for a player the chain does not hold for the game it runs", { state: "new" }, read(), null, null],
    ["on a registration the chain could not read", { state: "new" }, read(game({ registered: null })), null, null],
    ["while the chain runs no game", { state: "new" }, read(null), null, null],
    ["on no read at all", { state: "new" }, null, null, null],
    ["for a player who already takes part", TAKING_PART, held, null, ON],
    ["for a player who opted out while already on the list, the automatic sign-up's limbo", OPTED_OUT_HELD, held, null, ON],
    ["for a player off the list of another game", OPTED_OUT_HELD, held, 6, ON],
    ["for a standing that is unknown", { state: "unknown" }, held, 7, ON],
    ["when the sign-up may be the worker's own: it landed", { state: "new" }, held, null, { game: { index: 7, tries: 1, retryAt: 0, signedUp: true } }],
    ["when the sign-up may be the worker's own: a try open", OPTED_OUT_HELD, held, 7, { ...ON, game: { index: 7, tries: 1, retryAt: 0, open: true } }],
    ["when the sign-up may be the worker's own: a try on its send", OPTED_OUT_HELD, held, 7, { ...ON, game: { index: 7, tries: 1, retryAt: 0, open: true, sending: true } }],
    ["when the sign-up may be the worker's own: unconfirmed", OPTED_OUT_HELD, held, 7, { ...ON, game: { index: 7, tries: 1, retryAt: 0, stopped: "unconfirmed" } }],
  ])("never %s", (_case, standing, seen, outOfGame, record) => {
    expect(tookPartSeen(standing, seen, outOfGame, record)).toBe(false)
  })

  it("a try for another game does not hide the player's sign-up", () => {
    expect(tookPartSeen(OPTED_OUT_HELD, held, 7, { ...ON, game: { index: 6, tries: 1, retryAt: 0, signedUp: true } })).toBe(true)
  })
})

describe("one try leaves", () => {
  it("counts the try, marks it open and sets its wait before it runs, doubling the wait each time", () => {
    const first = claimTry(ON, 7, NOW)
    const second = claimTry({ ...ON, game: afterTry(undefined, first, { outcome: "failed", reason: "register" }) }, 7, NOW)
    expect(first).toEqual({ index: 7, tries: 1, retryAt: NOW + AUTO_SIGNUP_BACKOFF_MS, open: true })
    expect(second).toEqual({ index: 7, tries: 2, retryAt: NOW + 2 * AUTO_SIGNUP_BACKOFF_MS, open: true })
    // a new game starts over
    expect(claimTry({ ...ON, game: { ...second, stopped: "declined" } }, 8, NOW)).toEqual({ index: 8, tries: 1, retryAt: NOW + AUTO_SIGNUP_BACKOFF_MS, open: true })
  })

  const claimed = claimTry(ON, 7, NOW)
  const ended = { index: claimed.index, tries: claimed.tries, retryAt: claimed.retryAt }

  it.each<[string, Parameters<typeof afterTry>[2], object]>([
    ["a sign-up whose own transaction the chain confirmed, for the card to say", { outcome: "sent", broadcast: true, confirmed: true }, { signedUp: true }],
    // finding 2: the transaction may still land, so no further signature for this game
    ["a sign-up on the wire the chain has not answered for", { outcome: "unknown", reason: "watch-timeout", broadcast: true }, { stopped: "unconfirmed" }],
    ["a sign-up on the wire whose re-read failed", { outcome: "unknown", reason: "reread-failed", broadcast: true }, { stopped: "unconfirmed" }],
    ["a failure after the broadcast", { outcome: "failed", reason: "register", broadcast: true }, { stopped: "unconfirmed" }],
    ["a closed window found after the broadcast", { outcome: "closed", reason: "window-closed", broadcast: true }, { stopped: "unconfirmed" }],
    // verification 1: an automatic try withdraws rather than sign again after its broadcast
    ["a try that withdrew rather than resend after its broadcast", { outcome: "withdrawn", reason: "register", broadcast: true }, { stopped: "unconfirmed" }],
    // verification 4: a submit given up on before its broadcast
    ["a submit the host never put on the wire in time", { outcome: "unknown", reason: "sign-deadline" }, { stopped: "unconfirmed" }],
    ["a closed window", { outcome: "closed", reason: "window-closed" }, { stopped: "closed" }],
    ["a declined signing", { outcome: "failed", reason: "signing-refused" }, { stopped: "declined" }],
    ["an account that cannot pay", { outcome: "handoff", reason: "unfunded" }, { stopped: "unfunded" }],
    ["a host with no signer", { outcome: "handoff", reason: "no-signer" }, { stopped: "no-signer" }],
    ["a username nobody owns", { outcome: "blocked", reason: "name-unowned" }, { stopped: "name-unowned" }],
    ["an account the chain seats nowhere", { outcome: "failed", reason: "not-eligible" }, { stopped: "ineligible" }],
    ["a host too old to remind", { outcome: "blocked", reason: "reminders-unsupported" }, { stopped: "update" }],
    // finding 4: only a real refusal ends the tries
    ["a gate that would have asked the player", { outcome: "blocked", reason: "would-ask" }, { stopped: "reminders" }],
    ["an alarm the player refused", { outcome: "blocked", reason: "refused-alarms" }, { stopped: "reminders" }],
    ["notifications the player refused", { outcome: "blocked", reason: "refused-notifications" }, { stopped: "reminders" }],
    ["a calendar the player refused", { outcome: "blocked", reason: "refused-calendar" }, { stopped: "reminders" }],
    ["reminders the host denied", { outcome: "blocked", reason: "reminders-denied" }, { stopped: "reminders" }],
  ])("a stop or a mark for %s", (_case, end, more) => {
    expect(afterTry(undefined, claimed, end)).toEqual({ ...ended, ...more })
  })

  it.each<[string, Parameters<typeof afterTry>[2]]>([
    ["a sign-up the chain held before this try sent anything (finding 7)", { outcome: "sent" }],
    // verification 6: the chain holds the player, but maybe by another surface's sign-up
    ["one a re-read found after the broadcast: a lost watch, a refusal, a failure", { outcome: "sent", broadcast: true }],
  ])("no mark that it signed up for %s", (_case, end) => {
    expect(afterTry(undefined, claimed, end)).toEqual(ended)
  })

  it.each<[string, Parameters<typeof afterTry>[2]]>([
    ["a failure of the moment", { outcome: "failed", reason: "register" }],
    ["a name link still on its way", { outcome: "blocked", reason: "name-not-linked" }],
    ["a chain the gate could not read", { outcome: "blocked", reason: "chain-unread" }],
    ["a host with no chain", { outcome: "handoff", reason: "no-chain" }],
    ["the player opting out in the middle", { outcome: "withdrawn", reason: "route" }],
    // finding 4: a temporary reminder failure is a counted retry
    ["a reminder ask past its deadline", { outcome: "blocked", reason: "ask-failed" }],
    ["a reminder answer that was never recorded", { outcome: "blocked", reason: "reminder-unanswered" }],
    ["a reminder record that could not be read", { outcome: "blocked", reason: "reminder-unread" }],
    ["notifications that could not be booked", { outcome: "blocked", reason: "notifications-not-booked" }],
    ["a reminder the host dropped", { outcome: "blocked", reason: "reminders-dropped" }],
    ["a game the gate found no longer ahead", { outcome: "blocked", reason: "no-game-to-join" }],
  ])("only its wait for %s", (_case, end) => {
    expect(afterTry(undefined, claimed, end)).toEqual(ended)
  })

  it.each<[string, Parameters<typeof afterTry>[2]]>([
    ["a stopped worker's record that could not be read", { outcome: "not-started", reason: "recovery-failed" }],
    ["a sign-up already on its way, which never started", null],
  ])("no try spent, only the wait, for %s (finding 11)", (_case, end) => {
    const before = { index: 7, tries: 1, retryAt: NOW - 1 }
    const again = claimTry({ ...ON, game: before }, 7, NOW)
    expect(afterTry(before, again, end)).toEqual({ index: 7, tries: 1, retryAt: again.retryAt })
    expect(afterTry(undefined, claimed, end)).toEqual({ index: 7, tries: 0, retryAt: claimed.retryAt })
  })

  it("ends the try with its send's marker, and keeps what was given back (verification 4)", () => {
    const sending = { ...claimTry({ ...ON, game: { index: 7, tries: 0, retryAt: 0, givenBack: 2 } }, 7, NOW), sending: true as const }
    expect(sending).toMatchObject({ tries: 1, givenBack: 2, open: true })
    expect(afterTry(undefined, sending, { outcome: "failed", reason: "register" })).toEqual({ index: 7, tries: 1, retryAt: sending.retryAt, givenBack: 2 })
    expect(afterTry(undefined, sending, { outcome: "withdrawn", reason: "register" })).toEqual({ index: 7, tries: 1, retryAt: sending.retryAt, givenBack: 2 })
  })

  it("gives a try withdrawn for Humanity's restore back, with a short wait, unless it went out", () => {
    const before = { index: 7, tries: 1, retryAt: NOW - 1 }
    const again = claimTry({ ...ON, game: before }, 7, NOW)
    expect(afterTry(before, again, { outcome: "withdrawn", reason: "register" }, NOW)).toEqual({ index: 7, tries: 1, retryAt: NOW + AUTO_SIGNUP_RESTORE_WAIT_MS })
    expect(afterTry(undefined, claimed, { outcome: "withdrawn" }, NOW)).toEqual({ index: 7, tries: 0, retryAt: NOW + AUTO_SIGNUP_RESTORE_WAIT_MS })
    // withdrawn for anything else: the try counts, as before
    expect(afterTry(before, again, { outcome: "withdrawn" })).toEqual({ index: 7, tries: 2, retryAt: again.retryAt })
    // one that went out is never given back
    expect(afterTry(before, again, { outcome: "withdrawn", broadcast: true }, NOW)).toEqual({ index: 7, tries: 2, retryAt: again.retryAt, stopped: "unconfirmed" })
  })

  it("gives up once every try failed", () => {
    const closed = { index: 7, tries: AUTO_SIGNUP_TRIES, retryAt: NOW }
    const last = { ...closed, open: true as const }
    expect(afterTry(undefined, last, { outcome: "failed", reason: "register" })).toEqual({ ...closed, stopped: "tries-spent" })
    expect(afterTry(undefined, last, { outcome: "sent", broadcast: true, confirmed: true })).toEqual({ ...closed, signedUp: true })
    // a withdrawn last try too, or the card reads going with no try left
    expect(afterTry(undefined, last, { outcome: "withdrawn" })).toEqual({ ...closed, stopped: "tries-spent" })
  })
})

describe("a try a stopped worker left open (verification 4)", () => {
  const open = { index: 7, tries: 2, retryAt: NOW, open: true as const }

  it("stops the game when the try stored its send's marker, since it may have gone out", () => {
    expect(cutShort({ ...open, sending: true })).toEqual({ index: 7, tries: 2, retryAt: NOW, stopped: "unconfirmed" })
  })

  it("gives the try back when it signed nothing, keeping its wait", () => {
    expect(cutShort(open)).toEqual({ index: 7, tries: 1, retryAt: NOW, givenBack: 1 })
    expect(cutShort({ ...open, givenBack: AUTO_SIGNUP_TRIES - 1 })).toEqual({ index: 7, tries: 1, retryAt: NOW, givenBack: AUTO_SIGNUP_TRIES })
  })

  it("counts the try once as many were given back as a game has tries, so retries stay bounded", () => {
    expect(cutShort({ ...open, givenBack: AUTO_SIGNUP_TRIES })).toEqual({ index: 7, tries: 2, retryAt: NOW, givenBack: AUTO_SIGNUP_TRIES })
    expect(cutShort({ ...open, tries: AUTO_SIGNUP_TRIES, givenBack: AUTO_SIGNUP_TRIES })).toEqual({
      index: 7,
      tries: AUTO_SIGNUP_TRIES,
      retryAt: NOW,
      givenBack: AUTO_SIGNUP_TRIES,
      stopped: "tries-spent",
    })
  })
})

describe("the stored record", () => {
  it("reads back what the worker wrote", () => {
    const stored = { tookPartAt: 5, hostHeld: true, game: { index: 7, tries: 2, retryAt: 9, stopped: "declined", signedUp: true } }
    expect(parseAutoSignup(JSON.parse(JSON.stringify(stored)))).toEqual(stored)
    const sending = { tookPartAt: 5, game: { index: 7, tries: 1, retryAt: 9, open: true, sending: true, givenBack: 1 } }
    expect(parseAutoSignup(JSON.parse(JSON.stringify(sending)))).toEqual(sending)
    // the tries of a player who took part in Humanity only
    expect(parseAutoSignup({ game: { index: 7, tries: 1, retryAt: 9 } })).toEqual({ game: { index: 7, tries: 1, retryAt: 9 } })
  })

  it("keeps the fields a newer build wrote, so its next write leaves them in place", () => {
    const stored = { tookPartAt: 5, later: { a: 1 }, game: { index: 7, tries: 1, retryAt: 9, laterToo: "x" } }
    expect(parseAutoSignup(JSON.parse(JSON.stringify(stored)))).toEqual(stored)
  })

  it("holds no act for a record that says nothing of one", () => {
    expect(parseAutoSignup({})).toEqual({})
  })

  it.each([null, undefined, "on", 1, { tookPartAt: "5" }, { tookPartAt: Number.NaN }, { tookPartAt: 5, game: 3 }, { tookPartAt: 5, game: { index: "7" } }, { tookPartAt: 5, game: { index: 7.5, tries: 1, retryAt: 0 } }])(
    "cannot read %j, which the worker then never writes over",
    (stored) => {
      expect(parseAutoSignup(stored)).toBeNull()
    },
  )
})

describe("a skip made after a game's sign-up closed", () => {
  // Humanity names the game after the shut one (skipGameIndex of
  // apps/humanity-app/src/features/card/domain/weekly-game-view.ts): the
  // player is already missing game 7, and sits out 8.
  const skip = { choice: "skip" as const, at: 1, game: 8 }
  const standingAt = (index: number) =>
    participation({ jollity: ON, humanity: skip, game: { index, registered: false, open: true }, runningIndex: index, seated: true })

  it("keeps the worker from signing the player up for the next game", () => {
    expect(standingAt(8)).toEqual({ state: "skipping" })
    expect(decide({ standing: standingAt(8), read: read(game({ index: 8 })) })).toEqual({ act: "wait", why: "off" })
  })

  it("takes part again from the game after it", () => {
    expect(decide({ standing: standingAt(9), read: read(game({ index: 9 })) })).toMatchObject({ act: "sign-up", gameIndex: 9 })
  })
})
