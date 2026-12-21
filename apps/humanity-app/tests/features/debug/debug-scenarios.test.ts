// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * The debug panel's scenarios are built from the shared standing's own types
 * and derived as a live card is. These tests hold each one to the standing
 * it says it shows, the list to every situation a card can be in, and the
 * Pocket card's mirror to a face the worker reads back.
 */
import { describe, expect, it } from "vitest";
import { nextGame, playerStanding, restoreReadiness, type PlayerStanding } from "@individuality/standing";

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
  scenarioChoice,
  scenarioSnapshot,
  scenarioStage,
  scenarioState,
  type DebugScenarioId,
} from "@features/debug/debug-scenarios.ts";
import { NEXT_GAME_RULES } from "@features/card/domain/weekly-game-view.ts";
import { lookOf, STATUS_DOT } from "@humanity/shared/card-looks/look.ts";
import { rankForGames, TENURE_RANKS } from "@humanity/shared/card-looks/tenure.ts";
import { sanitizePocketFaceState } from "@humanity/shared/pocket/pocket-face-override.ts";
import { toPocketFaceState } from "@humanity/shared/pocket/pocket-face-state.ts";
import { deriveHumanityCardState } from "@humanity/shared/card/humanity-card-state.ts";

const NOW_MS = 1_800_000_000_000;
const IDS = DEBUG_SCENARIOS.map(({ id }) => id);

/** The package's own answer for a scenario: its chain, its rules, its choice. */
function standingOf(id: DebugScenarioId): PlayerStanding {
  const snapshot = scenarioSnapshot(id, undefined, undefined, undefined, NOW_MS);
  return playerStanding(snapshot.chain, snapshot.rules, scenarioChoice(id), NOW_MS);
}

const lookFor = (id: DebugScenarioId) => lookOf(toPocketFaceState(scenarioState(id)));

describe("debug scenarios", () => {
  it.each(DEBUG_SCENARIOS)("$id shows exactly the standing it names", ({ id, shows }) => {
    const standing = standingOf(id);
    expect(standing.stage).toBe(shows.stage);
    expect("seat" in standing ? standing.seat : undefined).toBe(shows.seat);
    expect(standing.stage === "member" ? standing.atRisk : undefined).toBe(shows.atRisk);
    // The card is the same standing, with the card's own fields beside it.
    expect(scenarioState(id, undefined, undefined, undefined, NOW_MS)).toMatchObject(standing);
    expect(scenarioStage(id)).toBe(shows.stage);
  });

  it("covers every stage and seat a card can show, at risk and not, with the choice that matters", () => {
    const shown = new Set(
      IDS.map((id) => {
        const standing = standingOf(id);
        const seat = "seat" in standing ? standing.seat : "-";
        const why = "seat" in standing && standing.seat === "sitting-out" ? `(${standing.why})` : "";
        const risk = standing.stage === "member" && standing.atRisk === true ? " at-risk" : "";
        return `${standing.stage} ${seat}${why}${risk}`;
      }),
    );
    for (const situation of [
      "new -",
      "candidate playing",
      "candidate out",
      "finishing playing",
      "member playing",
      "member sitting-out(no-choice)",
      "member sitting-out(skipping)",
      "member sitting-out(opted-out)",
      "member none",
      "member playing at-risk",
      "member sitting-out(skipping) at-risk",
      "member sitting-out(opted-out) at-risk",
      "member out",
      "member out at-risk",
      "member removable",
      "suspended playing",
      "suspended out",
      "removed -",
    ]) {
      expect(shown, situation).toContain(situation);
    }
    // What a stage and a seat do not tell apart, each with a scenario of its own.
    expect(standingOf("finishing-register")).toMatchObject({ step: "register" });
    expect(standingOf("finishing-ring")).toMatchObject({ step: "ring" });
    expect(standingOf("member-other")).toMatchObject({ origin: "other" });
    expect(standingOf("suspended")).toMatchObject({ cause: "missed-games", restore: "play" });
    expect(standingOf("suspended-restoring")).toMatchObject({ cause: "missed-games", restore: "ready" });
    expect(standingOf("suspended-ready-out")).toMatchObject({ restore: "ready", comeBack: "open" });
    expect(standingOf("suspended-administrative")).toMatchObject({ cause: "administrative", restore: null });
    expect(standingOf("candidate-out")).toMatchObject({ comeBack: "open" });
    expect(standingOf("candidate-out-closed")).toMatchObject({ comeBack: "closed" });
    expect(standingOf("member-out")).toMatchObject({ comeBack: "open", deadline: { aroundMs: expect.any(Number) } });
    expect(standingOf("member-out-closed")).toMatchObject({ comeBack: "closed" });
    // Removed with no row, and removed after taking a seat again.
    expect(scenarioSnapshot("removed").chain.row).toBeNull();
    expect(scenarioSnapshot("removed-reseated").chain).toMatchObject({ row: { participant: { recognition: "NotRecognized" } }, seat: { list: "players" } });
  });

  it("splits the two scenarios with no score row as the card does", () => {
    expect(scenarioState("devicehood")).toMatchObject({ stage: "new", devicehood: true });
    expect(scenarioState("not-enrolled")).toMatchObject({ stage: "new", devicehood: false });
  });

  it("drives the two Devicehood scenarios from the lite ring, not the record", () => {
    // The panel exists to show what the chain says, so a scenario that
    // reached its state through the pre-ring presence fallback would stop
    // exercising the path the real card takes. Flipping the record proves
    // which one decided: the ring answer must win either way.
    expect(deriveHumanityCardState({ ...scenarioSnapshot("devicehood"), isLitePerson: false })).toMatchObject({ devicehood: true });
    expect(deriveHumanityCardState({ ...scenarioSnapshot("not-enrolled"), isLitePerson: true })).toMatchObject({ devicehood: false });
  });

  it("puts the restore only where the standing's guard sends it", () => {
    const between = { kind: "none", lastIndex: 42, next: null } as const;
    const readiness = (id: DebugScenarioId) => restoreReadiness(standingOf(id), between, NOW_MS / 1000);
    expect(readiness("suspended-restoring")).toEqual({ restore: "send" });
    expect(readiness("suspended")).toEqual({ restore: "no", why: "needs-games" });
    expect(readiness("suspended-ready-out")).toEqual({ restore: "no", why: "no-seat" });
    expect(readiness("suspended-administrative")).toEqual({ restore: "no", why: "administrative" });
    expect(readiness("removed")).toEqual({ restore: "no", why: "not-suspended" });
  });

  it("raises the game a member at risk must play only in the at-risk scenarios, and marks who sits it out", () => {
    const now = NOW_MS / 1000;
    const open = {
      kind: "game",
      index: 43,
      phase: "registration",
      startAt: now + 7_200,
      registrationEndsAt: now + 3_600,
      playEndsAt: now + 7_500,
      registered: false,
      next: null,
    } as const;
    const block = (id: DebugScenarioId) => nextGame(standingOf(id), open, scenarioChoice(id), now, NEXT_GAME_RULES);
    expect(block("at-risk")).toMatchObject({ tone: "at-risk", note: "play-this-game", mustPlay: { sittingOut: false }, missSuspends: true });
    for (const id of ["at-risk-skipping", "at-risk-opted-out"] as const) {
      expect(block(id), id).toMatchObject({ tone: "at-risk", note: "missing-suspends", mustPlay: { gameIndex: 43, sittingOut: true, savable: true } });
    }
    expect(block("member")).toMatchObject({ tone: null, mustPlay: null, missSuspends: false, optOut: "membership" });
    expect(block("member-out")).toMatchObject({ tone: "out", mustPlay: null, optOut: null, missSuspends: false });
    expect(block("member-removable")).toMatchObject({ tone: "removable", optOut: null });
    // No way back on this account: no button.
    expect(block("member-out-closed")).toMatchObject({ action: null });
    expect(block("member-no-choice").action).toMatchObject({ does: "sign-up" });
    expect(block("removed")).toMatchObject({ face: "hidden" });
  });
});

describe("the Pocket card's mirror of a scenario", () => {
  it.each(IDS)("%s is a face the worker reads back as written", (id) => {
    const face = toPocketFaceState(scenarioState(id));
    expect(sanitizePocketFaceState(JSON.parse(JSON.stringify(face)))).toEqual(face);
  });

  // The words and overlays of .claude/plans/standing/words-draft.md, "Card status".
  it.each([
    ["at-risk", "At risk", "tab"],
    ["at-risk-skipping", "At risk", "tab"],
    ["member-out", "Not playing", "none"],
    // Out of the games no miss is recorded: the card says not playing, not at risk.
    ["member-out-at-risk", "Not playing", "none"],
    ["member-removable", "Can be removed", "tab"],
    ["suspended-restoring", "Restoring\u2026", "cut"],
    ["suspended", "Suspended", "cut"],
    // Ready, but out of the games: nothing is sent until they sign up.
    ["suspended-ready-out", "Suspended", "cut"],
    ["suspended-administrative", "Suspended", "cut"],
  ] as const)("%s reads %s on the member's card, with the %s", (id, words, overlay) => {
    const look = lookFor(id);
    expect(look).toMatchObject({ stage: "member", overlay });
    expect(look.status).toBe(`${look.rank?.label} Member${STATUS_DOT}${words}`);
  });

  it("reads an ended Membership as its words alone, cut", () => {
    for (const id of ["removed", "removed-reseated"] as const) {
      expect(lookFor(id), id).toMatchObject({ stage: "member", status: "Membership ended", overlay: "cut" });
    }
  });

  it("reads a candidate as Candidate whatever their seat, and a member in good standing with no words beside the rank", () => {
    for (const id of ["candidate", "candidate-out", "candidate-out-closed"] as const) {
      expect(lookFor(id), id).toMatchObject({ stage: "candidate", status: "Candidate", overlay: "none" });
    }
    for (const id of ["member", "member-no-choice", "member-skipping", "member-opted-out", "finishing-ring", "finishing-register"] as const) {
      const look = lookFor(id);
      expect(look, id).toMatchObject({ stage: "member", overlay: "none" });
      expect(look.status, id).toBe(`${look.rank?.label} Member`);
    }
    expect(lookFor("member-other")).toMatchObject({ rank: null, status: "Member", overlay: "none" });
    for (const id of ["devicehood", "not-enrolled"] as const) expect(lookFor(id)).toMatchObject({ stage: "device", status: null });
  });
});

describe("isDebugScenarioId", () => {
  it("accepts every scenario this build offers", () => {
    for (const scenario of DEBUG_SCENARIOS) {
      expect(isDebugScenarioId(scenario.id)).toBe(true);
    }
  });

  it("rejects ids a persisted store may still carry from an older build", () => {
    // `lite` was a scenario until 2026-09-04; `membership-ready` and `caution` until the shared standing.
    for (const value of ["lite", "ready", "membership-ready", "caution", "toString", "", null, undefined, 1]) {
      expect(isDebugScenarioId(value), String(value)).toBe(false);
    }
  });

  it("draws the candidate at the panel's score and threshold", () => {
    for (const progress of [
      { score: 0, threshold: 10 },
      { score: 7, threshold: 10 },
      { score: 18, threshold: 30 },
    ]) {
      expect(scenarioState("candidate", progress)).toMatchObject({ stage: "candidate", progress });
    }
    // At the threshold the chain takes the registration: the card is finishing, as a live one would be.
    expect(scenarioState("candidate", { score: 12, threshold: 12 })).toMatchObject({ stage: "finishing", step: "register" });
  });

  it("clamps a candidate progress to whole numbers, a threshold of at least one, and a score within it", () => {
    expect(clampCandidateProgress({ score: 9, threshold: 5 })).toEqual({ score: 5, threshold: 5 });
    expect(clampCandidateProgress({ score: -3, threshold: 0 })).toEqual({ score: 0, threshold: 1 });
    expect(clampCandidateProgress({ score: 2.6, threshold: 99 })).toEqual({ score: 3, threshold: MAX_DEBUG_THRESHOLD });
    expect(clampCandidateProgress({ score: Number.NaN, threshold: Number.NaN })).toEqual({ score: 4, threshold: 10 });
  });

  it("carries the panel's streak on the scenarios that hold Membership, never the card's rank", () => {
    for (const id of ["member", "finishing-ring", "finishing-register"] as const) {
      for (const weeks of [1, 2, 13, MAX_DEBUG_STREAK]) {
        const state = scenarioState(id, undefined, weeks);
        expect(state, `${id} ${weeks}`).toMatchObject({ activeWeeks: weeks });
        expect(lookOf(toPocketFaceState(state)).rank?.id, `${id} ${weeks}`).toBe(rankForGames(DEFAULT_TENURE_GAMES).id);
      }
    }
    expect(scenarioState("member")).toMatchObject({ activeWeeks: DEFAULT_MEMBER_WEEKS });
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
    const ranked = IDS.filter((id) => ["member", "finishing", "suspended"].includes(scenarioStage(id)) && id !== "member-other");
    expect(ranked.length).toBeGreaterThan(10);
    for (const id of ranked) {
      for (const rank of TENURE_RANKS) {
        const state = scenarioState(id, undefined, undefined, rank.fromGames);
        expect(state, `${id} ${rank.id}`).toMatchObject({ tenureGames: rank.fromGames });
        expect(lookOf(toPocketFaceState(state)).rank?.id, `${id} ${rank.id}`).toBe(rank.id);
      }
    }
  });

  it("keeps the streak and the tenure apart", () => {
    expect(scenarioState("member", undefined, 4, 52)).toMatchObject({ activeWeeks: 4, tenureGames: 52 });
  });

  it("offers the plain card and every share of a candidate's progress", () => {
    expect(lookFor("devicehood").stage).toBe("device");
    for (const score of [0, 5, 9]) {
      const face = toPocketFaceState(scenarioState("candidate", { score, threshold: 10 }));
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
