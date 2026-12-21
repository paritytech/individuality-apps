// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import { describe, expect, it } from "vitest";

import { designOf, RANK_DESIGNS } from "@humanity/shared/card-looks/designs.ts";
import { lookOf, progressOf, STATUS_DOT, type CardStanding } from "@humanity/shared/card-looks/look.ts";
import {
  FIRST_RANK,
  GAMES_PER_WEEK,
  rankForGames,
  TENURE_RANKS,
  tenureRank,
  weeks,
  years,
} from "@humanity/shared/card-looks/tenure.ts";

describe("the tenure ladder", () => {
  it("counts a week of tenure as one game, as a production network plays", () => {
    expect(GAMES_PER_WEEK).toBe(1);
    expect(weeks(1)).toBe(1);
    expect(years(1)).toBe(52);
  });

  // The one test that pins the notes' values: it is meant to be updated with
  // the ladder (README.md, "Add a rank"). The others hold for any ladder.
  it("starts each rank where the notes put it, in weeks", () => {
    expect(TENURE_RANKS.map((rank) => [rank.id, rank.fromGames, rank.family])).toEqual([
      ["fresh", 1, "silver"],
      ["returning", 2, "silver"],
      ["regular", 4, "silver"],
      ["familiar", 8, "silver"],
      ["reliable", 13, "dark-silver"],
      ["strong", 26, "dark-silver"],
      ["enduring", 39, "dark-silver"],
      ["veteran", 52, "black"],
    ]);
  });

  it("rises strictly, from one game, with unique ids", () => {
    expect(FIRST_RANK).toBe(TENURE_RANKS[0]);
    expect(FIRST_RANK.fromGames).toBe(1);
    for (let i = 1; i < TENURE_RANKS.length; i++) {
      expect(TENURE_RANKS[i]!.fromGames).toBeGreaterThan(TENURE_RANKS[i - 1]!.fromGames);
    }
    expect(new Set(TENURE_RANKS.map((rank) => rank.id)).size).toBe(TENURE_RANKS.length);
  });

  it("never lightens the family as tenure grows", () => {
    const order = ["silver", "dark-silver", "black"];
    const families = TENURE_RANKS.map((rank) => order.indexOf(rank.family));
    expect(families).toEqual([...families].sort((a, b) => a - b));
  });

  it("ranks a tenure by the highest rank it has reached", () => {
    TENURE_RANKS.forEach((rank, i) => {
      expect(rankForGames(rank.fromGames)).toBe(rank);
      const next = TENURE_RANKS[i + 1];
      if (next !== undefined) expect(rankForGames(next.fromGames - 1)).toBe(rank);
      if (i > 0) expect(rankForGames(rank.fromGames - 1)).toBe(TENURE_RANKS[i - 1]);
    });
    expect(rankForGames(TENURE_RANKS.at(-1)!.fromGames * 10)).toBe(TENURE_RANKS.at(-1));
    expect(rankForGames(0)).toBe(FIRST_RANK);
  });

  it("finds a rank by its id", () => {
    for (const rank of TENURE_RANKS) expect(tenureRank(rank.id)).toBe(rank);
  });

  it("gives a tenure it cannot read the first rank", () => {
    expect(rankForGames(Number.NaN)).toBe(FIRST_RANK);
    expect(rankForGames(-3)).toBe(FIRST_RANK);
  });
});

describe("lookOf", () => {
  it("draws the plain device card before games, with no status line", () => {
    expect(lookOf({ stage: "new" })).toEqual({ stage: "device", rank: null, progress: null, status: null, overlay: "none" });
  });

  it("draws a candidate's share of the threshold", () => {
    expect(lookOf({ stage: "candidate", score: 30, threshold: 120 })).toMatchObject({
      stage: "candidate",
      progress: 0.25,
      status: "Candidate",
      overlay: "none",
    });
    expect(progressOf(200, 120)).toBe(1);
    expect(progressOf(-2, 10)).toBe(0);
    expect(progressOf(5, 0)).toBe(0);
    expect(progressOf(Number.NaN, 10)).toBe(0);
    // A share of the threshold, so a point is the same length of line whatever the threshold.
    expect(progressOf(3, 10)).toBe(progressOf(9, 30));
  });

  it("ranks a member by tenure, its label on the status line", () => {
    for (const rank of TENURE_RANKS) {
      const look = lookOf({ stage: "member", tenureGames: rank.fromGames, mark: null });
      expect(look).toMatchObject({ stage: "member", rank, status: `${rank.label} Member`, overlay: "none" });
      expect(designOf(look)).toBe(RANK_DESIGNS[rank.id]);
    }
  });

  it("claims no rank for a tenure that is not known: the first rank's metal, read as plain Member", () => {
    const look = lookOf({ stage: "member", tenureGames: null, mark: null });
    expect(look).toMatchObject({ stage: "member", rank: null, status: "Member", overlay: "none" });
    expect(designOf(look)).toBe(RANK_DESIGNS[FIRST_RANK.id]);
    expect(lookOf({ stage: "member", tenureGames: null, mark: "at-risk" }).status).toBe(`Member${STATUS_DOT}At risk`);
    expect(lookOf({ stage: "suspended", tenureGames: null, restoring: false })).toMatchObject({
      rank: null,
      status: `Member${STATUS_DOT}Suspended`,
      overlay: "cut",
    });
  });

  it("ranks a known tenure of no games as the first rank", () => {
    const look = lookOf({ stage: "member", tenureGames: 0, mark: null });
    expect(look.rank).toBe(FIRST_RANK);
    expect(look.status).toBe(`${FIRST_RANK.label} Member`);
  });

  // The words and overlays of .claude/plans/standing/words-draft.md, "Card status".
  it.each([
    [{ stage: "member", mark: "at-risk" }, "At risk", "tab"],
    [{ stage: "member", mark: "out" }, "Not playing", "none"],
    [{ stage: "member", mark: "removable" }, "Can be removed", "tab"],
    [{ stage: "suspended", restoring: true }, "Restoring\u2026", "cut"],
    [{ stage: "suspended", restoring: false }, "Suspended", "cut"],
  ] as const)("keeps the rank under %o, and only adds the words and the overlay", (standing, words, overlay) => {
    for (const rank of TENURE_RANKS) {
      expect(lookOf({ ...standing, tenureGames: rank.fromGames } as CardStanding)).toEqual({
        stage: "member",
        rank,
        progress: null,
        status: `${rank.label} Member${STATUS_DOT}${words}`,
        overlay,
      });
    }
  });

  it("reads an ended Membership as its words alone, on the metal it earned, cut", () => {
    expect(lookOf({ stage: "removed", tenureGames: null })).toEqual({
      stage: "member",
      rank: null,
      progress: null,
      status: "Membership ended",
      overlay: "cut",
    });
    const veteran = TENURE_RANKS.at(-1)!;
    expect(lookOf({ stage: "removed", tenureGames: veteran.fromGames })).toMatchObject({ rank: veteran, status: "Membership ended" });
  });

  it("says Candidate for a candidate whatever their seat: the card has no seat to show", () => {
    expect(lookOf({ stage: "candidate", score: 0, threshold: 10 })).toMatchObject({ status: "Candidate", overlay: "none" });
  });
});
