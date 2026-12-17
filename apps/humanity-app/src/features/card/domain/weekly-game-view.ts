// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/** Pure presentation resolution for the live weekly game block, so the
 *  deadline/cancellation/unknown cases and the face each one shows are
 *  unit-testable without a DOM.
 *
 *  Two steps. `resolveWeeklyGameView` says where the game stands for this
 *  account (`mode`), which the home also reads for the quiet line beneath the
 *  block (`offersBreak`) and the caution deadline. `weeklyGameFace` turns
 *  that, the wall clock and where the player stands with the weekly games
 *  into what the block draws, laid out and worded as the Jollity chat's
 *  next-game card (apps/jollity-worker/src/card/game-slot.ts and
 *  game-card.ts): a small label, the main line under it, and at most one
 *  button. */
import type { Participation } from "@individuality/shared-records";
import { JOIN_LEAD_S } from "@individuality/sign-up/reminder";
import type { GamePhaseLabel } from "@humanity/shared/chain/game-phase.ts";
import type { CurrentGameResult, NextGame } from "./current-game.ts";
import {
  formatCardDate,
  formatCardEndedDate,
  formatJoinCountdown,
  formatSpokenTime,
} from "./game-schedule.ts";
import * as words from "./weekly-game-words.ts";

/** Where the game stands for this account. `startAt` is the game's start, in
 *  Unix seconds: the running game's, or the next one's in its place. */
export type WeeklyGameView =
  | { mode: "loading" }
  | { mode: "unavailable" }
  | { mode: "no-game" }
  | {
      /** The next scheduled game, once the running one (if any) is behind
       *  the player: "Next game" never points back in time. Its date and
       *  time, and nothing of when the chain opens its sign-up: that is the
       *  runtime's schedule, not the player's. */
      mode: "upcoming";
      startAt: number;
    }
  /** On the game while its sign-up is still open. */
  | { mode: "confirmed"; startAt: number }
  /** Not on the game, and its sign-up is open: the action signs up here (`useRegisterForGame`). */
  | { mode: "registration-open"; startAt: number }
  /** On the game once its sign-up has closed, while it is still played: the hand-off to DIM2. */
  | { mode: "play-now"; startAt: number }
  /** The player's game is over and the chain has not scored it yet, with nothing to tap. */
  | { mode: "results-pending"; startAt: number }
  /** Not on the game, and its sign-up has closed. `over` once it has been played. */
  | { mode: "closed"; startAt: number; over: boolean }
  | { mode: "unknown"; startAt: number }
  | { mode: "cancelled"; startAt: number };

/** The next scheduled game. */
function upcomingView(next: NextGame): WeeklyGameView {
  return { mode: "upcoming", startAt: next.gameDateSeconds };
}

/**
 * Resolve where the game stands from the chain result and the home's wall
 * clock. Order matters:
 *  - a called-off game wins over every claim, including a stale registered flag;
 *  - a registered account is confirmed exactly while registration is still
 *    open; once the wall clock crosses `registrationEndsSeconds` the seat
 *    becomes the live hand-off ("play-now") and stays that way while the game
 *    is still played — registration just closed, shuffle, or reporting up to
 *    the end of the last turn (`playEndsSeconds`). From then until the chain
 *    has scored the game (the rest of reporting, and processing) its results
 *    are pending, with nothing to tap: the game is over for the player,
 *    whatever the phase still says;
 *  - registration is open exactly while the phase is registration AND the
 *    wall clock still precedes `registrationEndsSeconds` (the query-time
 *    secondsRemaining is a snapshot, not a deadline);
 *  - an unknown registration preserves the known game details without making
 *    an unregistered or confirmed claim;
 *  - "Next game" points forward: once the running game's play time has
 *    passed, every state except the live hand-off shows the next scheduled
 *    game instead, pending results included: scoring runs in the background,
 *    so the player only sees what to sign up for next. Between games, the
 *    schedule's first game.
 *
 * Registration-open offers the sign-up without a seat verdict of its own: the
 * sign-up (`useRegisterForGame`, on Jollity's flow) prepares the seat in the
 * background — the bind and the name link — reads it again before it signs,
 * and says under the button what it waits on or why it stopped.
 */
export function resolveWeeklyGameView(
  game: CurrentGameResult | null,
  pending: boolean,
  unavailable: boolean,
  nowSeconds: number,
): WeeklyGameView {
  if (pending) return { mode: "loading" };
  if (unavailable || game == null || game.kind === "account-unavailable") {
    return { mode: "unavailable" };
  }
  if (game.kind === "no-game") {
    return game.nextGame ? upcomingView(game.nextGame) : { mode: "no-game" };
  }

  const { gameDateSeconds: startAt, phase, registrationEndsSeconds, registered, nextGame } = game;
  // the running game's time is behind us: what comes next is the next game
  const behind = startAt <= nowSeconds ? nextGame : null;

  if (phase.label === "cancelling") {
    if (behind) return upcomingView(behind);
    return { mode: "cancelled", startAt };
  }

  const registrationOpen =
    phase.label === "registration" && registrationEndsSeconds > nowSeconds;
  const played = playedOut(phase.label, nowSeconds, game.playEndsSeconds);

  if (registered === null && !registrationOpen) {
    if (behind) return upcomingView(behind);
    return { mode: "unknown", startAt };
  }

  if (registered === true) {
    if (registrationOpen) return { mode: "confirmed", startAt };
    if (played) {
      // scoring happens in the background: with a game ahead, point straight at it
      if (behind) return upcomingView(behind);
      return { mode: "results-pending", startAt };
    }
    return { mode: "play-now", startAt };
  } else if (registrationOpen) {
    return { mode: "registration-open", startAt };
  }

  if (behind) return upcomingView(behind);
  return { mode: "closed", startAt, over: played };
}

/** The game has been played: processing, or reporting past the last turn. */
function playedOut(label: GamePhaseLabel, nowSeconds: number, playEndsSeconds: number): boolean {
  return label === "processing" || (label === "reporting" && nowSeconds >= playEndsSeconds);
}

/** The chat card's sign-up window: the last this many seconds before the start
 *  a player who is in counts down to the join rather than reading the time
 *  (`JOIN_WINDOW_S` in apps/jollity-worker/src/card/game-slot.ts). */
export const JOIN_WINDOW_S = 300;

/** The one button of the block, and what a tap on it does. */
export type GameFaceAction =
  /** Disabled: sign-up is not open yet. */
  | { kind: "opening-soon"; label: string }
  /** Signs up for the game here (`useRegisterForGame`). */
  | { kind: "register"; label: string }
  /** Hands off to the game, DIM2. */
  | { kind: "start-playing"; label: string }
  /** Records the player taking part again (`take-part`), and signs nothing. */
  | { kind: "take-part"; label: string };

/** What the block draws. */
export interface GameFace {
  /** The small line on top; none for a sentence that stands alone. */
  label: string | null;
  /** `success` for a player who is in, `live` for the red dot of a game that is on. */
  labelTone?: "success" | "live";
  /** The date, the time, a countdown or a sentence. */
  main: string;
  /** `game` for the date of a game that is on, in the game's amber. */
  mainTone?: "game";
  action: GameFaceAction | null;
  /** The chat's line under a game the player is out of. */
  notice?: string;
}

/** What the face needs to know besides the game. */
export interface GameFaceContext {
  /** Where the player stands with the weekly games; none reads as a new player. */
  standing?: Participation["state"];
  /** A sign-up from here is on its way. */
  registering?: boolean;
}

const REGISTER: GameFaceAction = { kind: "register", label: words.ILL_BE_THERE };
const OPENING: GameFaceAction = { kind: "opening-soon", label: words.OPENING_SOON };

/** "Next game" over the date. */
const nextGame = (startAt: number, action: GameFaceAction | null): GameFace => ({
  label: words.NEXT_GAME,
  main: formatCardDate(startAt),
  action,
});

/** A player who opted out or skips: the line says so where the date was, and the one button takes them back in. */
function sittingOut(standing: Participation["state"] | undefined): GameFace | null {
  const skipping = standing === "skipping" || standing === "skipping-held";
  const optedOut = standing === "opted-out" || standing === "opted-out-held";
  if (!skipping && !optedOut) return null;
  return {
    label: words.NEXT_GAME,
    main: skipping ? words.SKIPPING : words.OPTED_OUT,
    action: { kind: "take-part", label: skipping ? words.PLAY_AFTER_ALL : words.OPT_BACK_IN },
  };
}

/**
 * A player who is in, as the chat card's registered and starting faces have
 * it, by the clock alone: the time until the last five minutes, then the
 * countdown to the join, a minute ahead of the start, then the way in.
 */
function inForGame(startAt: number, nowSeconds: number): GameFace {
  if (startAt - nowSeconds > JOIN_WINDOW_S) {
    return { label: words.SEE_YOU_SOON, labelTone: "success", main: formatSpokenTime(startAt, nowSeconds), action: null };
  }
  if (nowSeconds < startAt - JOIN_LEAD_S) {
    return { label: words.LEFT_TO_JOIN, main: formatJoinCountdown(startAt, nowSeconds), action: null };
  }
  return {
    label: words.LIVE_NOW,
    labelTone: "live",
    main: formatCardDate(startAt),
    mainTone: "game",
    action: { kind: "start-playing", label: words.START_PLAYING },
  };
}

/**
 * The face of the block, state for state as the chat card draws it
 * (apps/jollity-worker/src/card/game-card.ts):
 *  - before sign-up opens: Next game, the date, and Opening soon, disabled;
 *  - sign-up open and the player not in: Next game, the date, and I'll be
 *    there, whatever their standing, a player the chat signs up by itself
 *    included, as a way in should it not have yet;
 *  - while a sign-up from here is on its way, the face of a player who is in,
 *    as the chat card shows its own busy sign-up;
 *  - in for the game: See you soon over the time, Left to join over the
 *    countdown in the last minutes, then Live now and Start playing;
 *  - a player who skips or opted out reads only that where the date was, with
 *    Play after all or Opt back in, before and during sign-up, and while the
 *    chain still holds them for the game;
 *  - a game the player is out of says so in the chat's own lines.
 * Null draws nothing, while the game is unread.
 */
export function weeklyGameFace(view: WeeklyGameView, nowSeconds: number, context: GameFaceContext = {}): GameFace | null {
  const { standing, registering = false } = context;
  switch (view.mode) {
    case "loading":
    case "unavailable":
      return null;
    case "no-game":
      return sittingOut(standing) ?? { label: words.NEXT_GAME, main: words.NOT_SCHEDULED, action: null };
    case "upcoming":
      return sittingOut(standing) ?? nextGame(view.startAt, OPENING);
    case "registration-open":
      if (registering) return inForGame(view.startAt, nowSeconds);
      return sittingOut(standing) ?? nextGame(view.startAt, REGISTER);
    case "confirmed":
    case "play-now":
      // only the chain still holds a player who skips or opted out for this game
      if (standing === "skipping-held" || standing === "opted-out-held") return sittingOut(standing);
      return inForGame(view.startAt, nowSeconds);
    case "results-pending":
      return { label: null, main: words.VOTES_COMING, action: null };
    case "closed":
      return view.over
        ? { label: words.GAME_ENDED, main: formatCardEndedDate(view.startAt), action: null, notice: words.MISSED }
        : { label: words.NEXT_GAME, main: words.REGISTRATION_CLOSED, action: null, notice: words.REGISTRATION_CLOSED_NOTICE };
    case "cancelled":
      return { label: words.GAME_CANCELLED, main: formatCardEndedDate(view.startAt), action: null };
    case "unknown":
      return nextGame(view.startAt, null);
  }
}

/**
 * The game index a skip is read against: the game the chain runs, or the one
 * after it while the block shows that one in its place. Undefined while the
 * game is unread or the chain runs none, which keeps a skip on, as the chat
 * does.
 */
export function participationIndex(game: CurrentGameResult | null | undefined, nowSeconds: number): number | undefined {
  if (game?.kind !== "game") return undefined;
  return resolveWeeklyGameView(game, false, false, nowSeconds).mode === "upcoming" ? game.gameIndex + 1 : game.gameIndex;
}

/**
 * The game Skip the next game sits out, picked at the tap: the game the chain
 * runs while its play time is ahead, otherwise the one after it (indices are
 * sequential). Undefined while the game is unread, when there is no skip to
 * offer.
 */
export function skipGameIndex(game: CurrentGameResult | null | undefined, nowSeconds: number): number | undefined {
  if (game?.kind === "no-game") return game.gameIndex + 1;
  if (game?.kind !== "game") return undefined;
  return game.phase.label !== "cancelling" && nowSeconds < game.gameDateSeconds ? game.gameIndex : game.gameIndex + 1;
}
