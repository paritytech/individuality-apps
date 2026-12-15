// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * The rules of the weekly sign-up, as a table: what the poll does about the
 * game the chain holds in every state it can be in, when the choice turns on
 * by itself, and what one try leaves for the next.
 */
import { describe, expect, it } from "vitest"
import type { GameRegistration } from "@individuality/shared-records"
import {
  AUTO_SIGNUP_BACKOFF_MS,
  AUTO_SIGNUP_CLOSE_MARGIN_MS,
  AUTO_SIGNUP_TRIES,
  afterTry,
  autoSignupDecision,
  claimTry,
  parseAutoSignup,
  signedUpBefore,
  type AutoSignupInput,
  type AutoSignupRecord,
} from "./auto-signup"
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

const ON: AutoSignupRecord = { on: true, by: "signed-up", at: 1 }
const record = (phase: GameRegistration["phase"], surface: GameRegistration["surface"] = "chat", gameIndex = 7): GameRegistration => ({
  gameIndex,
  phase,
  surface,
  at: NOW,
  attempt: 1,
})

/** The one state that acts: the choice on, the window open, the player out, nothing on its way. */
const acting: AutoSignupInput = { choice: ON, read: read(), nowMs: NOW, record: null, humanity: null, signup: { kind: "idle" } }
const decide = (overrides: Partial<AutoSignupInput>) => autoSignupDecision({ ...acting, ...overrides })
const tried = (game: Partial<AutoSignupRecord["game"]> & { tries: number }): AutoSignupRecord => ({ ...ON, game: { index: 7, retryAt: 0, ...game } })

describe("the weekly sign-up decides", () => {
  it("signs up while the choice is on, the window is open, the player is out and nothing is on its way", () => {
    expect(autoSignupDecision(acting)).toEqual({ act: "sign-up", gameIndex: 7, tries: 0 })
  })

  it.each<[string, Partial<AutoSignupInput>, string]>([
    // the choice
    ["the choice was never made", { choice: null }, "off"],
    ["the player turned it off", { choice: { on: false, by: "player", at: 1 } }, "off"],
    ["the choice could not be read", { choice: undefined }, "unread"],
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
    // the tries
    ["the worker gave up on this game", { choice: tried({ tries: 1, stopped: "declined" }) }, "stopped"],
    ["every try is spent, the last left unrecorded by a restart", { choice: tried({ tries: AUTO_SIGNUP_TRIES }) }, "stopped"],
    ["the last try's wait is not over", { choice: tried({ tries: 1, retryAt: NOW + 1 }) }, "backoff"],
  ])("waits when %s", (_case, overrides, why) => {
    expect(decide(overrides)).toEqual({ act: "wait", why })
  })

  it.each<[string, Partial<AutoSignupInput>, number]>([
    ["a record of another game is in the way of nothing", { record: record("registering", "app", 6), humanity: record("sent", "humanity", 6) }, 0],
    ["a failed record of the chat holds nothing, its state says whose it was", { record: record("failed") }, 0],
    ["a failed record of another game holds nothing", { record: record("failed", "app", 6), humanity: record("failed", "humanity", 6) }, 0],
    ["its own last try failed and the wait is over", { choice: tried({ tries: 1, retryAt: NOW }), signup: { kind: "failed", gameIndex: 7, auto: true } }, 1],
    ["the tries were for another game", { choice: { ...ON, game: { index: 6, tries: AUTO_SIGNUP_TRIES, retryAt: NOW + 1, stopped: "declined" } } }, 0],
    ["the sign-up of this worker went out for another game", { signup: { kind: "sent", gameIndex: 6 } }, 0],
    ["the chain clock runs behind the device's", { read: read(game({ registrationEnds: NOW / 1000 + 30 }), { clockOffsetMs: -10 * 60_000 }) }, 0],
  ])("signs up when %s", (_case, overrides, tries) => {
    expect(decide(overrides)).toEqual({ act: "sign-up", gameIndex: 7, tries })
  })
})

describe("the choice turns on by itself", () => {
  const none = { read: read(), games: [], firstGame: null }

  it.each<[string, Parameters<typeof signedUpBefore>[0]]>([
    ["a sign-up of any surface landed for the game the chain runs", { ...none, read: read(game({ registered: true })) }],
    ["a game the worker remembers had them registered", { ...none, games: [{ registered: false }, { registered: true }] }],
    ["the chain names a first game of theirs", { ...none, firstGame: 3 }],
  ])("once %s", (_case, evidence) => {
    expect(signedUpBefore(evidence)).toBe(true)
  })

  it.each<[string, Parameters<typeof signedUpBefore>[0]]>([
    ["for a player who never signed up", none],
    ["on a registration the chain could not read", { ...none, read: read(game({ registered: null })) }],
    ["before the backfill has read the chain's history", { ...none, firstGame: undefined }],
    ["on no read at all", { ...none, read: null }],
  ])("never %s", (_case, evidence) => {
    expect(signedUpBefore(evidence)).toBe(false)
  })
})

describe("one try leaves", () => {
  it("counts the try and sets its wait before it runs, doubling the wait each time", () => {
    const first = claimTry(ON, 7, NOW)
    const second = claimTry({ ...ON, game: first }, 7, NOW)
    expect(first).toEqual({ index: 7, tries: 1, retryAt: NOW + AUTO_SIGNUP_BACKOFF_MS })
    expect(second).toEqual({ index: 7, tries: 2, retryAt: NOW + 2 * AUTO_SIGNUP_BACKOFF_MS })
    // a new game starts over
    expect(claimTry({ ...ON, game: { ...second, stopped: "declined" } }, 8, NOW)).toEqual({ index: 8, tries: 1, retryAt: NOW + AUTO_SIGNUP_BACKOFF_MS })
  })

  const claimed = claimTry(ON, 7, NOW)

  it.each<[string, Parameters<typeof afterTry>[1], object]>([
    ["a landed sign-up, for the card to say", { outcome: "sent" }, { signedUp: true }],
    ["a sign-up on the wire the chain has not answered for", { outcome: "unknown", reason: "watch-timeout" }, { signedUp: true }],
    ["a closed window", { outcome: "closed", reason: "window-closed" }, { stopped: "closed" }],
    ["a window found closed after the broadcast", { outcome: "failed", reason: "window-closed" }, { stopped: "closed" }],
    ["a declined signing", { outcome: "failed", reason: "signing-refused" }, { stopped: "declined" }],
    ["an account that cannot pay", { outcome: "handoff", reason: "unfunded" }, { stopped: "unfunded" }],
    ["a host with no signer", { outcome: "handoff", reason: "no-signer" }, { stopped: "no-signer" }],
    ["a username nobody owns", { outcome: "blocked", reason: "name-unowned" }, { stopped: "name-unowned" }],
    ["a host too old to remind", { outcome: "blocked", reason: "reminders-unsupported" }, { stopped: "update" }],
    ["a gate that would have asked for the notifications", { outcome: "blocked", reason: "would-ask" }, { stopped: "reminders" }],
    ["an alarm the player refused", { outcome: "blocked", reason: "refused-alarms" }, { stopped: "reminders" }],
    ["reminders the host denied", { outcome: "blocked", reason: "reminders-denied" }, { stopped: "reminders" }],
  ])("a stop or a mark for %s", (_case, end, more) => {
    expect(afterTry(claimed, end)).toEqual({ ...claimed, ...more })
  })

  it.each<[string, Parameters<typeof afterTry>[1]]>([
    ["a failure of the moment", { outcome: "failed", reason: "register" }],
    ["a name link still on its way", { outcome: "blocked", reason: "name-not-linked" }],
    ["a chain the gate could not read", { outcome: "blocked", reason: "chain-unread" }],
    ["a host with no chain", { outcome: "handoff", reason: "no-chain" }],
    ["a stopped worker's record that could not be read", { outcome: "not-started", reason: "recovery-failed" }],
    ["the player turning it off in the middle", { outcome: "withdrawn", reason: "route" }],
    ["a sign-up already on its way, which never started", null],
  ])("only its wait for %s", (_case, end) => {
    expect(afterTry(claimed, end)).toEqual(claimed)
  })

  it("gives up once every try failed", () => {
    const last = { index: 7, tries: AUTO_SIGNUP_TRIES, retryAt: NOW }
    expect(afterTry(last, { outcome: "failed", reason: "register" })).toEqual({ ...last, stopped: "tries-spent" })
    expect(afterTry(last, { outcome: "sent" })).toEqual({ ...last, signedUp: true })
  })
})

describe("the stored choice", () => {
  it("reads back what the worker wrote", () => {
    const stored = { on: false, by: "player", at: 5, game: { index: 7, tries: 2, retryAt: 9, stopped: "declined", signedUp: true } }
    expect(parseAutoSignup(JSON.parse(JSON.stringify(stored)))).toEqual(stored)
  })

  it.each([null, undefined, "on", 1, {}, { on: "yes", by: "player", at: 1 }, { on: true, by: "someone", at: 1 }, { on: true, by: "player" }])(
    "is no choice at all for a malformed %j",
    (stored) => {
      expect(parseAutoSignup(stored)).toBeNull()
    },
  )

  it("keeps the choice and drops a malformed game", () => {
    expect(parseAutoSignup({ on: true, by: "signed-up", at: 1, game: { index: "7" } })).toEqual({ on: true, by: "signed-up", at: 1 })
  })
})
