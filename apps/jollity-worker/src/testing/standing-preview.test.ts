// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import { describe, expect, it } from "vitest"
import { PREVIEWED, messagesInto, previewOf, standingPreview } from "./standing-preview"

/** The words the standing words replaced, which the chat says nowhere. */
const GONE = /paus|\bCaution\b|Miss all|stays as it is|pick up where you left off|until you play again|until you pass a game/i

describe("the preview of the chat's standing words", () => {
  it.each(PREVIEWED)("draws the cards and the message of %s, in ASCII and with no word that is gone", (situation) => {
    const lines = previewOf(situation)
    expect(lines.length).toBeGreaterThan(10)
    for (const line of lines) {
      expect(line).toMatch(/^[\x20-\x7e]*$/)
      expect(line).not.toMatch(GONE)
    }
  })

  it("has a message for every change the room hears of, and none for a step that is no news", () => {
    const said = Object.fromEntries(PREVIEWED.map((situation) => [situation, messagesInto(situation).map((line) => line.slice(1, line.indexOf(")")))]))
    expect(said).toEqual({
      new: ["candidate-reset"],
      candidate: [],
      "candidate, out of the games": ["candidate-reset"],
      "finishing, about to register": [],
      "finishing, waiting on the ring": [],
      member: ["membership"],
      "member, at risk": ["at-risk"],
      "member, out of the games": ["out"],
      "member, out of the games, no date": ["out"],
      "member, can be removed": ["removable"],
      "suspended, needs games": ["suspended"],
      "suspended, restore ready": ["restore-ready"],
      "suspended, restore ready, out of the games": ["restore-ready"],
      "suspended by another road": ["suspended"],
      removed: ["removed"],
    })
  })

  it("offers a removed account no sign-up on any card", () => {
    expect(previewOf("removed").join("\n")).not.toMatch(/I'll be there|I'll join again|Play after all|You're going/)
    expect(standingPreview()).toContain("== removed ==")
  })
})
