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
 * - **rank**: a member's tenure rank (`tenure.ts`). Every member's state keeps
 *   it: a suspended Veteran is still a Veteran Member, suspended. Null for a
 *   member whose tenure is not known: the card is the first rank's metal and
 *   reads "Member", so it never claims a rank nothing backs.
 * - **progress**: a candidate's share of the personhood threshold, 0 to 1.
 * - **status**: the line under the name, or none.
 * - **overlay**: what a member's state adds on top of an unchanged card. The
 *   `tab` sticks on the right edge (at risk, and a seat that can be removed);
 *   the `cut` punches a hole and cuts a corner off, like a cancelled ID card
 *   (suspended, and a Membership that ended). Neither changes the card under
 *   it.
 *
 * The standing itself (stage, seat, at risk) is `@individuality/standing`'s;
 * this table only says what each one looks like. How each aspect is drawn
 * lives elsewhere (`designs.ts` and the renderers), so changing one never
 * needs a change here, and this table is what to read to know what a card
 * will show.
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
 * takes, and what the Pocket card stores as its face (`PocketFaceState`).
 * Each surface turns the standing it holds into this once
 * (`toPocketFaceState`), so this module depends on none of them.
 *
 * `member` is everyone who holds Membership, the wait on the ring included.
 * Its `mark` is the one thing the card says about the seat or the risk, the
 * seat first: a member who is out of the games records no miss, so that is
 * what the card says of them.
 */
export type CardStanding =
  /** No score row yet: the person's card, set up or not. */
  | { readonly stage: "new" }
  /** Any seat: a candidate who is out of the games starts again from the same card. */
  | { readonly stage: "candidate"; readonly score: number; readonly threshold: number }
  | { readonly stage: "member"; readonly tenureGames: TenureGames; readonly mark: MemberMark | null }
  /** `restoring`: the restore is ready or on its way, so the suspension is about to end. */
  | { readonly stage: "suspended"; readonly tenureGames: TenureGames; readonly restoring: boolean }
  | { readonly stage: "removed"; readonly tenureGames: TenureGames };

/** What a member's card says beside the rank: the next miss suspends, out of the games, or out long enough to be removed. */
export type MemberMark = "at-risk" | "out" | "removable";

export type CardStage = "device" | "candidate" | "member";
/** `tab`: the sticker on the right edge. `cut`: the punched hole and the cut corner. */
export type CardOverlay = "none" | "tab" | "cut";

export interface CardLook {
  readonly stage: CardStage;
  /**
   * Members only, whatever their state; null on a member's card too
   * when the tenure is not known (drawn as the first rank's metal, `designOf`).
   */
  readonly rank: TenureRank | null;
  /** Candidates only: the share of the personhood threshold reached, 0 to 1. */
  readonly progress: number | null;
  /** The line under the name, or null for none. ASCII apart from the middle dot (`STATUS_DOT`) and Restoring's ellipsis. */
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

/** The status words, the same on every surface that draws a card. */
export const STATUS_WORDS = {
  candidate: "Candidate",
  atRisk: "At risk",
  out: "Not playing",
  removable: "Can be removed",
  restoring: "Restoring\u2026",
  suspended: "Suspended",
  removed: "Membership ended",
} as const;

const MARKS: Record<MemberMark, { overlay: CardOverlay; status: string }> = {
  "at-risk": { overlay: "tab", status: STATUS_WORDS.atRisk },
  out: { overlay: "none", status: STATUS_WORDS.out },
  removable: { overlay: "tab", status: STATUS_WORDS.removable },
};

/** What the card of a person standing at `state` shows. */
export function lookOf(state: CardStanding): CardLook {
  switch (state.stage) {
    case "new":
      return { stage: "device", rank: null, progress: null, status: null, overlay: "none" };
    case "candidate":
      return {
        stage: "candidate",
        rank: null,
        progress: progressOf(state.score, state.threshold),
        status: STATUS_WORDS.candidate,
        overlay: "none",
      };
    case "member": {
      const mark = state.mark === null ? null : MARKS[state.mark];
      return memberLook(state.tenureGames, mark?.overlay ?? "none", mark?.status);
    }
    case "suspended":
      return memberLook(state.tenureGames, "cut", state.restoring ? STATUS_WORDS.restoring : STATUS_WORDS.suspended);
    case "removed": {
      // The Membership is over, so the line no longer says Member: the metal and the rank it earned stay.
      const look = memberLook(state.tenureGames, "cut");
      return { ...look, status: STATUS_WORDS.removed };
    }
  }
}
