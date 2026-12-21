// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/** Demo parser for DEV-only card fixture states.
 *  Production always uses live chain data.
 *
 *  The card fixtures are the debug panel's scenarios (`debug-scenarios.ts`),
 *  which are built from `@individuality/standing`'s own types and derived as
 *  a live card is, so a demo cannot show a state the standing does not have. */
import type { HumanityCardState } from "@humanity/shared/card/humanity-card-state.ts";
import type { CurrentGameResult } from "@features/card/domain/current-game.ts";
import type { Participation } from "@individuality/shared-records";
import { scenarioChoice, scenarioState, type DebugScenarioId } from "@features/debug/debug-scenarios.ts";

/** The closed set of DEV demo states for the card journey.
 *  home/locked are removed — all states are now live chain-driven. */
export type PrizeDemoState =
  | "not-enrolled"
  | "devicehood"
  | "candidate"
  | "finishing"
  | "member"
  | "member-new"
  | "at-risk"
  | "at-risk-skipping"
  | "out"
  | "removable"
  | "promotion"
  | "suspended"
  | "restoring"
  | "removed"
  | "win"
  | "miss"
  | "live";

const DEMO_STATES: Record<PrizeDemoState, true> = {
  "not-enrolled": true,
  devicehood: true,
  candidate: true,
  finishing: true,
  member: true,
  "member-new": true,
  "at-risk": true,
  "at-risk-skipping": true,
  out: true,
  removable: true,
  promotion: true,
  suspended: true,
  restoring: true,
  removed: true,
  win: true,
  miss: true,
  live: true,
};

/** Visual fixtures exist only in development; production always reads the chain. */
export function parsePrizeDemoState(
  value: string | undefined,
  isDevelopment: boolean,
): PrizeDemoState {
  if (!isDevelopment || value == null || !Object.hasOwn(DEMO_STATES, value)) {
    return "live";
  }
  return value as PrizeDemoState;
}

// ---- DEV-only card fixtures (never leak into live mode) -----------------------

/** DEV-only fixture account. */
const DEV_ACCOUNT = "15oF4uVJwmo4TdGW7VfQxNLavjCXviqxT9S1MgbjMNHr6Sp5";

export interface CardFixture {
  accountAddress: string;
  state: HumanityCardState;
  /** The name the fixture card wears in the demo screens. */
  displayName: string;
}

/** The scenario a demo shows, with the panel's inputs for it: a candidate's score and threshold, a member's weeks and tenure. */
interface DemoScenario {
  id: DebugScenarioId;
  candidate?: { score: number; threshold: number };
  weeks?: number;
  tenure?: number;
  /** A name that still carries its number. */
  numbered?: boolean;
}

const DEMO_SCENARIOS: Record<PrizeDemoState, DemoScenario> = {
  "not-enrolled": { id: "not-enrolled", numbered: true },
  devicehood: { id: "devicehood", numbered: true },
  candidate: { id: "candidate", candidate: { score: 4, threshold: 6 }, numbered: true },
  // Earned, and waiting on the ring.
  finishing: { id: "finishing-ring", weeks: 2, tenure: 2 },
  /** A member three weeks into a streak, one miss further back. */
  member: { id: "member", weeks: 3, tenure: 3 },
  // The moment of promotion: the candidate card about to turn silver.
  promotion: { id: "candidate", candidate: { score: 5, threshold: 6 }, numbered: true },
  // Just promoted: the card is silver, the name still carries its number,
  // and the name is the next step. No ticket yet: the daily dollar comes
  // with the name. No game attended as a member yet.
  "member-new": { id: "member", weeks: 6, tenure: 0, numbered: true },
  "at-risk": { id: "at-risk", tenure: 0 },
  // At risk and skipping the game: the case that raises the sheet.
  "at-risk-skipping": { id: "at-risk-skipping", tenure: 0 },
  out: { id: "member-out", tenure: 3 },
  removable: { id: "member-removable", tenure: 3 },
  suspended: { id: "suspended", tenure: 0 },
  restoring: { id: "suspended-restoring", tenure: 3 },
  removed: { id: "removed" },
  // These demo states don't produce a card fixture of their own.
  win: { id: "member", weeks: 3, tenure: 3 },
  miss: { id: "member", weeks: 3, tenure: 3 },
  live: { id: "member", weeks: 3, tenure: 3 },
};

/** DEV fixture helper — returns a representative HumanityCardState + account.
 *  All values are fake and must never appear in production. */
export function devCardFixture(demo: PrizeDemoState): CardFixture {
  const { id, candidate, weeks, tenure, numbered = false } = DEMO_SCENARIOS[demo];
  return {
    accountAddress: DEV_ACCOUNT,
    displayName: numbered ? "marlow.42" : "marlow",
    state: scenarioState(id, candidate, weeks, tenure),
  };
}

/** DEV-only: the player's choice for the demos that are about one (the
 *  skip of a member at risk); the others draw the block as for a new
 *  player, with none. */
export function devChoiceFixture(demo: PrizeDemoState): Participation | undefined {
  return demo === "at-risk-skipping" ? scenarioChoice(DEMO_SCENARIOS[demo].id) : undefined;
}

/** DEV-only simulated current-game fixture (never used in live mode).
 *  A registration-phase game with timestamps relative to now, so the demo
 *  always reads as an open registration. Every value is fake and must never
 *  appear in production. */
export function devGameFixture(demo: PrizeDemoState): CurrentGameResult {
  const now = Math.floor(Date.now() / 1000);
  if (demo === "at-risk-skipping") return todayGame(now);
  // Registration closes three hours out; the game is a week away.
  const registrationEndsSeconds = now + 3 * 3_600;
  const gameDateSeconds = now + 7 * 86_400;
  return {
    kind: "game",
    nextGame: null,
    // The next game after the fixture card's last attended game (42).
    gameIndex: 43,
    gameDateSeconds,
    registrationEndsSeconds,
    playEndsSeconds: gameDateSeconds + 300,
    airdropsScheduled: 1,
    phase: {
      label: "registration",
      nextDeadlineSeconds: registrationEndsSeconds,
      secondsRemaining: registrationEndsSeconds - now,
    },
    registered: demo !== "not-enrolled" && demo !== "devicehood",
    liteSignUp: null,
  };
}

/** DEV-only: a game later today whose sign-up is open and which the player
 *  is not signed up for: the game a member at risk who skips is asked about.
 *  It sits two hours out, pulled in to stay on today's date late in the
 *  evening. */
function todayGame(now: number): CurrentGameResult {
  const endOfDay = Math.floor(new Date(now * 1000).setHours(23, 59, 0, 0) / 1000);
  const gameDateSeconds = Math.max(now + 120, Math.min(now + 2 * 3_600, endOfDay));
  const registrationEndsSeconds = now + Math.floor((gameDateSeconds - now) / 2);
  return {
    kind: "game",
    nextGame: null,
    gameIndex: 43,
    gameDateSeconds,
    registrationEndsSeconds,
    playEndsSeconds: gameDateSeconds + 300,
    airdropsScheduled: 1,
    phase: {
      label: "registration",
      nextDeadlineSeconds: registrationEndsSeconds,
      secondsRemaining: registrationEndsSeconds - now,
    },
    registered: false,
    liteSignUp: null,
  };
}

/** DEV-only name upgrade on offer: the member fixture still carries its
 *  number, so the home shows the row; nobody else is offered one. */
export function devUsernameClaimFixture(
  demo: PrizeDemoState,
): { currentUsername: string; onOpen: () => void } | undefined {
  return demo === "member-new"
    ? { currentUsername: "marlow.42", onOpen: () => undefined }
    : undefined;
}

/** DEV-only: whether the fixture holds an open ticket. A member whose name
 *  still carries its number has none yet; a consumed demo has none left. */
export function devTicketOpen(demo: PrizeDemoState): boolean {
  return demo !== "win" && demo !== "miss" && demo !== "member-new" && demo !== "promotion";
}
