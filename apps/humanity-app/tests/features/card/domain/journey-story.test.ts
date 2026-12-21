// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import { describe, expect, it } from "vitest";

import { journeyStory } from "@features/card/domain/journey-story.ts";
import { cardStateTag } from "@humanity/shared/card/humanity-card-state.ts";

import { state } from "../../../support/card-states.ts";

describe("journeyStory", () => {
  it("lights the rung each early state stands on", () => {
    expect(journeyStory(state.notEnrolled())).toEqual({ current: null });
    expect(journeyStory(state.devicehood())).toEqual({ current: 0 });
    expect(journeyStory(state.candidate(2, 5))).toEqual({ current: 1 });
  });

  it("hides the story once the person has arrived, whatever became of the Membership since", () => {
    const arrived = [
      state.finishingRegister(),
      state.finishingRing(),
      state.member(),
      state.atRisk(),
      state.memberOut(),
      state.suspended(),
      state.restoring(),
      state.removed(),
    ];
    for (const card of arrived) expect(journeyStory(card), cardStateTag(card)).toBeNull();
  });
});
