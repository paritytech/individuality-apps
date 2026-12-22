// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import { describe, expect, it } from "vitest"
import {
  actAt,
  humanityAct,
  parseHumanityParticipation,
  parseJollityParticipation,
  participation,
  participationEffects,
  sittingOut,
  type HumanityParticipation,
  type JollityParticipation,
  type Participation,
  type ParticipationGame,
  type ParticipationAct,
  type ParticipationInput,
} from "./participation"

const open: ParticipationGame = { index: 7, registered: false, open: true }
const held: ParticipationGame = { index: 7, registered: true, open: true }
const unread: ParticipationGame = { index: 7, registered: null, open: true }
const closedOut: ParticipationGame = { index: 7, registered: false, open: false }

const tookPart = (at: number, game?: JollityParticipation["game"]): JollityParticipation => ({ tookPartAt: at, ...(game ? { game } : {}) })
const out = (at: number): HumanityParticipation => ({ choice: "out", at })
const back = (at: number): HumanityParticipation => ({ choice: "in", at })
const skip = (at: number, game: number): HumanityParticipation => ({ choice: "skip", at, game })

/** The inputs of a row; the chain runs game 7 unless the row says otherwise. */
type Inputs = Omit<ParticipationInput, "runningIndex"> & Partial<Pick<ParticipationInput, "runningIndex">>
const read = (input: Inputs): ParticipationInput => ({ runningIndex: 7, ...input })

describe("participation: every state from its inputs", () => {
  const rows: [string, Inputs, Participation][] = [
    ["Jollity's record unread", { jollity: undefined, humanity: null, game: open }, { state: "unknown" }],
    ["Humanity's record unread, Jollity saw them take part", { jollity: tookPart(1), humanity: undefined, game: open }, { state: "unknown" }],
    ["Humanity's record unread, Jollity saw no act: new", { jollity: null, humanity: undefined, game: open }, { state: "new" }],
    ["Humanity's record unread, Jollity kept tries but saw no act: new", { jollity: { game: { index: 7 } }, humanity: undefined, game: open }, { state: "new" }],
    ["both unread", { jollity: undefined, humanity: undefined, game: null }, { state: "unknown" }],
    ["no act anywhere", { jollity: null, humanity: null, game: open }, { state: "new" }],
    ["no act, the chain holds them (their first sign-up, not seen yet)", { jollity: null, humanity: null, game: held }, { state: "new" }],
    ["took part, no game", { jollity: tookPart(1), humanity: null, game: null }, { state: "taking-part", game: "none" }],
    ["took part, game open, out of it: the worker signs them up", { jollity: tookPart(1), humanity: null, game: open }, { state: "taking-part", game: "signing" }],
    ["took part, registration unread", { jollity: tookPart(1), humanity: null, game: unread }, { state: "taking-part", game: "none" }],
    ["took part, registration closed and out", { jollity: tookPart(1), humanity: null, game: closedOut }, { state: "taking-part", game: "none" }],
    ["took part, registered by hand", { jollity: tookPart(1), humanity: null, game: held }, { state: "taking-part", game: "registered" }],
    [
      "took part, the worker signed them up",
      { jollity: tookPart(1, { index: 7, signedUp: true }), humanity: null, game: held },
      { state: "taking-part", game: "signed-up-automatically" },
    ],
    [
      "took part, the worker signed up for an older game",
      { jollity: tookPart(1, { index: 6, signedUp: true }), humanity: null, game: held },
      { state: "taking-part", game: "registered" },
    ],
    [
      "took part, the worker gave up on this game",
      { jollity: tookPart(1, { index: 7, stopped: "declined" }), humanity: null, game: open },
      { state: "taking-part", game: "gave-up" },
    ],
    [
      "took part, gave up on an older game",
      { jollity: tookPart(1, { index: 6, stopped: "declined" }), humanity: null, game: open },
      { state: "taking-part", game: "signing" },
    ],
    ["opted back in from Humanity alone", { jollity: null, humanity: back(5), game: open }, { state: "taking-part", game: "signing" }],
    ["opted out, out of the game", { jollity: tookPart(1), humanity: out(5), game: open }, { state: "opted-out" }],
    ["opted out, no game", { jollity: tookPart(1), humanity: out(5), game: null }, { state: "opted-out" }],
    ["opted out, registration unread", { jollity: tookPart(1), humanity: out(5), game: unread }, { state: "opted-out" }],
    ["opted out, the chain holds them", { jollity: tookPart(1), humanity: out(5), game: held }, { state: "opted-out-held" }],
    [
      "opted out after the worker signed them up",
      { jollity: tookPart(1, { index: 7, signedUp: true }), humanity: out(5), game: held },
      { state: "opted-out-held" },
    ],
    ["opted out with Jollity's storage wiped", { jollity: null, humanity: out(5), game: open }, { state: "opted-out" }],
    ["took part in the chat after the opt-out", { jollity: tookPart(9), humanity: out(5), game: held }, { state: "taking-part", game: "registered" }],
    ["opted out after taking part in the chat", { jollity: tookPart(9), humanity: out(12), game: open }, { state: "opted-out" }],
    ["an equal stamp goes to the opt-out", { jollity: tookPart(5), humanity: out(5), game: open }, { state: "opted-out" }],
    ["skips the game ahead, before it opens", { jollity: tookPart(1), humanity: skip(5, 8), game: null }, { state: "skipping" }],
    ["skips the game the chain runs, out of it", { jollity: tookPart(1), humanity: skip(5, 7), game: open }, { state: "skipping" }],
    ["skips the game the chain runs, registration unread", { jollity: tookPart(1), humanity: skip(5, 7), game: unread }, { state: "skipping" }],
    ["skips the game the chain runs, the chain holds them", { jollity: tookPart(1), humanity: skip(5, 7), game: held }, { state: "skipping-held" }],
    [
      "skips the game the worker signed them up for",
      { jollity: tookPart(1, { index: 7, signedUp: true }), humanity: skip(5, 7), game: held },
      { state: "skipping-held" },
    ],
    ["skips a game, the chain read unread", { jollity: tookPart(1), humanity: skip(5, 7), game: null, runningIndex: undefined }, { state: "skipping" }],
    ["the skip is over once the chain runs a later game", { jollity: tookPart(1), humanity: skip(5, 6), game: open }, { state: "taking-part", game: "signing" }],
    ["the skip is over, the chain holds them", { jollity: tookPart(1), humanity: skip(5, 6), game: held }, { state: "taking-part", game: "registered" }],
    ["the skip is over with Jollity's storage wiped", { jollity: null, humanity: skip(5, 6), game: open }, { state: "taking-part", game: "signing" }],
    ["skips with Jollity's storage wiped", { jollity: null, humanity: skip(5, 7), game: open }, { state: "skipping" }],
    ["took part in the chat after the skip", { jollity: tookPart(9), humanity: skip(5, 7), game: held }, { state: "taking-part", game: "registered" }],
    ["skips after taking part in the chat", { jollity: tookPart(9), humanity: skip(12, 7), game: open }, { state: "skipping" }],
    ["an equal stamp goes to the skip", { jollity: tookPart(5), humanity: skip(5, 7), game: open }, { state: "skipping" }],
    // a seat in Game.Players with no act on record takes part: derived, never written
    // a seat in Game.Players with no act on record takes part: derived, never written, and
    // `bySeat` until the worker's record shows a try of its own for the game the chain runs
    ["no act, seated: taking part by the seat", { jollity: null, humanity: null, game: open, seated: true }, { state: "taking-part", game: "signing", bySeat: true }],
    ["no act, seated, the chain holds them", { jollity: null, humanity: null, game: held, seated: true }, { state: "taking-part", game: "registered", bySeat: true }],
    ["no act, seated, no game", { jollity: null, humanity: null, game: null, seated: true }, { state: "taking-part", game: "none", bySeat: true }],
    [
      "no act, seated, the worker tried this game: no longer by the seat alone",
      { jollity: { game: { index: 7 } }, humanity: null, game: open, seated: true },
      { state: "taking-part", game: "signing" },
    ],
    [
      "no act, seated, the worker signed them up",
      { jollity: { game: { index: 7, signedUp: true } }, humanity: null, game: held, seated: true },
      { state: "taking-part", game: "signed-up-automatically" },
    ],
    [
      "no act, seated, a try of an earlier game on record: by the seat",
      { jollity: { game: { index: 6 } }, humanity: null, game: open, seated: true },
      { state: "taking-part", game: "signing", bySeat: true },
    ],
    ["an act of taking part is never by the seat", { jollity: tookPart(1), humanity: null, game: open, seated: true }, { state: "taking-part", game: "signing" }],
    ["a skip that is over is never by the seat", { jollity: null, humanity: skip(5, 6), game: open, seated: true }, { state: "taking-part", game: "signing" }],
    ["no act, the seat unread or archived: new", { jollity: null, humanity: null, game: open, seated: null }, { state: "new" }],
    ["no act, not seated: new", { jollity: null, humanity: null, game: open, seated: false }, { state: "new" }],
    ["seated, opted out: the opt-out wins over the seat", { jollity: null, humanity: out(5), game: open, seated: true }, { state: "opted-out" }],
    ["seated, skips the game", { jollity: null, humanity: skip(5, 7), game: open, seated: true }, { state: "skipping" }],
    // reminders follow the chain, and the seat signs nothing until Humanity answers
    ["seated with Humanity's record unread: new", { jollity: null, humanity: undefined, game: open, seated: true }, { state: "new" }],
    ["an act, with Humanity's record unread: unknown", { jollity: tookPart(1), humanity: undefined, game: open, seated: true }, { state: "unknown" }],
    ["seated with Jollity's record unread: unknown", { jollity: undefined, humanity: null, game: open, seated: true }, { state: "unknown" }],
  ]
  it.each(rows)("%s", (_, input, expected) => {
    expect(participation(read(input))).toEqual(expected)
  })
})

describe("participationEffects: what each state does", () => {
  it.each([
    [{ state: "unknown" }, { autoSignUp: false, reminders: "hold" }],
    [{ state: "new" }, { autoSignUp: false, reminders: "follow-chain" }],
    [{ state: "taking-part", game: "signing" }, { autoSignUp: true, reminders: "follow-chain" }],
    [{ state: "taking-part", game: "registered" }, { autoSignUp: true, reminders: "follow-chain" }],
    [{ state: "opted-out" }, { autoSignUp: false, reminders: "none" }],
    [{ state: "opted-out-held" }, { autoSignUp: false, reminders: "none" }],
    [{ state: "skipping" }, { autoSignUp: false, reminders: "none" }],
    [{ state: "skipping-held" }, { autoSignUp: false, reminders: "none" }],
  ] as [Participation, ReturnType<typeof participationEffects>][])("%o", (standing, effects) => {
    expect(participationEffects(standing)).toEqual(effects)
  })

  it.each([
    [{ state: "opted-out" }, "off"],
    [{ state: "skipping" }, "off"],
    [{ state: "opted-out-held" }, "held"],
    [{ state: "skipping-held" }, "held"],
    [{ state: "taking-part", game: "none" }, null],
    [{ state: "new" }, null],
    [{ state: "unknown" }, null],
  ] as [Participation, ReturnType<typeof sittingOut>][])("sittingOut %o", (standing, out) => {
    expect(sittingOut(standing)).toBe(out)
  })
})

describe("transitions", () => {
  const NOW = 1_000

  /** The inputs after an act recorded by one product, as each product writes it. */
  function after(inputs: Inputs, act: ParticipationAct, by: "jollity" | "humanity", nowMs = NOW): ParticipationInput {
    const input = read(inputs)
    if (by === "humanity") return { ...input, humanity: humanityAct(act, nowMs, input.jollity, input.humanity) }
    if (act !== "take-part") throw new Error("Jollity records only taking part")
    return { ...input, jollity: { ...(input.jollity ?? {}), tookPartAt: actAt(nowMs, input.jollity, input.humanity) } }
  }

  const rows: [string, Inputs, ParticipationAct, "jollity" | "humanity", Participation["state"]][] = [
    ["new -> taking part: their own sign-up seen", { jollity: null, humanity: null, game: held }, "take-part", "jollity", "taking-part"],
    ["new -> taking part: a sign-up by hand in Humanity", { jollity: null, humanity: null, game: held }, "take-part", "humanity", "taking-part"],
    ["taking part -> opted out", { jollity: tookPart(1), humanity: null, game: open }, "opt-out", "humanity", "opted-out"],
    ["taking part, signed up -> opted out but held", { jollity: tookPart(1), humanity: null, game: held }, "opt-out", "humanity", "opted-out-held"],
    ["opted out -> taking part: back in, in Humanity", { jollity: tookPart(1), humanity: out(5), game: open }, "take-part", "humanity", "taking-part"],
    ["opted out -> taking part: Register by hand in the chat", { jollity: tookPart(1), humanity: out(5), game: held }, "take-part", "jollity", "taking-part"],
    ["held -> taking part: Take part again in the chat", { jollity: tookPart(1), humanity: out(5), game: held }, "take-part", "jollity", "taking-part"],
    ["held -> taking part: Take part again in Humanity", { jollity: tookPart(1), humanity: out(5), game: held }, "take-part", "humanity", "taking-part"],
    ["opted out again after taking part again", { jollity: tookPart(9), humanity: out(5), game: open }, "opt-out", "humanity", "opted-out"],
    ["taking part -> skipping the next game", { jollity: tookPart(1), humanity: null, game: open }, { skip: 7 }, "humanity", "skipping"],
    ["taking part, signed up -> skipping but held", { jollity: tookPart(1), humanity: null, game: held }, { skip: 7 }, "humanity", "skipping-held"],
    ["skipping -> taking part: back in, in Humanity", { jollity: tookPart(1), humanity: skip(5, 7), game: open }, "take-part", "humanity", "taking-part"],
    ["skipping -> taking part: Register by hand in the chat", { jollity: tookPart(1), humanity: skip(5, 7), game: open }, "take-part", "jollity", "taking-part"],
    ["skipping, held -> taking part: Take part again in the chat", { jollity: tookPart(1), humanity: skip(5, 7), game: held }, "take-part", "jollity", "taking-part"],
    ["skipping, held -> taking part: Take part again in Humanity", { jollity: tookPart(1), humanity: skip(5, 7), game: held }, "take-part", "humanity", "taking-part"],
    ["skipping -> opted out", { jollity: tookPart(1), humanity: skip(5, 7), game: open }, "opt-out", "humanity", "opted-out"],
    ["opted out -> skipping", { jollity: tookPart(1), humanity: out(5), game: open }, { skip: 7 }, "humanity", "skipping"],
  ]
  it.each(rows)("%s", (_, input, act, by, expected) => {
    expect(participation(after(input, act, by)).state).toBe(expected)
  })

  it("an automatic sign-up changes nothing: only the chain and the worker's tries move", () => {
    const optedOut: ParticipationInput = { jollity: tookPart(1, { index: 7 }), humanity: out(5), game: open, runningIndex: 7 }
    const signedUp: ParticipationInput = { ...optedOut, jollity: tookPart(1, { index: 7, signedUp: true }), game: held }
    expect(participation(signedUp).state).toBe("opted-out-held")
    const taking: ParticipationInput = { jollity: tookPart(1, { index: 7 }), humanity: null, game: open, runningIndex: 7 }
    expect(participation({ ...taking, jollity: tookPart(1, { index: 7, signedUp: true }), game: held })).toEqual({ state: "taking-part", game: "signed-up-automatically" })
  })

  it("a clock set back since the opt-out still puts the new act after it", () => {
    const optedOut: Inputs = { jollity: tookPart(1), humanity: out(5_000), game: open }
    const back = after(optedOut, "take-part", "jollity", 100)
    expect(back.jollity!.tookPartAt).toBe(5_001)
    expect(participation(back).state).toBe("taking-part")
    const outAgain = after(back, "opt-out", "humanity", 200)
    expect(outAgain.humanity).toEqual({ choice: "out", at: 5_002 })
    expect(participation(outAgain).state).toBe("opted-out")
  })

  it("a skip ends with no write once the chain runs the game after it", () => {
    const skipping = after({ jollity: tookPart(1, { index: 7, signedUp: true }), humanity: null, game: held }, { skip: 7 }, "humanity")
    expect(skipping.humanity).toEqual({ choice: "skip", at: NOW, game: 7 })
    expect(participation(skipping).state).toBe("skipping-held")
    expect(participation({ ...skipping, game: null }).state).toBe("skipping")
    expect(participation({ ...skipping, game: open, runningIndex: 8 })).toEqual({ state: "taking-part", game: "signing" })
  })

  it("acts on an unknown standing are stamped by what is known, and the standing stays unknown until both are read", () => {
    expect(actAt(10, undefined, out(50))).toBe(51)
    expect(participation(read({ jollity: undefined, humanity: back(51), game: open })).state).toBe("unknown")
  })
})

describe("the records", () => {
  it("reads Jollity's record, the worker's own fields left to the worker", () => {
    expect(parseJollityParticipation(null)).toBeNull()
    expect(parseJollityParticipation({ tookPartAt: 5, hostHeld: true })).toEqual({ tookPartAt: 5 })
    expect(parseJollityParticipation({ tookPartAt: 5, game: { index: 3, tries: 1, retryAt: 0, signedUp: true, stopped: "declined" } })).toEqual({
      tookPartAt: 5,
      game: { index: 3, signedUp: true, stopped: "declined" },
    })
  })

  it("reads a record of tries with no act of the player's", () => {
    expect(parseJollityParticipation({ game: { index: 3, tries: 1, retryAt: 0 } })).toEqual({ game: { index: 3 } })
    expect(participation(read({ jollity: { game: { index: 3 } }, humanity: null, game: open })).state).toBe("new")
  })

  it.each([undefined, 5, "x", { tookPartAt: "5" }, { tookPartAt: Number.NaN }, { tookPartAt: 5, game: { index: 1.5 } }, { tookPartAt: 5, game: 3 }])(
    "a Jollity record that does not parse is unknown: %o",
    (stored) => {
      expect(parseJollityParticipation(stored)).toBeUndefined()
    },
  )

  it("reads Humanity's record", () => {
    expect(parseHumanityParticipation(null)).toBeNull()
    expect(parseHumanityParticipation({ choice: "out", at: 5 })).toEqual({ choice: "out", at: 5 })
    expect(parseHumanityParticipation({ choice: "in", at: 5, extra: 1 })).toEqual({ choice: "in", at: 5 })
    expect(parseHumanityParticipation({ choice: "skip", at: 5, game: 7 })).toEqual({ choice: "skip", at: 5, game: 7 })
  })

  it.each([
    undefined,
    "out",
    {},
    { choice: "out" },
    { choice: "maybe", at: 5 },
    { choice: "in", at: Infinity },
    { choice: "skip", at: 5 },
    { choice: "skip", at: 5, game: 7.5 },
    { choice: "skip", at: 5, game: "7" },
  ])("a Humanity record that does not parse is unknown: %o", (stored) => {
    expect(parseHumanityParticipation(stored)).toBeUndefined()
  })
})
