// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import { describe, expect, it } from "vitest"
import {
  advance,
  checkpointHref,
  leave,
  nextGameCall,
  NEXT_GAME_SOON_S,
  OFFER_MAX_AGE_S,
  parseCheckpoint,
  RESUME_MAX_AGE_S,
  returnPlan,
  type Checkpoint,
} from "./checkpoint"
import type { GameStatus } from "./game-source"

const NOW = 1_000_000
const draw: Checkpoint = { game: 7, step: "draw", at: NOW - 60, gameAt: NOW - 300 }
const collectables: Checkpoint = { ...draw, step: "collectables" }
const done: Checkpoint = { ...draw, step: "done" }

const registration = (registered: boolean, startsIn: number): GameStatus => ({
  kind: "registration", gameAt: NOW + startsIn, closesAt: NOW + startsIn - 150, registered, withinHour: true, offerRegister: !registered,
})
const starting = (registered: boolean, startsIn: number): GameStatus => ({ kind: "starting", gameAt: NOW + startsIn, registered, withinHour: true })
const live = (registered: boolean, playEndsIn: number): GameStatus => ({
  kind: "live", gameAt: NOW - 30, endsAt: NOW + 600, playEndsAt: NOW + playEndsIn, registered, gameIndex: 8, rounds: 2, maxGroupSize: 6,
})
const waiting: GameStatus = { kind: "waiting", gameAt: NOW + 200 }

const plan = (over: Partial<Parameters<typeof returnPlan>[0]>) =>
  returnPlan({ arrival: null, checkpoint: collectables, status: { kind: "none" }, now: NOW, hostOnly: false, joinedAt: draw.gameAt!, auto: true, ...over })
const GO = { kind: "go", href: "/collectables?game=7" }
const OFFER = { kind: "home", offer: collectables }
const HOME = { kind: "home", offer: null }

describe("a plain open of the app after leaving a finished game", () => {
  // [what the next game is doing, its status, what the player gets]
  it.each<[string, GameStatus, object]>([
    ["no game", { kind: "none" }, GO],
    ["a game queued, sign-up not open", { kind: "scheduled", gameAt: NOW + 900, registrationAt: NOW + 500, withinHour: true }, GO],
    ["the last game settling", { kind: "processing" }, GO],
    ["sign-up open, not signed up, a day away", registration(false, 86_400), OFFER],
    ["sign-up open, not signed up, soon", registration(false, 400), OFFER],
    ["signed up, an hour away", registration(true, 3600), GO],
    ["signed up, just past ten minutes", registration(true, NEXT_GAME_SOON_S + 1), GO],
    ["signed up, at ten minutes", registration(true, NEXT_GAME_SOON_S), OFFER],
    ["signed up, six minutes", registration(true, 360), OFFER],
    ["signed up, sign-up closed, soon", starting(true, 320), OFFER],
    ["sign-up closed, not signed up", starting(false, 100), GO],
    ["the waiting room", waiting, HOME],
    ["running, signed up, turns left", live(true, 60), HOME],
    ["running, signed up, turns over", live(true, 0), GO],
    ["running without them", live(false, 60), GO],
    ["cancelled", { kind: "cancelled", gameAt: NOW + 100 }, OFFER],
  ])("%s", (_, status, want) => expect(plan({ status })).toEqual(want))

  it("goes back to the draw when that is where they left", () => {
    expect(plan({ checkpoint: draw })).toEqual({ kind: "go", href: "/prize-draw?game=7" })
  })
  it("waits for the status and the record, but never holds a game up for the record", () => {
    expect(plan({ status: { kind: "loading" } })).toEqual({ kind: "wait" })
    expect(plan({ checkpoint: undefined })).toEqual({ kind: "wait" })
    expect(plan({ checkpoint: undefined, status: waiting })).toEqual(HOME)
    expect(plan({ checkpoint: undefined, status: live(true, 60) })).toEqual(HOME)
  })
  it("has nothing to go back to without a record, once done, or outside a host", () => {
    for (const over of [{ checkpoint: null }, { checkpoint: done }, { hostOnly: true }]) expect(plan(over)).toEqual(HOME)
  })
  it("only offers it once spent, after leaving on purpose, and past three hours; forgets it past a day", () => {
    expect(plan({ auto: false })).toEqual(OFFER)
    const left: Checkpoint = { ...collectables, left: true }
    expect(plan({ checkpoint: left })).toEqual({ kind: "home", offer: left })
    const aged = (age: number) => plan({ checkpoint: { ...collectables, at: NOW - age } }).kind
    expect(aged(RESUME_MAX_AGE_S - 1)).toBe("go")
    expect(aged(RESUME_MAX_AGE_S)).toBe("home")
    expect(plan({ checkpoint: { ...collectables, at: NOW - OFFER_MAX_AGE_S } })).toEqual(HOME)
  })
})

describe("a page load that comes in on a game page", () => {
  const at = (arrival: string, over: Partial<Parameters<typeof returnPlan>[0]> = {}) => plan({ arrival, ...over })
  it("goes back to it whatever the next sign-up is doing", () => {
    for (const status of [registration(false, 400), registration(true, 360), { kind: "cancelled", gameAt: NOW } as GameStatus])
      expect(at("/collectables?game=7", { status })).toEqual(GO)
  })
  it("but not over the waiting room or a running game", () => {
    expect(at("/collectables?game=7", { status: waiting })).toEqual(HOME)
    expect(at("/prize-draw?game=7", { status: live(true, 60) })).toEqual(HOME)
  })
  it("takes the step the record says, with or without the query", () => {
    for (const href of ["/prize-draw?game=7", "/prize-draw", "/collectables", "/chest?game=7", "/collectables/?game=3"]) expect(at(href)).toEqual(GO)
  })
  it("does not open a finished game again", () => expect(at("/collectables?game=7", { checkpoint: done })).toEqual(HOME))
  it("keeps the page it came on with no record, or an older one", () => {
    const own = { kind: "go", href: "/collectables?game=7" }
    expect(at("/collectables?game=7", { checkpoint: null })).toEqual(own)
    expect(at("/collectables?game=7", { checkpoint: { ...draw, game: 6 } })).toEqual(own)
    expect(at("/collectables?game=7", { checkpoint: { ...done, at: NOW - OFFER_MAX_AGE_S } })).toEqual(own)
  })
  it("/game: the game itself wins, and one whose report landed goes on to its step", () => {
    const own = { kind: "go", href: "/game" }
    expect(at("/game", { status: live(true, 60) })).toEqual(own)
    expect(at("/game", { status: waiting })).toEqual(own)
    // the device has gone into another game since: its report is still to send
    expect(at("/game", { joinedAt: NOW - 200 })).toEqual(own)
    expect(at("/game", { checkpoint: null })).toEqual(own)
    expect(at("/game")).toEqual(GO)
    expect(at("/game", { checkpoint: done })).toEqual(HOME)
  })
})

describe("the record", () => {
  it("only moves forward in a game", () => {
    expect(advance(null, draw)).toBe(draw)
    expect(advance(draw, { ...collectables, at: NOW })).toEqual(collectables)
    expect(advance(collectables, { ...draw, at: NOW })).toBe(collectables)
    expect(advance(done, { ...collectables, at: NOW })).toBe(done)
  })
  it("the newest game replaces an older one, never the reverse", () => {
    const next: Checkpoint = { game: 8, step: "draw", at: NOW, gameAt: NOW - 10 }
    expect(advance(collectables, next)).toBe(next)
    expect(advance(next, { ...done, gameAt: undefined })).toBe(next)
  })
  it("a reset chain or an expired record holds nothing back", () => {
    const first: Checkpoint = { game: 0, step: "draw", at: NOW, gameAt: NOW - 10 }
    expect(advance(collectables, first)).toBe(first)
    const old = { ...done, gameAt: undefined, at: NOW - OFFER_MAX_AGE_S }
    expect(advance(old, { ...first, gameAt: undefined })).toEqual({ ...first, gameAt: undefined })
  })
  it("leaving marks an open game only", () => {
    expect(leave(collectables, 7)).toEqual({ ...collectables, left: true })
    expect(leave(done, 7)).toBe(done)
    expect(leave(collectables, 6)).toBe(collectables)
    expect(leave(null, 7)).toBeNull()
  })
  it("reads back what it wrote and nothing else", () => {
    for (const record of [draw, done, { ...collectables, left: true as const }]) expect(parseCheckpoint(JSON.stringify(record))).toEqual(record)
    for (const raw of [null, "", "{", "null", "7", "[]", '{"game":-1,"step":"draw","at":1}', '{"game":1,"step":"toString","at":1}', '{"game":1,"step":"draw"}'])
      expect(parseCheckpoint(raw)).toBeNull()
  })
  it("names its page", () => expect([draw, collectables].map(checkpointHref)).toEqual(["/prize-draw?game=7", "/collectables?game=7"]))
})

describe("the next game, from the screens after the last one", () => {
  it.each<[string, GameStatus, number | null, ReturnType<typeof nextGameCall>]>([
    ["the waiting room opens", waiting, draw.gameAt!, "now"],
    ["it runs and they are signed up", live(true, 60), draw.gameAt!, "now"],
    ["the game just played still reads live", live(true, 60), NOW - 30, null],
    ["it runs without them", live(false, 60), draw.gameAt!, null],
    ["signed up, soon", registration(true, 500), draw.gameAt!, "soon"],
    ["signed up, later", registration(true, 3600), draw.gameAt!, null],
    ["not signed up, soon", registration(false, 400), draw.gameAt!, null],
    ["none", { kind: "none" }, draw.gameAt!, null],
  ])("%s", (_, status, joinedAt, want) => expect(nextGameCall(status, NOW, joinedAt)).toBe(want))
})
