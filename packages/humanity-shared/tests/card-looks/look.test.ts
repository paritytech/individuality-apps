// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import { describe, expect, it } from "vitest";

import { lookOf, progressOf, STATUS_DOT } from "@humanity/shared/card-looks/look.ts";
import { GAMES_PER_WEEK, rankForGames, TENURE_RANKS, weeks, years } from "@humanity/shared/card-looks/tenure.ts";

describe("the tenure ladder", () => {
  it("counts a week of tenure as one game, as a production network plays", () => {
    expect(GAMES_PER_WEEK).toBe(1);
    expect(weeks(1)).toBe(1);
    expect(years(1)).toBe(52);
  });

  it("starts each rank where the notes put it, in weeks", () => {
    expect(TENURE_RANKS.map((rank) => [rank.id, rank.fromGames])).toEqual([
      ["fresh", 1],
      ["returning", 2],
      ["regular", 4],
      ["familiar", 8],
      ["reliable", 13],
      ["strong", 26],
      ["enduring", 39],
      ["veteran", 52],
    ]);
  });

  it("rises strictly, from one game", () => {
    expect(TENURE_RANKS[0]?.fromGames).toBe(1);
    for (let i = 1; i < TENURE_RANKS.length; i++) {
      expect(TENURE_RANKS[i]!.fromGames).toBeGreaterThan(TENURE_RANKS[i - 1]!.fromGames);
    }
  });

  it("ranks a tenure by the highest rank it has reached", () => {
    expect(rankForGames(0).id).toBe("fresh");
    expect(rankForGames(1).id).toBe("fresh");
    expect(rankForGames(2).id).toBe("returning");
    expect(rankForGames(7).id).toBe("regular");
    expect(rankForGames(8).id).toBe("familiar");
    expect(rankForGames(13).id).toBe("reliable");
    expect(rankForGames(51).id).toBe("enduring");
    expect(rankForGames(52).id).toBe("veteran");
    expect(rankForGames(500).id).toBe("veteran");
  });

  it("gives a tenure it cannot read the first rank", () => {
    expect(rankForGames(Number.NaN).id).toBe("fresh");
    expect(rankForGames(-3).id).toBe("fresh");
  });
});

describe("lookOf", () => {
  it("draws the plain device card before games, with no status line", () => {
    for (const kind of ["not-enrolled", "devicehood"] as const) {
      expect(lookOf({ kind })).toEqual({ stage: "device", rank: null, progress: null, status: null, overlay: "none" });
    }
  });

  it("draws a candidate's share of the threshold", () => {
    expect(lookOf({ kind: "candidate", score: 30, threshold: 120 })).toMatchObject({
      stage: "candidate",
      progress: 0.25,
      status: "Candidate",
      overlay: "none",
    });
    expect(progressOf(200, 120)).toBe(1);
    expect(progressOf(5, 0)).toBe(0);
  });

  it("ranks a member by tenure, not by streak", () => {
    const look = lookOf({ kind: "member", weeks: 1, tenureGames: 30 });
    expect(look.rank?.id).toBe("strong");
    expect(look.status).toBe("Strong Member");
    expect(lookOf({ kind: "membership-ready", weeks: 0, tenureGames: 0 }).rank?.id).toBe("fresh");
  });

  it("draws a face stored without a tenure as the first rank", () => {
    expect(lookOf({ kind: "member", weeks: 40 }).rank?.id).toBe("fresh");
  });

  it("keeps the rank under Caution and Suspended, and only adds the overlay", () => {
    const caution = lookOf({ kind: "caution", misses: 1, allowedMisses: 2, tenureGames: 60 });
    expect(caution).toMatchObject({ stage: "member", overlay: "caution", status: `Veteran Member${STATUS_DOT}Caution` });
    expect(caution.rank?.id).toBe("veteran");
    const suspended = lookOf({ kind: "suspended", tenureGames: 60 });
    expect(suspended).toMatchObject({ stage: "member", overlay: "suspended", status: `Veteran Member${STATUS_DOT}Suspended` });
  });
});
