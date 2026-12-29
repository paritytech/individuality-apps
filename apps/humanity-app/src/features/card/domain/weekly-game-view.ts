// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/** The words and the leaf of the live weekly game block, so every face it
 *  shows is unit-testable without a DOM.
 *
 *  What the block shows is decided once for this home and the Jollity chat's
 *  next-game card, by `nextGame` of `@individuality/standing`: which game it
 *  is about, where the player stands with it, the one button and what a tap
 *  does, the tone, and whether the opt-out line sits beneath. This module
 *  hands it the game in its terms (`toGameRead`) with this home's clock
 *  values (`NEXT_GAME_RULES`), and turns its answer into what the block draws
 *  (`weeklyGameFace`), laid out and worded as the chat's card
 *  (apps/jollity-worker/src/card/game-slot.ts and game-card.ts): for a game
 *  ahead, Next game and its number, the calendar leaf, where the player
 *  stands and how many are in, and at most one button; for a game that is
 *  over, called off or shut, a small label over a line. */
import { gameMoment, type GameRead, type NextGameAction, type NextGameBlock, type NextGameRules } from "@individuality/standing";
import { JOIN_LEAD_S } from "@individuality/sign-up/reminder";
import type { CurrentGameResult } from "./current-game.ts";
import { calendarDaysBetween, formatCardEndedDate, formatCardLeaf, type CardLeaf } from "./game-schedule.ts";
import * as words from "./weekly-game-words.ts";

/**
 * The clock values this home's block is decided with.
 *  - `closeMarginSeconds`: no automatic sign-up starts this close to the end
 *    of a game's sign-up, so from here a player the chat has not signed up
 *    gets I'll be there, as after it gave up. The value is the chat worker's
 *    (`AUTO_SIGNUP_CLOSE_MARGIN_MS` in
 *    apps/jollity-worker/src/auto-signup-window.ts), which the tests hold
 *    this to.
 *  - `joinLeadSeconds`: the reminder's, a minute ahead of the start.
 *  - `signUpWhileChoiceUnread` is off: while the choice is unread the player
 *    may be one the chat signs up, so I'll be there never flashes up and
 *    goes again.
 *  - `joinAgainSignsUp` is off: here I'll join again always records the
 *    player taking part and signs nothing. A seated player with no choice on
 *    record already takes part (the participation's `seated`), so it is not
 *    offered to them.
 */
export const NEXT_GAME_RULES: NextGameRules = {
  closeMarginSeconds: 60,
  joinLeadSeconds: JOIN_LEAD_S,
  signUpWhileChoiceUnread: false,
  joinAgainSignsUp: false,
};

/**
 * The game read in the package's terms. Null for a read that has not
 * answered, failed, or found no account: the block then draws nothing.
 * `signingUp` is a sign-up from here on its way.
 */
export function toGameRead(game: CurrentGameResult | null | undefined, signingUp = false): GameRead | null {
  if (game == null || game.kind === "account-unavailable") return null;
  if (game.kind === "no-game") {
    return { kind: "none", lastIndex: game.gameIndex, next: game.nextGame ? { startAt: game.nextGame.gameDateSeconds } : null };
  }
  return {
    kind: "game",
    index: game.gameIndex,
    phase: game.phase.label,
    startAt: game.gameDateSeconds,
    registrationEndsAt: game.registrationEndsSeconds,
    playEndsAt: game.playEndsSeconds,
    registered: game.registered,
    next: game.nextGame ? { startAt: game.nextGame.gameDateSeconds } : null,
    signingUp,
  };
}

/** The one button of the block, and what a tap on it does. */
export type GameFaceAction =
  /** Signs up for the game here (`useRegisterForGame`). */
  | { kind: "register"; label: string }
  /** Hands off to the game, DIM2. */
  | { kind: "start-playing"; label: string }
  /** Records the player taking part again (`take-part`), and signs nothing. */
  | { kind: "take-part"; label: string };

/** Where the player stands, at the right of the foot of a game ahead. */
export type AheadStatus = "going" | "live" | "skipping";

/** The face of a game ahead, or on: the chat card's leaf. */
export interface AheadFace {
  kind: "ahead";
  /** The game's index on the chain; null where it is not known, its place kept. */
  number: number | null;
  leaf: CardLeaf;
  /** The day of the game: the leaf says Today, the weekday and the day its label. */
  today: boolean;
  /** None for a player who never signed up, or opted out. */
  status: AheadStatus | null;
  /** How many are in; null keeps the place empty. */
  players: number | null;
  /** The game is on: the count reads playing, not going. */
  playing: boolean;
  action: GameFaceAction | null;
}

/** The face of a game that is over, called off or shut, or of none at all: a small label over a line. */
export interface LineFace {
  kind: "line";
  /** None for a sentence that stands alone. */
  label: string | null;
  main: string;
  action: GameFaceAction | null;
}

/** What the block draws. */
export type GameFace = AheadFace | LineFace;

/**
 * The button's words, as the chat's card has them. A brand-new account's
 * Join the weekly game is the chat's alone: before the window it draws no
 * button here (the home points a newcomer to the chat instead of drawing the
 * block), and in the window it reads I'll be there, the tap it already was.
 */
function actionOf(action: NextGameAction | null): GameFaceAction | null {
  if (action === null) return null;
  if (action.does === "take-part" && action.reads === "join") return null;
  switch (action.does) {
    case "sign-up":
      return { kind: "register", label: action.reads === "join-again" ? words.ILL_JOIN_AGAIN : words.ILL_BE_THERE };
    case "start-playing":
      return { kind: "start-playing", label: words.START_PLAYING };
    case "take-part":
      return { kind: "take-part", label: action.reads === "join-again" ? words.ILL_JOIN_AGAIN : words.PLAY_AFTER_ALL };
  }
}

/**
 * The count of players of the game the block shows: the running game's own,
 * and none for the game after it, which the chain has not created yet.
 */
export function playersOf(game: CurrentGameResult | null | undefined, block: Pick<NextGameBlock, "game">): number | null {
  return game?.kind === "game" && block.game?.running === true ? (game.players ?? null) : null;
}

/**
 * The face of what `nextGame` decided, in the chat card's words. A game
 * called off says so in the chat's own line; one the player is not in, once
 * its sign-up has shut, gives way to the next game. Null draws nothing: the
 * game is unread, or the Membership has ended and the block has nothing for
 * the account.
 */
export function weeklyGameFace(block: NextGameBlock, nowSeconds: number, players: number | null = null): GameFace | null {
  const action = actionOf(block.action);
  switch (block.face) {
    case "hidden":
      return null;
    case "ahead": {
      // `ahead` always names a game
      const startAt = block.game?.startAt ?? nowSeconds;
      return {
        kind: "ahead",
        number: block.game?.index ?? null,
        leaf: formatCardLeaf(startAt),
        today: calendarDaysBetween(nowSeconds, startAt) === 0,
        status: block.status,
        players,
        playing: block.playing,
        action,
      };
    }
    // No game after it listed yet reads as no game at all.
    case "not-scheduled":
      return { kind: "line", label: words.NEXT_GAME, main: words.NOT_SCHEDULED, action };
    case "results-pending":
      return { kind: "line", label: null, main: words.VOTES_COMING, action: null };
    case "cancelled":
      return { kind: "line", label: words.GAME_CANCELLED, main: formatCardEndedDate(block.game?.startAt ?? nowSeconds), action: null };
  }
}

/**
 * The game index a skip is read against: the game the chain runs, or the one
 * after it while the block shows that one in its place. Between games it is
 * the game to come, so a skip of one that is over stays over. Undefined while
 * the game is unread, which keeps a skip on, as the chat does.
 */
export function participationIndex(game: CurrentGameResult | null | undefined, nowSeconds: number): number | undefined {
  if (game?.kind === "no-game") return game.gameIndex + 1;
  if (game?.kind !== "game") return undefined;
  return gameMoment(toGameRead(game), nowSeconds).game?.index ?? game.gameIndex;
}

/** Modes in which the block shows the running game though the player can no longer play it. */
const GONE_BY: ReadonlySet<string> = new Set(["closed", "cancelled", "results-pending"]);

/**
 * The game Skip the next game sits out, picked at the tap: the game the
 * block shows, by the same moment `nextGame` decides it at (`gameMoment`),
 * so a skip names the game the block names. The game the chain runs gives
 * way to the one after it (indices are sequential) once the player can no
 * longer play it: shut without them, called off or played. Undefined while
 * the game is unread, when there is no skip to offer.
 */
export function skipGameIndex(game: CurrentGameResult | null | undefined, nowSeconds: number): number | undefined {
  if (game?.kind === "no-game") return game.gameIndex + 1;
  if (game?.kind !== "game") return undefined;
  const moment = gameMoment(toGameRead(game), nowSeconds);
  const index = moment.game?.index ?? game.gameIndex;
  return moment.game?.running === true && GONE_BY.has(moment.mode) ? index + 1 : index;
}

/**
 * When the game an at-risk member's Membership rides on is played: the one
 * the block shows, unless `nextGame` says the game the chain runs shut its
 * sign-up without them and is still played (`missed-game-suspends`). That
 * game is the miss that suspends, though the block has moved on to the one
 * after it, so the line under the card names its day and not the next
 * game's. Null when no game is ahead.
 */
export function atRiskGameAt(block: Pick<NextGameBlock, "face" | "game" | "note" | "shut">): number | null {
  if (block.note === "missed-game-suspends" && block.shut !== null) return block.shut.startAt;
  return block.face === "ahead" && block.game != null ? block.game.startAt : null;
}
