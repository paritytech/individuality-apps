// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/** The rules of the quiet line under the next-game block and the panel it
 *  opens ("Take a break?"), apart from the DOM so they stay unit-testable:
 *  who sees the line, how many of the next games the panel draws, and its
 *  words. What each answer writes is the participation records' business
 *  (`use-participation.ts`), not this module's. */
import type { Participation } from "@individuality/shared-records";

import type { WeeklyGameView } from "./weekly-game-view.ts";

export const OPT_OUT = "Opt out of Polkadot membership";
export const TAKE_A_BREAK = "Take a break?";
export const SKIP_NEXT_GAME = "Skip the next game";
export const SKIP_NEXT_GAME_SUB = "Back in automatically after it";
export const OPT_OUT_FOR_NOW = "Opt out for now";
export const OPT_OUT_FOR_NOW_SUB = "Until you opt back in";
export const HOLD_TO_OPT_OUT = "Hold to opt out";
export const PRESS_AGAIN = "Press again to opt out";
export const HOLD_HINT = "Press and hold, or press twice, to opt out.";
export const KEEP_PLAYING = "Keep playing";
export const SUSPENDED = "Suspended";
export const SKIP_CAPTION = "One game off. Your Membership stays as it is, and you’re back in for the game after.";
/** The opt-out's words when the runtime's absence policy is not read. */
export const OPT_OUT_CAPTION = "Miss too many games in a row and your Membership is suspended, along with its benefits. You can opt back in anytime.";
export const optOutCaption = (games: number) => `Miss all ${games} and your Membership is suspended, along with its benefits. You can opt back in anytime.`;
export const nextGamesLabel = (games: number) => `Your next ${games} games`;

/** How long Hold to opt out is held before it counts. */
export const HOLD_MS = 1_400;

/** The two answers of the panel. */
export type BreakPick = "skip" | "out";

/**
 * Whether the quiet line shows under the block: for a player who takes part,
 * and for one who skips a game, so a full opt-out stays reachable. Never for
 * one who opted out, a new player, or one whose standing is unread. Only
 * while the block names a game ahead, where the line sat inside it before:
 * not while the game plays, is being scored, or is gone.
 */
export function offersBreak(mode: WeeklyGameView["mode"], standing: Participation["state"] | undefined): boolean {
  if (standing !== "taking-part" && standing !== "skipping" && standing !== "skipping-held") return false;
  return mode === "no-game" || mode === "upcoming" || mode === "registration-open" || mode === "confirmed";
}

/**
 * The games missed in a row that suspend Membership: one more than
 * `Score.AbsenceGraceRatio` allows. Null when the policy is not read, or reads
 * as nothing a row of games can show, and the panel draws no games and says
 * it without a number.
 */
export function gamesToSuspension(policy: { allowedMisses: number } | null | undefined): number | null {
  if (policy == null || !Number.isInteger(policy.allowedMisses) || policy.allowedMisses < 0) return null;
  return policy.allowedMisses + 1;
}
