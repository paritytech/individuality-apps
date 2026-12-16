// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import { describe, expect, it } from "vitest";

import {
  clampCandidateProgress,
  clampMemberWeeks,
  clampTenureGames,
  DEBUG_SCENARIOS,
  DEFAULT_MEMBER_WEEKS,
  DEFAULT_TENURE_GAMES,
  isDebugScenarioId,
  MAX_DEBUG_STREAK,
  MAX_DEBUG_THRESHOLD,
  scenarioSnapshot,
  type DebugScenarioId,
} from "@features/debug/debug-scenarios.ts";
import { matrixLabel } from "@features/debug/debug-personhood.ts";
import { lookOf } from "@humanity/shared/card-looks/look.ts";
import { rankForGames, TENURE_RANKS } from "@humanity/shared/card-looks/tenure.ts";
import { toPocketFaceState } from "@humanity/shared/pocket/pocket-face-state.ts";
import {
  deriveHumanityCardState,
  personhoodStateFor,
  type HumanityCardState,
} from "@humanity/shared/card/humanity-card-state.ts";

const expectedKinds: Record<DebugScenarioId, HumanityCardState["kind"]> = {
  "not-enrolled": "not-enrolled",
  devicehood: "devicehood",
  candidate: "candidate",
  "membership-ready": "membership-ready",
  member: "member",
  caution: "caution",
  suspended: "suspended",
};

describe("debug scenarios", () => {
  it("derives every selectable card state through the card domain", () => {
    for (const { id } of DEBUG_SCENARIOS) {
      expect(deriveHumanityCardState(scenarioSnapshot(id)).kind).toBe(
        expectedKinds[id],
      );
    }
  });

  it("distinguishes membership ready from a recognized member", () => {
    const readySnapshot = scenarioSnapshot("membership-ready");
    const memberSnapshot = scenarioSnapshot("member");

    expect(
      matrixLabel(
        deriveHumanityCardState(readySnapshot),
        personhoodStateFor(readySnapshot),
      ),
    ).toContain("Membership ready");
    expect(
      matrixLabel(
        deriveHumanityCardState(memberSnapshot),
        personhoodStateFor(memberSnapshot),
      ),
    ).toBe("Member (included)");
  });

  it("drives the two Devicehood scenarios from the lite ring, not the record", () => {
    // The panel exists to show what the chain says, so a scenario that
    // reached its state through the pre-ring presence fallback would stop
    // exercising the path the real card takes. Flipping the record proves
    // which one decided: the ring answer must win either way.
    expect(
      deriveHumanityCardState({
        ...scenarioSnapshot("devicehood"),
        isLitePerson: false,
      }).kind,
    ).toBe("devicehood");
    expect(
      deriveHumanityCardState({
        ...scenarioSnapshot("not-enrolled"),
        isLitePerson: true,
      }).kind,
    ).toBe("not-enrolled");
  });
});

describe("isDebugScenarioId", () => {
  it("accepts every scenario this build offers", () => {
    for (const scenario of DEBUG_SCENARIOS) {
      expect(isDebugScenarioId(scenario.id)).toBe(true);
    }
  });

  it("rejects ids a persisted store may still carry from an older build", () => {
    // `lite` was a scenario until 2026-09-04.
    for (const value of ["lite", "ready", "", null, undefined, 1]) {
      expect(isDebugScenarioId(value), String(value)).toBe(false);
    }
  });

  it("draws the candidate at the panel's score and threshold", () => {
    for (const progress of [
      { score: 0, threshold: 10 },
      { score: 7, threshold: 10 },
      { score: 12, threshold: 12 },
      { score: 18, threshold: 30 },
    ]) {
      const state = deriveHumanityCardState(scenarioSnapshot("candidate", progress));
      expect(state).toMatchObject({
        kind: "candidate",
        score: progress.score,
        personhoodThreshold: progress.threshold,
      });
    }
  });

  it("clamps a candidate progress to whole numbers, a threshold of at least one, and a score within it", () => {
    expect(clampCandidateProgress({ score: 9, threshold: 5 })).toEqual({ score: 5, threshold: 5 });
    expect(clampCandidateProgress({ score: -3, threshold: 0 })).toEqual({ score: 0, threshold: 1 });
    expect(clampCandidateProgress({ score: 2.6, threshold: 99 })).toEqual({ score: 3, threshold: MAX_DEBUG_THRESHOLD });
    expect(clampCandidateProgress({ score: Number.NaN, threshold: Number.NaN })).toEqual({ score: 4, threshold: 10 });
  });

  it("carries the panel's streak on both member scenarios, never the card's rank", () => {
    for (const id of ["member", "membership-ready"] as const) {
      for (const weeks of [1, 2, 13, MAX_DEBUG_STREAK]) {
        const state = deriveHumanityCardState(scenarioSnapshot(id, undefined, weeks));
        expect(state, `${id} ${weeks}`).toMatchObject({ kind: id, activeWeeks: weeks });
        expect(lookOf(toPocketFaceState(state)).rank?.id, `${id} ${weeks}`).toBe(rankForGames(DEFAULT_TENURE_GAMES).id);
      }
    }
    const fallback = deriveHumanityCardState(scenarioSnapshot("member"));
    expect(fallback).toMatchObject({ activeWeeks: DEFAULT_MEMBER_WEEKS });
  });

  it("keeps the streak a whole number of weeks between one and a year", () => {
    expect(clampMemberWeeks(30)).toBe(30);
    expect(clampMemberWeeks(2.6)).toBe(3);
    expect(clampMemberWeeks(9_999)).toBe(MAX_DEBUG_STREAK);
    expect(clampMemberWeeks(0)).toBe(1);
    expect(clampMemberWeeks(-5)).toBe(1);
    expect(clampMemberWeeks(Number.NaN)).toBe(DEFAULT_MEMBER_WEEKS);
  });
});

describe("debug tenure", () => {
  it("draws every rank on every ranked scenario, through the face the Pocket card gets", () => {
    for (const id of ["membership-ready", "member", "caution", "suspended"] as const) {
      for (const rank of TENURE_RANKS) {
        const state = deriveHumanityCardState(scenarioSnapshot(id, undefined, undefined, rank.fromGames));
        expect(state, `${id} ${rank.id}`).toMatchObject({ kind: id, tenureGames: rank.fromGames });
        expect(lookOf(toPocketFaceState(state)).rank?.id, `${id} ${rank.id}`).toBe(rank.id);
      }
    }
  });

  it("keeps the streak and the tenure apart", () => {
    const state = deriveHumanityCardState(scenarioSnapshot("member", undefined, 4, 52));
    expect(state).toMatchObject({ activeWeeks: 4, tenureGames: 52 });
  });

  it("offers the plain card and every share of a candidate's progress", () => {
    expect(lookOf(toPocketFaceState(deriveHumanityCardState(scenarioSnapshot("devicehood")))).stage).toBe("device");
    for (const score of [0, 5, 10]) {
      const face = toPocketFaceState(deriveHumanityCardState(scenarioSnapshot("candidate", { score, threshold: 10 })));
      expect(lookOf(face)).toMatchObject({ stage: "candidate", progress: score / 10 });
    }
  });

  it("snaps a tenure to the first game of its rank", () => {
    expect(clampTenureGames(30)).toBe(26);
    expect(clampTenureGames(400)).toBe(52);
    expect(clampTenureGames(0)).toBe(1);
    expect(clampTenureGames(Number.NaN)).toBe(DEFAULT_TENURE_GAMES);
  });
});
