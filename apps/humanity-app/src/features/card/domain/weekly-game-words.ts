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
/** The same button for a player who opted out, on the face of a player who never signed up. */
export const ILL_JOIN_AGAIN = "I’ll join again";
/** Over the start time, in the right half of the leaf of a game ahead. */
export const STARTS_AT = "Starts at";
/** The large word of the left half of the leaf on the day of the game, the weekday and the day being its label. */
export const TODAY = "Today";
/** Where a player who is in, or whom the chat signs up by itself, stands, on every day before the game. */
export const GOING = "You’re going";
/** Where a player who is in stands once the game is on, beside the red dot. */
export const LIVE_NOW = "Live now";
/** The way into a game that is on. */
export const START_PLAYING = "Start playing";
/** Where a player who skips this game stands. */
export const SKIPPING = "Skipping this game";
/** The way back in for a player who skips this game, which signs nothing. */
export const PLAY_AFTER_ALL = "Play after all";
/** After the count of players: "558 going", and "558 playing" while the game is on. */
export const PLAYERS_GOING = "going";
export const PLAYERS_PLAYING = "playing";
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
