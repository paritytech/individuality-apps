// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * The tenure ladder: the ranks a member's card moves through, and how long a
 * member has to have been a person to reach each one.
 *
 * Tenure is counted in games, not in time: it is the number of games a member
 * attended while recognised as a person, `Score.Participants[..]
 * .attended_games_while_recognized`, a total the runtime keeps. It never goes
 * down, so a missed game holds a card where it is rather than sending it back
 * (the streak, `activeWeeks`, is a different number and does not rank a card).
 *
 * The ranks are designed in time ("a year a person"), and this file is where
 * time becomes games. A production network plays one game a week
 * (`GAMES_PER_WEEK`), so a week of tenure is one game attended and Veteran,
 * a year, is 52 games. The test networks (Previewnet, Paseo) play games much
 * more often to iterate fast, so their members climb the same ladder in days.
 * That is intended: the ladder counts games, and only the games-per-week rate
 * decides how long a step takes in the calendar.
 *
 * This table is the only place the ladder is written down. A rank's look is
 * kept apart, in `designs.ts`, keyed by the same ids, so a rank can be
 * restyled without touching the ladder and the ladder can grow without
 * touching any other rank. To add a rank, follow "Add a rank" in `README.md`:
 * a row here and its style there, and the compiler names whatever else is
 * missing.
 *
 * The ranks and their times are bigboss's notes, see
 * `apps/humanity-app/docs/card-tenure-ranks.md`. The ranks after Veteran are
 * not designed yet, so a member past a year stays a Veteran for now.
 */

/** Games a production network plays a week: one, so a week of tenure is one game. */
export const GAMES_PER_WEEK = 1;

/** Weeks in a year, for the ranks the notes give in years. */
export const WEEKS_PER_YEAR = 52;

/** How many games `count` weeks of tenure is on a production network. */
export function weeks(count: number): number {
  return Math.round(count * GAMES_PER_WEEK);
}

/** How many games `count` years of tenure is on a production network. */
export function years(count: number): number {
  return weeks(count * WEEKS_PER_YEAR);
}

/**
 * The families a rank's metal comes in, so the card darkens as tenure grows.
 * Each has its base in `designs.ts` (`FAMILY_DESIGNS`), which a rank's design
 * is built on.
 */
export type TenureFamily = "silver" | "dark-silver" | "black";

/** One rung of the ladder, as `TENURE_RANKS` writes it. */
interface TenureRankRow {
  /** Stable id, used as the key of the rank's design. */
  readonly id: string;
  /** The word on the card, before "Member": "Returning" reads "Returning Member". */
  readonly label: string;
  /**
   * The tenure the rank starts at, in games attended while recognised. Written
   * with `weeks()` or `years()`, so the table reads as the notes do.
   */
  readonly fromGames: number;
  /** The metal the rank's card is made of (`designs.ts`). */
  readonly family: TenureFamily;
}

/**
 * The ladder, lowest rank first. `fromGames` rises strictly down the list.
 * Its ids are `TenureRankId`, so a row added here is a rank the type checker
 * asks a style for (`RANK_STYLES` in `designs.ts`).
 */
const LADDER = [
  { id: "fresh", label: "Fresh", fromGames: weeks(1), family: "silver" },
  { id: "returning", label: "Returning", fromGames: weeks(2), family: "silver" },
  { id: "regular", label: "Regular", fromGames: weeks(4), family: "silver" },
  { id: "familiar", label: "Familiar", fromGames: weeks(8), family: "silver" },
  { id: "reliable", label: "Reliable", fromGames: years(1 / 4), family: "dark-silver" },
  { id: "strong", label: "Strong", fromGames: years(1 / 2), family: "dark-silver" },
  { id: "enduring", label: "Enduring", fromGames: years(3 / 4), family: "dark-silver" },
  { id: "veteran", label: "Veteran", fromGames: years(1), family: "black" },
] as const satisfies readonly TenureRankRow[];

/** A rank's id: one of the ladder's own, and nothing else. */
export type TenureRankId = (typeof LADDER)[number]["id"];

/** A rank of the ladder. */
export interface TenureRank extends TenureRankRow {
  readonly id: TenureRankId;
}

/** The ladder, lowest rank first (`LADDER`). */
export const TENURE_RANKS: readonly TenureRank[] = LADDER;

/** The first rank: every member's, from their first game. */
export const FIRST_RANK: TenureRank = LADDER[0];

/**
 * The rank a tenure of `games` earns: the highest rank whose `fromGames` it
 * has reached. A member below the first rank's games (a brand new member) is
 * the first rank, and so is a count that is not one (`NaN`, negative). A
 * tenure that is not known at all is not ranked: `lookOf` draws it as plain
 * "Member".
 */
export function rankForGames(games: number): TenureRank {
  let rank = FIRST_RANK;
  if (!Number.isFinite(games)) return rank;
  for (const candidate of TENURE_RANKS) if (games >= candidate.fromGames) rank = candidate;
  return rank;
}

export function tenureRank(id: TenureRankId): TenureRank {
  const rank = TENURE_RANKS.find((r) => r.id === id);
  if (rank === undefined) throw new Error(`no tenure rank ${id}`);
  return rank;
}
