// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * The debug panel's scenarios: one for every situation a player can stand
 * in, by stage, seat, at risk and the choice that matters there.
 *
 * Each is what the chain would hold for it (`ChainStanding`) with the
 * player's choice (`Participation`), built from `@individuality/standing`'s
 * own types, and names the standing it is meant to show (`shows`). The card
 * is derived from them exactly as a live read's is, so a scenario cannot say
 * something the standing does not: `tests/features/debug/debug-scenarios.test.ts`
 * holds every `shows` to what `playerStanding` returns.
 */
import type { Participation } from "@individuality/shared-records";
import type { ChainSeat, ChainStanding, RingStanding, Seat, Stage, StandingRules } from "@individuality/standing";

import {
  deriveHumanityCardState,
  type HumanityCardSnapshot,
  type HumanityCardState,
} from "@humanity/shared/card/humanity-card-state.ts";
import type { PersonhoodParticipant } from "@humanity/shared/chain/individuality.ts";
import type { RingPosition } from "@humanity/shared/chain/ring-membership.ts";
import { rankForGames, tenureRank } from "@humanity/shared/card-looks/tenure.ts";

/** Included in the lite ring: the answer Devicehood rests on. */
const INCLUDED: RingPosition = { kind: "included", ringIndex: 0, ringPage: 0, ringPosition: 0 };
/** Asked, and the ring has no entry: the answer Not Enrolled rests on. */
const ABSENT: RingPosition = { kind: "absent" };

const TAKING_PART: Participation = { state: "taking-part", game: "none" };
const NO_CHOICE: Participation = { state: "new" };
const SKIPPING: Participation = { state: "skipping" };
const OPTED_OUT: Participation = { state: "opted-out" };

/** What a scenario is meant to show, in the package's own words. */
interface Shows {
  stage: Exclude<Stage, "unknown">;
  /** Absent for the stages that carry no seat (new, removed). */
  seat?: Seat["seat"];
  /** Members only. */
  atRisk?: boolean;
}

interface ScenarioSpec {
  label: string;
  shows: Shows;
  choice: Participation;
}

/**
 * Every scenario, in the order the panel lists them. The key is the id the
 * debug store persists; `candidate` and `member` are the two the promotion
 * flow steps through.
 */
const SPECS = {
  "not-enrolled": { label: "Not enrolled", shows: { stage: "new" }, choice: NO_CHOICE },
  devicehood: { label: "Devicehood", shows: { stage: "new" }, choice: NO_CHOICE },
  candidate: { label: "Candidate", shows: { stage: "candidate", seat: "playing" }, choice: TAKING_PART },
  "candidate-out": { label: "Candidate, out of the games", shows: { stage: "candidate", seat: "out" }, choice: TAKING_PART },
  "candidate-out-closed": { label: "Candidate, out, can\u2019t rejoin", shows: { stage: "candidate", seat: "out" }, choice: TAKING_PART },
  "finishing-register": { label: "Finishing, register", shows: { stage: "finishing", seat: "playing" }, choice: TAKING_PART },
  "finishing-ring": { label: "Finishing, ring", shows: { stage: "finishing", seat: "playing" }, choice: TAKING_PART },
  member: { label: "Member", shows: { stage: "member", seat: "playing", atRisk: false }, choice: TAKING_PART },
  // seated with no act on record: the seat takes part
  "member-no-choice": { label: "Member, no choice", shows: { stage: "member", seat: "playing", atRisk: false }, choice: NO_CHOICE },
  "member-skipping": { label: "Member, skipping", shows: { stage: "member", seat: "sitting-out", atRisk: false }, choice: SKIPPING },
  "member-opted-out": { label: "Member, opted out", shows: { stage: "member", seat: "sitting-out", atRisk: false }, choice: OPTED_OUT },
  "member-other": { label: "Member, by another road", shows: { stage: "member", seat: "none", atRisk: false }, choice: NO_CHOICE },
  "at-risk": { label: "At risk", shows: { stage: "member", seat: "playing", atRisk: true }, choice: TAKING_PART },
  "at-risk-skipping": { label: "At risk, skipping", shows: { stage: "member", seat: "sitting-out", atRisk: true }, choice: SKIPPING },
  "at-risk-opted-out": { label: "At risk, opted out", shows: { stage: "member", seat: "sitting-out", atRisk: true }, choice: OPTED_OUT },
  "member-out": { label: "Member, out of the games", shows: { stage: "member", seat: "out", atRisk: false }, choice: TAKING_PART },
  "member-out-at-risk": { label: "Member, out, at risk", shows: { stage: "member", seat: "out", atRisk: true }, choice: TAKING_PART },
  "member-out-closed": { label: "Member, out, can\u2019t rejoin", shows: { stage: "member", seat: "out", atRisk: false }, choice: TAKING_PART },
  "member-removable": { label: "Member, can be removed", shows: { stage: "member", seat: "removable", atRisk: false }, choice: TAKING_PART },
  suspended: { label: "Suspended, needs games", shows: { stage: "suspended", seat: "playing" }, choice: TAKING_PART },
  "suspended-restoring": { label: "Suspended, restoring", shows: { stage: "suspended", seat: "playing" }, choice: TAKING_PART },
  "suspended-out": { label: "Suspended, out of the games", shows: { stage: "suspended", seat: "out" }, choice: TAKING_PART },
  "suspended-administrative": { label: "Suspended, not by the score", shows: { stage: "suspended", seat: "playing" }, choice: TAKING_PART },
  removed: { label: "Removed", shows: { stage: "removed" }, choice: NO_CHOICE },
  "removed-reseated": { label: "Removed, seated again", shows: { stage: "removed" }, choice: TAKING_PART },
} as const satisfies Record<string, ScenarioSpec>;

export type DebugScenarioId = keyof typeof SPECS;

export interface DebugScenario {
  id: DebugScenarioId;
  label: string;
  /** The standing the scenario is meant to show. */
  shows: Shows;
}

export const DEBUG_SCENARIOS: readonly DebugScenario[] = (Object.keys(SPECS) as DebugScenarioId[]).map((id) => ({
  id,
  label: SPECS[id].label,
  shows: SPECS[id].shows,
}));

/** Whether a persisted scenario id is one this build still knows. The debug
 *  store outlives builds like every other browser state. */
export function isDebugScenarioId(value: unknown): value is DebugScenarioId {
  return typeof value === "string" && Object.hasOwn(SPECS, value);
}

/** The stage a scenario shows: what the panel's steppers go by. */
export function scenarioStage(id: DebugScenarioId): Shows["stage"] {
  return SPECS[id].shows.stage;
}

/** The player's choice in a scenario, which the home reads in place of the stored one while it is picked. */
export function scenarioChoice(id: DebugScenarioId): Participation {
  return SPECS[id].choice;
}

/** One miss allowed in four games: small enough that one byte shows a member at risk. */
const ABSENCE = { allowedMisses: 1, window: 4 };
const THRESHOLD = 10;
/** Ninety days of six-second blocks. */
const KICKOUT_DELAY_BLOCKS = 1_296_000;
const BLOCK_TIME_MS = 6_000;
const BLOCK = 20_000_000;
/** A month of blocks: out of the games since then, with two months left. */
const A_MONTH_OF_BLOCKS = 432_000;

function participant(overrides: Partial<PersonhoodParticipant>): PersonhoodParticipant {
  return {
    score: 4,
    streak: { tag: "Attended", count: 3 },
    attendanceHistory: 0b0000_0111,
    reachedPersonhood: false,
    hasEverReachedPersonhood: false,
    recognition: "NotRecognized",
    newlyRecognized: false,
    lastAttendedGame: 42,
    ...overrides,
  };
}

/**
 * Where a simulated candidate stands: points scored and the threshold they
 * count towards. The panel sets both, so the progress stripe, its heat and
 * the home copy can be looked at anywhere along the way.
 */
export interface CandidateProgress {
  score: number;
  threshold: number;
}

export const DEFAULT_CANDIDATE_PROGRESS: CandidateProgress = { score: 4, threshold: 10 };

/** High enough to see the stripe's share on a long road, not only a short one. */
export const MAX_DEBUG_THRESHOLD = 30;

/** Whole numbers, a threshold of at least one, and a score no higher than it. */
export function clampCandidateProgress(progress: CandidateProgress): CandidateProgress {
  const whole = (value: number, fallback: number) =>
    Number.isFinite(value) ? Math.round(value) : fallback;
  const threshold = Math.min(
    MAX_DEBUG_THRESHOLD,
    Math.max(1, whole(progress.threshold, DEFAULT_CANDIDATE_PROGRESS.threshold)),
  );
  const score = Math.min(threshold, Math.max(0, whole(progress.score, DEFAULT_CANDIDATE_PROGRESS.score)));
  return { score, threshold };
}

/** The streak the member scenarios start at. */
export const DEFAULT_MEMBER_WEEKS = 2;

/** A year of weeks: enough streak for any line the home writes about it. */
export const MAX_DEBUG_STREAK = 52;

/** A whole streak of at least one week (a member has attended) and at most `MAX_DEBUG_STREAK`. */
export function clampMemberWeeks(weeks: number): number {
  if (!Number.isFinite(weeks)) return DEFAULT_MEMBER_WEEKS;
  return Math.min(MAX_DEBUG_STREAK, Math.max(1, Math.round(weeks)));
}

/**
 * A member's tenure, the games attended while recognised that rank their card
 * (`card-looks/tenure.ts`), the app's own and the Pocket's alike: a different
 * number from the streak above, which only the home reads. Picked a rank at a
 * time, since every game between two ranks draws the same card. It starts at
 * the first rank with a colour of its own, so a member's card shows one.
 */
export const DEFAULT_TENURE_GAMES = tenureRank("returning").fromGames;

/** The first game of the rank `games` falls in; below the first rank is the first. */
export function clampTenureGames(games: number): number {
  if (!Number.isFinite(games)) return DEFAULT_TENURE_GAMES;
  return rankForGames(games).fromGames;
}

const PLAYERS: ChainSeat = { list: "players", registration: "NotRegistered" };
const OUT: ChainSeat = { list: "archived", archivedSince: BLOCK - A_MONTH_OF_BLOCKS };
const REMOVABLE: ChainSeat = { list: "archived", archivedSince: BLOCK - KICKOUT_DELAY_BLOCKS - 10 };

/**
 * What the chain would hold for a scenario: the score row, the game seat,
 * the Membership ring's answer and, for a seat that is out, the SDK's seat
 * path. The candidate's score and threshold are the panel's, and so are a
 * member's weeks (carried as the attendance streak, which the home counts
 * weeks from) and tenure (the games while recognised, which rank the card).
 */
function chainOf(
  id: DebugScenarioId,
  candidate: CandidateProgress,
  memberWeeks: number,
  tenureGames: number,
): Pick<ChainStanding, "row" | "seat" | "ring" | "seatPath"> {
  const row = (overrides: Partial<PersonhoodParticipant>, tenure: number | null = tenureGames) => ({
    participant: participant(overrides),
    tenureGames: tenure,
  });
  /** Recognised by the games, on a streak of the panel's weeks. A miss four games back, so the home has a hollow mark to show. */
  const member = (overrides: Partial<PersonhoodParticipant> = {}) =>
    row({
      score: THRESHOLD,
      attendanceHistory: 0b1110_0111,
      streak: { tag: "Attended", count: memberWeeks },
      reachedPersonhood: true,
      hasEverReachedPersonhood: true,
      recognition: "Recognized",
      ...overrides,
    });
  /** One miss in the four-game window, the latest game played: the allowance is used up, so the next miss suspends. */
  const atRisk = () => member({ streak: { tag: "Attended", count: 1 }, attendanceHistory: 0b1111_1101 });
  const suspended = (score: number) =>
    row({ score, streak: { tag: "Absent", count: 2 }, attendanceHistory: 0b1111_1100, hasEverReachedPersonhood: true, recognition: "Suspended" });
  const chain = (
    rowOf: ChainStanding["row"],
    seat: ChainSeat,
    ring: RingStanding | null,
    seatPath?: ChainStanding["seatPath"],
  ) => ({ row: rowOf, seat, ring, ...(seatPath === undefined ? {} : { seatPath }) });
  const NONE: ChainSeat = { list: "none" };

  switch (id) {
    case "not-enrolled":
    case "devicehood":
      return chain(null, NONE, null);
    case "candidate":
      return chain(row({ score: candidate.score }, 0), PLAYERS, null);
    // The settle that archives a seat leaves the score at 0.
    case "candidate-out":
      return chain(row({ score: 0, streak: { tag: "Absent", count: 3 }, attendanceHistory: 0b1111_1000 }, 0), OUT, null, "free");
    case "candidate-out-closed":
      return chain(row({ score: 0, streak: { tag: "Absent", count: 3 }, attendanceHistory: 0b1111_1000 }, 0), OUT, null, "ineligible");
    case "finishing-register":
      return chain(
        row({ score: THRESHOLD, streak: { tag: "Attended", count: memberWeeks }, reachedPersonhood: true, hasEverReachedPersonhood: true }),
        PLAYERS,
        "absent",
      );
    case "finishing-ring":
      return chain(member(), PLAYERS, "onboarding");
    case "member":
    case "member-no-choice":
    case "member-skipping":
    case "member-opted-out":
      return chain(member(), PLAYERS, "included");
    // Recognised with no score row at all: the faucet's road, and every further method's.
    case "member-other":
      return chain(null, NONE, "included");
    case "at-risk":
    case "at-risk-skipping":
    case "at-risk-opted-out":
      return chain(atRisk(), PLAYERS, "included");
    case "member-out":
      return chain(member({ score: 0 }), OUT, "included", "free");
    case "member-out-at-risk":
      return chain(member({ score: 0, attendanceHistory: 0b1111_1101 }), OUT, "included", "free");
    case "member-out-closed":
      return chain(member({ score: 0 }), OUT, "included", "ineligible");
    case "member-removable":
      return chain(member({ score: 0 }), REMOVABLE, "included", "free");
    case "suspended":
      return chain(suspended(4), PLAYERS, "suspended");
    case "suspended-restoring":
      return chain(suspended(THRESHOLD), PLAYERS, "suspended");
    // Parked only at score 0 (`parked` in @individuality/standing): suspended and ready and out is unreachable.
    case "suspended-out":
      return chain(suspended(0), OUT, "suspended", "free");
    // The score still recognises them; the ring holds their key suspended.
    case "suspended-administrative":
      return chain(member(), PLAYERS, "suspended");
    case "removed":
      return chain(null, NONE, "suspended");
    // Kicked out, then seated again as a candidate: the key stays suspended, and the Membership ended.
    case "removed-reseated":
      return chain(row({ score: 1, streak: { tag: "Attended", count: 1 }, attendanceHistory: 0b1111_1101 }, 0), PLAYERS, "suspended");
  }
}

/** The rules a scenario is judged by: the candidate's threshold is the panel's. */
function rulesOf(id: DebugScenarioId, candidate: CandidateProgress): StandingRules {
  return {
    personhoodThreshold: id === "candidate" ? candidate.threshold : THRESHOLD,
    absence: ABSENCE,
    kickoutDelayBlocks: KICKOUT_DELAY_BLOCKS,
    blockTimeMs: BLOCK_TIME_MS,
  };
}

/**
 * The card-derivation input of a scenario, as a live read's: the chain
 * standing, the rules, and the lite ring's answer, which splits the two
 * scenarios with no score row.
 */
export function scenarioSnapshot(
  id: DebugScenarioId,
  candidate: CandidateProgress = DEFAULT_CANDIDATE_PROGRESS,
  memberWeeks: number = DEFAULT_MEMBER_WEEKS,
  tenureGames: number = DEFAULT_TENURE_GAMES,
  nowMs: number = Date.now(),
): HumanityCardSnapshot {
  return {
    isLitePerson: id === "devicehood",
    isUpgradedIdentity: false,
    chain: { at: { hash: "0xdeb09", number: BLOCK, timestampMs: nowMs }, ...chainOf(id, candidate, memberWeeks, tenureGames) },
    rules: rulesOf(id, candidate),
    devicehoodRing: id === "devicehood" ? INCLUDED : id === "not-enrolled" ? ABSENT : null,
  };
}

/** The card state a scenario shows, derived as the home derives a live one: with the scenario's choice. */
export function scenarioState(
  id: DebugScenarioId,
  candidate: CandidateProgress = DEFAULT_CANDIDATE_PROGRESS,
  memberWeeks: number = DEFAULT_MEMBER_WEEKS,
  tenureGames: number = DEFAULT_TENURE_GAMES,
  nowMs: number = Date.now(),
): HumanityCardState {
  return deriveHumanityCardState(scenarioSnapshot(id, candidate, memberWeeks, tenureGames, nowMs), scenarioChoice(id), nowMs);
}
