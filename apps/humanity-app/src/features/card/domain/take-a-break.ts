// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/** The words of the quiet line under the next-game block and of the panel it
 *  opens ("Take a break?"), apart from the DOM so they stay unit-testable.
 *  Who sees the line, and which one, is `nextGame`'s (`optOut` of
 *  `@individuality/standing`), and so is whether sitting a game out suspends
 *  (`missSuspends`): the two pick the words here. What each answer writes is
 *  the participation records' business (`use-participation.ts`), not this
 *  module's.
 *
 *  The captions say what a missed game does without a number: how many
 *  misses a member has left depends on their own record and on a tier that
 *  moves, and the standing counts only the next one. */
import type { NextGameBlock } from "@individuality/standing";

/** Which opt-out line `nextGame` offers: about the Membership, or about the weekly games alone. */
export type OptOutKind = NonNullable<NextGameBlock["optOut"]>;

/** The line for a player whose Membership the misses put at stake. */
export const OPT_OUT = "Opt out of Polkadot membership";
/** The line for a player with no Membership to lose: a new person, a candidate, an account whose Membership has ended. */
export const OPT_OUT_GAMES = "Opt out of the weekly games";
export const TAKE_A_BREAK = "Take a break?";
export const SKIP_NEXT_GAME = "Skip the next game";
export const SKIP_NEXT_GAME_SUB = "Back in automatically after it";
export const OPT_OUT_FOR_NOW = "Opt out for now";
export const OPT_OUT_FOR_NOW_SUB = "Until you opt back in";
export const HOLD_TO_OPT_OUT = "Hold to opt out";
export const PRESS_AGAIN = "Press again to opt out";
export const HOLD_HINT = "Press and hold, or press twice, to opt out.";
export const KEEP_PLAYING = "Keep playing";
export const SKIP_CAPTION = "One game off. It counts as a missed game, and you\u2019re back in for the game after.";
/** The skip's words for a member at risk: this one missed game suspends. */
export const SKIP_SUSPENDS_CAPTION = "Skipping this game suspends your Membership.";
export const OPT_OUT_CAPTION =
  "Every game you miss counts. Miss too many and you\u2019re out of the games, and later your Membership can end. You can opt back in anytime.";
/** The opt-out's words where there is no Membership to lose. */
export const OPT_OUT_GAMES_CAPTION = "Every game you miss counts. You can opt back in anytime.";
/** The opt-out's words for a member at risk: the next missed game suspends. */
export const OPT_OUT_SUSPENDS_CAPTION =
  "You\u2019re at risk: missing the next game suspends your Membership. You can opt back in anytime.";

/** How long Hold to opt out is held before it counts. */
export const HOLD_MS = 1_400;

/** The two answers of the panel. */
export type BreakPick = "skip" | "out";

/** The line's words for the kind `nextGame` offers. */
export function optOutLine(kind: OptOutKind): string {
  return kind === "membership" ? OPT_OUT : OPT_OUT_GAMES;
}

/** The skip's caption: the warning when the missed game would suspend. */
export function skipCaption(missSuspends: boolean): string {
  return missSuspends ? SKIP_SUSPENDS_CAPTION : SKIP_CAPTION;
}

/** The opt-out's caption: the warning when the next missed game would suspend, else what an opt-out leads to for this player. */
export function optOutCaption(kind: OptOutKind, missSuspends: boolean): string {
  if (missSuspends) return OPT_OUT_SUSPENDS_CAPTION;
  return kind === "membership" ? OPT_OUT_CAPTION : OPT_OUT_GAMES_CAPTION;
}
