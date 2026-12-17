// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Where a person stands, as what their card shows: the one function every
 * surface asks (the Pocket card's materials and flat faces, and the app's own
 * card), so no surface decides a look on its own.
 *
 * A look is made of independent aspects:
 *
 * - **stage**: which card it is. `device` is the plain card someone gets with
 *   the app, before signing up for games: name, mark and QR glyph, nothing
 *   else. `candidate` adds the word Candidate, the progress line and the
 *   wordmark printed in an ink that darkens with progress. `member` is metal
 *   with a raised wordmark, in the tenure rank's colours.
 * - **rank**: a member's tenure rank (`tenure.ts`). Caution and Suspended keep
 *   it: a suspended Veteran is still a Veteran Member, suspended. Null for a
 *   member whose tenure is not known: the card is the first rank's metal and
 *   reads "Member", so it never claims a rank nothing backs.
 * - **progress**: a candidate's share of the personhood threshold, 0 to 1.
 * - **status**: the line under the name, or none.
 * - **overlay**: what a member's state adds on top of an unchanged card.
 *   Caution sticks a tab on the right edge; Suspended punches a hole and cuts
 *   a corner off, like a cancelled ID card. Neither changes the card under it.
 *
 * How each aspect is drawn lives elsewhere (`designs.ts` and the renderers),
 * so changing one never needs a change here, and this table is what to read
 * to know what a card will show.
 */
import { rankForGames, type TenureRank } from "@humanity/shared/card-looks/tenure.ts";

/**
 * A member's tenure, in games attended while recognised (`tenure.ts`), or
 * null where it is not known: a runtime that does not keep the count, no
 * participant record to read it from, or a face stored before the field
 * existed. Each surface turns what it read into this once, where it reads
 * it; 0 is a known tenure of no games, and is the first rank.
 */
export type TenureGames = number | null;

/**
 * Where a person stands, in what a card reads of it: the only input `lookOf`
 * takes. Each surface hands it its own record of the standing (the Pocket
 * card its stored face, `PocketFaceState`, which carries more), so this
 * module depends on none of them.
 */
export type CardStanding =
  | { readonly kind: "not-enrolled" | "devicehood" }
  | { readonly kind: "candidate"; readonly score: number; readonly threshold: number }
  | { readonly kind: "membership-ready" | "member" | "caution" | "suspended"; readonly tenureGames: TenureGames };

export type CardStage = "device" | "candidate" | "member";
export type CardOverlay = "none" | "caution" | "suspended";

export interface CardLook {
  readonly stage: CardStage;
  /**
   * Members only, Caution and Suspended included; null on a member's card too
   * when the tenure is not known (drawn as the first rank's metal, `designOf`).
   */
  readonly rank: TenureRank | null;
  /** Candidates only: the share of the personhood threshold reached, 0 to 1. */
  readonly progress: number | null;
  /** The line under the name, or null for none. ASCII apart from the middle dot (`STATUS_DOT`). */
  readonly status: string | null;
  readonly overlay: CardOverlay;
}

/** The separator between a rank and a state on the status line. */
export const STATUS_DOT = " \u00B7 ";

/** A member's status line: `<Rank> Member`, or plain `Member` when the rank is not known, then the state. */
function memberStatus(rank: TenureRank | null, state?: string): string {
  const member = rank === null ? "Member" : `${rank.label} Member`;
  return state === undefined ? member : `${member}${STATUS_DOT}${state}`;
}

/** A member's look: its rank (none when the tenure is not known), status line and overlay. */
function memberLook(tenureGames: TenureGames, overlay: CardOverlay, state?: string): CardLook {
  const rank = tenureGames === null ? null : rankForGames(tenureGames);
  return { stage: "member", rank, progress: null, status: memberStatus(rank, state), overlay };
}

/**
 * A candidate's progress: the share of the threshold reached, clamped to
 * 0..1, and 0 for a figure that is not one. A share, not a count of games, so
 * a threshold of 10 and one of 30 draw the same line. Every surface reads it
 * from here: the materials line, the flat line the worker eases, the app's
 * card.
 */
export function progressOf(score: number, threshold: number): number {
  if (!Number.isFinite(score) || !Number.isFinite(threshold) || threshold <= 0) return 0;
  return Math.min(1, Math.max(0, score / threshold));
}

/** What the card of a person standing at `state` shows. */
export function lookOf(state: CardStanding): CardLook {
  switch (state.kind) {
    case "not-enrolled":
    case "devicehood":
      return { stage: "device", rank: null, progress: null, status: null, overlay: "none" };
    case "candidate":
      return {
        stage: "candidate",
        rank: null,
        progress: progressOf(state.score, state.threshold),
        status: "Candidate",
        overlay: "none",
      };
    case "membership-ready":
    case "member":
      return memberLook(state.tenureGames, "none");
    case "caution":
      return memberLook(state.tenureGames, "caution", "Caution");
    case "suspended":
      return memberLook(state.tenureGames, "suspended", "Suspended");
  }
}
