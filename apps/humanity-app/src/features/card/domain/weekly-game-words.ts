// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/** Every word the weekly game block says, in one place.
 *
 *  They are the words of the Jollity chat's next-game card, whose source is
 *  apps/jollity-worker/src/card/copy.ts: the block and the card show the same
 *  game, so a player who sees both reads the same thing. The chat must stay
 *  ASCII (its header says why); here the apostrophes are typographic, and
 *  every other character is the chat's. Change a word there first, then here:
 *  `tests/features/card/domain/weekly-game-words.test.ts` fails while the two
 *  differ. */

export const NEXT_GAME = "Next game";
/** The button that signs the player up for the game. */
export const ILL_BE_THERE = "I’ll be there";
/** The disabled button before sign-up opens. */
export const OPENING_SOON = "Opening soon";
/** Over the start time, for a player who is in, until the last minutes. */
export const SEE_YOU_SOON = "See you soon - the next game is at";
/** Over the countdown to the join, in the last minutes before a game the player is in. */
export const LEFT_TO_JOIN = "Left to join";
/** Over the start of a game that is on, for a player who is in. */
export const LIVE_NOW = "Live now";
/** The way into a game that is on. */
export const START_PLAYING = "Start playing";
/** Where the date was, for a player who skips this game. */
export const SKIPPING = "You’re skipping this game.";
/** Where the date was, for a player who opted out. */
export const OPTED_OUT = "You’ve opted out.";
/** The way back in for a player who skips this game, which signs nothing. */
export const PLAY_AFTER_ALL = "Play after all";
/** The way back in for a player who opted out, which signs nothing. */
export const OPT_BACK_IN = "Opt back in";
/** Where the date was, once sign-up has shut for a player who is not in. */
export const REGISTRATION_CLOSED = "Registration closed";
/** The line under Registration closed. */
export const REGISTRATION_CLOSED_NOTICE = "You just missed this one. Stay tuned for the next game.";
export const GAME_CANCELLED = "Game cancelled";
export const GAME_ENDED = "Game ended";
/** The line under Game ended, for a player who was not in. */
export const MISSED = "You missed the game.";
/** The game is over for a player who was in, and the chain has not scored it yet. */
export const VOTES_COMING = "We are still waiting for the votes on you.";

/** Humanity's own: the chain lists no game ahead, which the chat card never draws. */
export const NOT_SCHEDULED = "Not scheduled yet";
