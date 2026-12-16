// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * The tenure ladder: the ranks a member's card moves through, and the weeks
 * each one starts at.
 *
 * A member's tenure is the number of weekly games they attended while
 * recognised as a person: `Score.Participants[..].attended_games_while_recognized`,
 * a total the runtime keeps. It never goes down, so a missed week holds a card
 * where it is rather than sending it back (the streak, `activeWeeks`, is a
 * different number and is not what ranks a card).
 *
 * This table is the only place the ladder is written down. A rank's look is
 * kept apart, in `designs.ts`, keyed by the same ids, so a rank can be
 * restyled without touching the ladder and the ladder can grow without
 * touching any other rank. To add a rank, add a row here and its design there;
 * the compiler names whatever else is missing.
 *
 * The ranks and their weeks are bigboss's notes, see
 * `apps/humanity-app/docs/card-tenure-ranks.md`. The ranks after Veteran are
 * not designed yet, so a member past a year stays a Veteran for now.
 */

/** The families a rank's metal comes in: the card darkens as tenure grows. */
export type TenureFamily = "silver" | "dark-silver" | "black";

export interface TenureRank {
  /** Stable id, used as the key of the rank's design. */
  readonly id: TenureRankId;
  /** The word on the card, before "Member": "Returning" reads "Returning Member". */
  readonly label: string;
  /** The tenure, in weeks, the rank starts at. */
  readonly fromWeeks: number;
  readonly family: TenureFamily;
}

export type TenureRankId =
  | "fresh"
  | "returning"
  | "regular"
  | "familiar"
  | "reliable"
  | "strong"
  | "enduring"
  | "veteran";

/** The ladder, lowest rank first. `fromWeeks` rises strictly down the list. */
export const TENURE_RANKS: readonly TenureRank[] = [
  { id: "fresh", label: "Fresh", fromWeeks: 1, family: "silver" },
  { id: "returning", label: "Returning", fromWeeks: 2, family: "silver" },
  { id: "regular", label: "Regular", fromWeeks: 4, family: "silver" },
  { id: "familiar", label: "Familiar", fromWeeks: 8, family: "silver" },
  { id: "reliable", label: "Reliable", fromWeeks: 13, family: "dark-silver" },
  { id: "strong", label: "Strong", fromWeeks: 26, family: "dark-silver" },
  { id: "enduring", label: "Enduring", fromWeeks: 39, family: "dark-silver" },
  { id: "veteran", label: "Veteran", fromWeeks: 52, family: "black" },
];

/**
 * The rank a tenure of `weeks` earns: the highest rank whose `fromWeeks` it
 * has reached. A member below the first rank's weeks (a brand new member, or
 * one whose tenure is not known) is the first rank: every member has one.
 */
export function rankForWeeks(weeks: number): TenureRank {
  const ladder = TENURE_RANKS;
  let rank = ladder[0]!;
  if (!Number.isFinite(weeks)) return rank;
  for (const candidate of ladder) if (weeks >= candidate.fromWeeks) rank = candidate;
  return rank;
}

export function tenureRank(id: TenureRankId): TenureRank {
  const rank = TENURE_RANKS.find((r) => r.id === id);
  if (rank === undefined) throw new Error(`no tenure rank ${id}`);
  return rank;
}
