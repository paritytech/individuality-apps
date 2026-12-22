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
 *  The captions say what a missed game does without a number, while the
 *  chain does not hold the player for the game. Once it does, with the
 *  game's sign-up still open, either answer takes them off its list
 *  (`Game.unregister`, `leave-game.ts`), which is final for that game: the
 *  caption then says so, with what the miss costs as a number where the
 *  standing has one (`missCost` of `@individuality/standing`). */
import type { MissCost, NextGameBlock } from "@individuality/standing";

/** Which opt-out line `nextGame` offers: about the Membership, or about the weekly games alone. */
export type OptOutKind = NonNullable<NextGameBlock["optOut"]>;

/** The line for a player whose Membership the misses put at stake. */
export const OPT_OUT = "Opt out of Polkadot membership";
/** The line for a player who never held a Membership: a new person or a candidate. (A removed Membership is offered no opt-out line: `optOut` is null for it.) */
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

/** The first sentence of the caption that takes the player off a game they are signed up for. */
export const LEAVE_GAME = "You can\u2019t join this game later, and it counts as a miss.";
/** Said under the block when the chain did not take the player off the game. */
export const LEAVE_GAME_FAILED = "We couldn\u2019t take you off this game. You\u2019re still signed up for it.";
/** Said under the block when the player sits the game out and the chain still holds them for it: a sign-up that landed after the skip. */
export const LEAVE_GAME_OWED = "You\u2019re still signed up for this game.";
const MISS_SUSPENDS = "Missing this game suspends your Membership.";
/** The tap under either line that takes the player off the game. */
export const LEAVE_GAME_RETRY = "Take me off this game";

/**
 * The caption of either answer while the chain holds the player for the game
 * whose sign-up is open: they cannot join it again, it counts as a miss, and
 * what that miss costs, where the standing counts it (null: the rules
 * unread, or nothing to count), or that it suspends where the block says so
 * (`missSuspends`) without a count.
 */
export function leaveGameCaption(cost: MissCost | null, missSuspends = false): string {
  // the block may know the miss suspends where the count has no number (an unread history)
  const then = costOf(cost) ?? (missSuspends ? MISS_SUSPENDS : null);
  return then === null ? LEAVE_GAME : `${LEAVE_GAME} ${then}`;
}

function costOf(cost: MissCost | null): string | null {
  if (cost === null) return null;
  switch (cost.stage) {
    case "member":
      if (cost.suspends) return MISS_SUSPENDS;
      // at a score of 0 the chain takes the seat out of the games, which may come before any suspension
      if ("out" in cost) return "That miss takes you out of the games.";
      if (cost.then === "out") {
        return cost.missesLeft === 0
          ? "Missing another game then takes you out of the games."
          : `You can miss ${cost.missesLeft} more before you\u2019re out of the games.`;
      }
      return cost.missesLeft === 0
        ? "Missing another game then suspends your Membership."
        : `You can miss ${cost.missesLeft} more before your Membership is suspended.`;
    case "candidate":
      return cost.gamesAfterMiss > cost.games ? `Membership then takes ${cost.gamesAfterMiss} games instead of ${cost.games}.` : null;
    case "suspended":
      return cost.gamesAfterMiss > cost.games
        ? `Getting your Membership back then takes ${cost.gamesAfterMiss} games instead of ${cost.games}.`
        : null;
  }
}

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
