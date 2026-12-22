// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import { describe, expect, it } from "vitest"
import { participationEffects } from "@individuality/shared-records"
import { CHOICES } from "./fixtures.test-support"
import { standingEffects } from "./effects"
import type { PlayerStanding } from "./standing"

describe("what the choice does where the player stands", () => {
  it("takes a removed Membership out of the automatic sign-up and the reminders, at every choice", () => {
    for (const choice of CHOICES) {
      const effects = standingEffects({ stage: "removed" }, choice)
      expect(effects.autoSignUp, choice.state).toBe(false)
      // an unread choice still holds: nothing is cancelled on a guess
      expect(effects.reminders, choice.state).toBe(choice.state === "unknown" ? "hold" : "none")
    }
  })

  it("is the choice's own effects for every other stage, and for an unread standing", () => {
    const others: (PlayerStanding | undefined)[] = [undefined, { stage: "unknown" }, { stage: "new" }]
    for (const standing of others) for (const choice of CHOICES) expect(standingEffects(standing, choice)).toEqual(participationEffects(choice))
  })
})
