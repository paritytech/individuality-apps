// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import { describe, expect, it } from "vitest";

import { lookOf, progressOf, STATUS_DOT } from "@humanity/shared/card-looks/look.ts";
import { rankForWeeks, TENURE_RANKS } from "@humanity/shared/card-looks/tenure.ts";

describe("the tenure ladder", () => {
  it("rises strictly, from one week", () => {
    expect(TENURE_RANKS[0]?.fromWeeks).toBe(1);
    for (let i = 1; i < TENURE_RANKS.length; i++) {
      expect(TENURE_RANKS[i]!.fromWeeks).toBeGreaterThan(TENURE_RANKS[i - 1]!.fromWeeks);
    }
  });

  it("ranks a tenure by the highest rank it has reached", () => {
    expect(rankForWeeks(0).id).toBe("fresh");
    expect(rankForWeeks(1).id).toBe("fresh");
    expect(rankForWeeks(2).id).toBe("returning");
    expect(rankForWeeks(7).id).toBe("regular");
    expect(rankForWeeks(8).id).toBe("familiar");
    expect(rankForWeeks(13).id).toBe("reliable");
    expect(rankForWeeks(51).id).toBe("enduring");
    expect(rankForWeeks(52).id).toBe("veteran");
    expect(rankForWeeks(500).id).toBe("veteran");
  });

  it("gives a tenure it cannot read the first rank", () => {
    expect(rankForWeeks(Number.NaN).id).toBe("fresh");
    expect(rankForWeeks(-3).id).toBe("fresh");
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
    const look = lookOf({ kind: "member", weeks: 1, tenureWeeks: 30 });
    expect(look.rank?.id).toBe("strong");
    expect(look.status).toBe("Strong Member");
    expect(lookOf({ kind: "membership-ready", weeks: 0, tenureWeeks: 0 }).rank?.id).toBe("fresh");
  });

  it("draws a face stored without a tenure as the first rank", () => {
    expect(lookOf({ kind: "member", weeks: 40 }).rank?.id).toBe("fresh");
  });

  it("keeps the rank under Caution and Suspended, and only adds the overlay", () => {
    const caution = lookOf({ kind: "caution", misses: 1, allowedMisses: 2, tenureWeeks: 60 });
    expect(caution).toMatchObject({ stage: "member", overlay: "caution", status: `Veteran Member${STATUS_DOT}Caution` });
    expect(caution.rank?.id).toBe("veteran");
    const suspended = lookOf({ kind: "suspended", tenureWeeks: 60 });
    expect(suspended).toMatchObject({ stage: "member", overlay: "suspended", status: `Veteran Member${STATUS_DOT}Suspended` });
  });
});
