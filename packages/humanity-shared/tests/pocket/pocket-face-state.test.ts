// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import { describe, expect, it } from "vitest";

import type { HumanityCardState } from "@humanity/shared/card/humanity-card-state.ts";
import { lookOf } from "@humanity/shared/card-looks/look.ts";
import { TENURE_RANKS } from "@humanity/shared/card-looks/tenure.ts";
import { toPocketFaceState } from "@humanity/shared/pocket/pocket-face-state.ts";

const MEMBER = { activeWeeks: 3, lastAttendedGame: 42, attendanceHistory: 0b111, window: 4 };

describe("toPocketFaceState", () => {
  it("hands the tenure to the face of every member-family state and of Suspended", () => {
    expect(toPocketFaceState({ kind: "member", ...MEMBER, tenureGames: 26 })).toEqual({
      kind: "member",
      weeks: 3,
      tenureGames: 26,
    });
    expect(toPocketFaceState({ kind: "membership-ready", ...MEMBER, tenureGames: 8 })).toEqual({
      kind: "membership-ready",
      weeks: 3,
      tenureGames: 8,
    });
    expect(
      toPocketFaceState({ kind: "caution", ...MEMBER, misses: 1, allowedMisses: 1, tenureGames: 52 }),
    ).toEqual({ kind: "caution", misses: 1, allowedMisses: 1, window: 4, tenureGames: 52 });
    expect(toPocketFaceState({ kind: "suspended", reason: "ring", tenureGames: 13 })).toEqual({
      kind: "suspended",
      tenureGames: 13,
    });
  });

  it("ranks the face by the tenure, not by the streak", () => {
    const face = toPocketFaceState({ kind: "member", ...MEMBER, activeWeeks: 0, tenureGames: 52 });
    expect(lookOf(face).rank?.id).toBe("veteran");
  });

  it("reads a state stored before the tenure existed as one whose tenure is not known", () => {
    // A card restored from the query cache or the durable snapshot of an
    // older build: typed as carrying a tenure, holding none.
    const stored = [
      { kind: "member", ...MEMBER },
      { kind: "caution", ...MEMBER, misses: 1, allowedMisses: 1 },
      { kind: "suspended", reason: "attendance" },
      { kind: "member", ...MEMBER, tenureGames: "52" },
    ] as unknown as HumanityCardState[];
    for (const state of stored) {
      const face = toPocketFaceState(state);
      expect(face).toEqual(expect.objectContaining({ tenureGames: null }));
      expect(lookOf(face).rank).toBeNull();
    }
  });

  it("hands on a tenure of no games, which is the first rank", () => {
    const face = toPocketFaceState({ kind: "member", ...MEMBER, tenureGames: 0 });
    expect(face).toEqual(expect.objectContaining({ tenureGames: 0 }));
    expect(lookOf(face).rank?.id).toBe(TENURE_RANKS[0]!.id);
  });
});
