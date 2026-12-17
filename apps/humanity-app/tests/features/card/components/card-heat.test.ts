// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import { describe, expect, it } from "vitest";

import { memberDisplayName } from "@features/card/components/MemberCard.tsx";
import { cardLookOf } from "@features/card/domain/card-look.ts";
import { heatRankForScore } from "@features/card/domain/card-heat.ts";
import { homeTitle, homeSub, homeAmbient } from "@features/card/domain/card-journey-hints.ts";
import { devCardFixture } from "@features/prize/domain/prize-demo.ts";
import type { HumanityCardState } from "@humanity/shared/card/humanity-card-state.ts";

const candidate = (score: number, personhoodThreshold: number): HumanityCardState => ({
  kind: "candidate",
  score,
  personhoodThreshold,
  gamesRemaining: Math.max(0, personhoodThreshold - score),
});

describe("heatRankForScore", () => {
  it("walks spark through blaze by the share of the threshold covered", () => {
    expect(heatRankForScore(1, 6)?.key).toBe("spark");
    expect(heatRankForScore(2, 6)?.key).toBe("ignition");
    expect(heatRankForScore(3, 6)?.key).toBe("flame");
    expect(heatRankForScore(4, 6)?.key).toBe("fire");
    expect(heatRankForScore(5, 6)?.key).toBe("blaze");
    expect(heatRankForScore(1, 10)?.key).toBe("spark");
    expect(heatRankForScore(4, 10)?.key).toBe("ignition");
    expect(heatRankForScore(9, 10)?.key).toBe("blaze");
  });

  it("has no rank before the first point or without a usable threshold", () => {
    expect(heatRankForScore(0, 6)).toBeNull();
    expect(heatRankForScore(-1, 6)).toBeNull();
    expect(heatRankForScore(3, 0)).toBeNull();
    expect(heatRankForScore(3, Number.NaN)).toBeNull();
  });

  it("holds blaze at and beyond the threshold", () => {
    expect(heatRankForScore(6, 6)?.key).toBe("blaze");
    expect(heatRankForScore(99, 6)?.key).toBe("blaze");
  });
});

describe("homeSub for candidates", () => {
  it("promises silver when the next game meets the threshold", () => {
    expect(homeSub(candidate(5, 6))).toBe("One more game to go.");
    expect(homeSub(candidate(7, 8))).toBe("One more game to go.");
  });

  it("stays vague until the next game reaches silver", () => {
    expect(homeSub(candidate(4, 6))).toBe("Each game counts toward membership.");
    expect(homeSub(candidate(0, 6))).toBe("Each game counts toward membership.");
    expect(homeSub(candidate(15, 20))).toBe("Each game counts toward membership.");
    expect(homeSub(candidate(4, 0))).toBe("Each game counts toward membership.");
  });

  it("never names an internal heat rank in the subtitle", () => {
    for (const score of [0, 1, 2, 3, 4, 5, 6]) {
      expect(homeSub(candidate(score, 6))).not.toMatch(/Flame|Blaze|Spark|Ignition|Fire/);
    }
  });
});

describe("homeAmbient", () => {
  it("warms with the heat rank", () => {
    expect(homeAmbient(candidate(4, 6))).toBe("rgba(229,72,77,0.14)");
    expect(homeAmbient(candidate(1, 6))).toBe("rgba(255,216,77,0.13)");
  });
});

describe("home copy for members", () => {
  it("gives members no title or subtitle, regardless of streak", () => {
    for (const activeWeeks of [0, 4]) {
      const state: HumanityCardState = { kind: "member", activeWeeks, lastAttendedGame: 7, attendanceHistory: 0, window: 8, tenureGames: 1 };
      expect(homeTitle(state), state.kind).toBeNull();
      expect(homeSub(state), state.kind).toBeNull();
    }
  });
});

describe("devCardFixture", () => {
  it("pins the candidate demo to the Fire target", () => {
    const state = devCardFixture("candidate").state;
    expect(state).toEqual({ kind: "candidate", score: 4, personhoodThreshold: 6, gamesRemaining: 1 });
    expect(cardLookOf(state).progress).toBe(4 / 6);
  });
});

describe("memberDisplayName", () => {
  it("preserves the lite suffix even on member-family cards", () => {
    const member = { kind: "member", activeWeeks: 2, lastAttendedGame: 42, attendanceHistory: 0, window: 8, tenureGames: 1 } as const;
    expect(memberDisplayName(member, "erin.80")).toBe("erin.80");
    expect(memberDisplayName(member, "marlow.42")).toBe("marlow.42");
    expect(memberDisplayName({ kind: "caution", activeWeeks: 0, misses: 1, allowedMisses: 2, window: 4, lastAttendedGame: 3, attendanceHistory: 0, tenureGames: 1 }, "marlow.42")).toBe("marlow.42");
    expect(memberDisplayName({ kind: "suspended", reason: "attendance", tenureGames: 0 }, "marlow.42")).toBe("marlow.42");
  });

  it("does not reinterpret the supplied identity label", () => {
    const member = { kind: "member", activeWeeks: 2, lastAttendedGame: 42, attendanceHistory: 0, window: 8, tenureGames: 1 } as const;
    expect(memberDisplayName(member, "a.b.7")).toBe("a.b.7");
    expect(memberDisplayName(member, "jet.dev")).toBe("jet.dev");
    expect(memberDisplayName(member, "jet.")).toBe("jet.");
    expect(memberDisplayName(member, "42")).toBe("42");
  });

  it("renders non-member states verbatim", () => {
    expect(memberDisplayName(candidate(4, 6), "marlow.42")).toBe("marlow.42");
    expect(memberDisplayName({ kind: "devicehood" }, "marlow.42")).toBe("marlow.42");
    expect(memberDisplayName({ kind: "not-enrolled" }, "marlow.42")).toBe("marlow.42");
  });

  it("trims whitespace and keeps blanks as absent", () => {
    const member = { kind: "member", activeWeeks: 2, lastAttendedGame: 42, attendanceHistory: 0, window: 8, tenureGames: 1 } as const;
    expect(memberDisplayName(member, "  marlow.42  ")).toBe("marlow.42");
    expect(memberDisplayName(member, "")).toBe("");
    expect(memberDisplayName(member, undefined)).toBeUndefined();
  });
});
