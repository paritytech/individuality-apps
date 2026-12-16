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
 *   it: a suspended Veteran is still a Veteran Member, suspended.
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
 * Where a person stands, in what a card reads of it: the only input `lookOf`
 * takes. Each surface hands it its own record of the standing (the Pocket
 * card its stored face, `PocketFaceState`, which carries more), so this
 * module depends on none of them.
 *
 * `tenureGames` is a member's tenure: the games attended while recognised
 * (`tenure.ts`). Optional because a face stored by an older build has none;
 * a missing tenure draws the first rank.
 */
export type CardStanding =
  | { readonly kind: "not-enrolled" | "devicehood" }
  | { readonly kind: "candidate"; readonly score: number; readonly threshold: number }
  | { readonly kind: "membership-ready" | "member" | "caution" | "suspended"; readonly tenureGames?: number };

export type CardStage = "device" | "candidate" | "member";
export type CardOverlay = "none" | "caution" | "suspended";

export interface CardLook {
  readonly stage: CardStage;
  /** Members only, Caution and Suspended included. */
  readonly rank: TenureRank | null;
  /** Candidates only: the share of the personhood threshold reached, 0 to 1. */
  readonly progress: number | null;
  /** The line under the name, or null for none. ASCII apart from the middle dot (`STATUS_DOT`). */
  readonly status: string | null;
  readonly overlay: CardOverlay;
}

/** The separator between a rank and a state on the status line. */
export const STATUS_DOT = " \u00B7 ";

/** A candidate's progress: the share of the threshold reached, clamped to 0..1. */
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
    case "member": {
      const rank = rankForGames(state.tenureGames ?? 0);
      return { stage: "member", rank, progress: null, status: `${rank.label} Member`, overlay: "none" };
    }
    case "caution": {
      const rank = rankForGames(state.tenureGames ?? 0);
      return { stage: "member", rank, progress: null, status: `${rank.label} Member${STATUS_DOT}Caution`, overlay: "caution" };
    }
    case "suspended": {
      const rank = rankForGames(state.tenureGames ?? 0);
      return { stage: "member", rank, progress: null, status: `${rank.label} Member${STATUS_DOT}Suspended`, overlay: "suspended" };
    }
  }
}
