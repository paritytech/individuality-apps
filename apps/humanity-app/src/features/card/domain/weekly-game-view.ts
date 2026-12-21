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
 *  game-card.ts): for a game ahead, Next game and its number, the calendar
 *  leaf, where the player stands and how many are in, and at most one
 *  button; for a game that is over, called off or shut, a small label over
 *  a line. */
import type { Participation } from "@individuality/shared-records";
import { JOIN_LEAD_S } from "@individuality/sign-up/reminder";
import type { GamePhaseLabel } from "@humanity/shared/chain/game-phase.ts";
import type { CurrentGameResult, NextGame } from "./current-game.ts";
import { calendarDaysBetween, formatCardEndedDate, formatCardLeaf, type CardLeaf } from "./game-schedule.ts";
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
  /** Not on the game, its sign-up has closed, and no game after it is
   *  listed to point at instead. `over` once it has been played. */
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
 *    schedule's first game;
 *  - a game the player is not in, once its sign-up has shut, is not theirs
 *    to show: the block points at the game after it straight away, not at a
 *    Registration closed it has nothing to offer on. The chat signs a player
 *    who takes part up for every game, so there is no game they could have
 *    caught by hand.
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

  // not on it, and its sign-up has shut: the next game is the one to show
  if (nextGame) return upcomingView(nextGame);
  return { mode: "closed", startAt, over: played };
}

/** The game has been played: processing, or reporting past the last turn. */
function playedOut(label: GamePhaseLabel, nowSeconds: number, playEndsSeconds: number): boolean {
  return label === "processing" || (label === "reporting" && nowSeconds >= playEndsSeconds);
}

/**
 * No automatic sign-up starts this close to the end of a game's sign-up, so
 * from here a player the chat has not signed up gets I'll be there, as after
 * it gave up (`AUTO_SIGNUP_CLOSE_MARGIN_MS` in
 * apps/jollity-worker/src/auto-signup.ts, which the tests hold this to).
 */
export const AUTO_SIGN_UP_CLOSE_MARGIN_S = 60;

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
  /** The chat's line under a game the player is out of. */
  notice?: string;
}

/** What the block draws. */
export type GameFace = AheadFace | LineFace;

/** What the face needs to know besides the game. */
export interface GameFaceContext {
  /** Where the player stands with the weekly games; none reads as a new player. */
  participation?: Participation;
  /** A sign-up from here is on its way. */
  registering?: boolean;
  /** The number and the count of the game the view shows (`gameAhead`). */
  number?: number | null;
  players?: number | null;
  /** When the sign-up of the game shuts, in Unix seconds. */
  closesAt?: number;
}

/**
 * The number and the count of players of the game `view` shows: the running
 * game's own, or, for the game after it, its index (indices count up by one)
 * and no count, as the chain has not created it yet.
 */
export function gameAhead(
  game: CurrentGameResult | null | undefined,
  view: WeeklyGameView,
): { number: number | null; players: number | null; closesAt?: number } {
  if (game == null || game.kind === "account-unavailable") return { number: null, players: null };
  if (game.kind === "no-game" || view.mode === "upcoming") return { number: game.gameIndex + 1, players: null };
  return { number: game.gameIndex, players: game.players ?? null, closesAt: game.registrationEndsSeconds };
}

const REGISTER: GameFaceAction = { kind: "register", label: words.ILL_BE_THERE };

/** The face of a game ahead, from its start and what the context says of it. */
function ahead(
  startAt: number,
  nowSeconds: number,
  context: GameFaceContext,
  status: AheadStatus | null,
  action: GameFaceAction | null,
): AheadFace {
  return {
    kind: "ahead",
    number: context.number ?? null,
    leaf: formatCardLeaf(startAt),
    today: calendarDaysBetween(nowSeconds, startAt) === 0,
    status,
    players: context.players ?? null,
    playing: nowSeconds >= startAt - JOIN_LEAD_S,
    action,
  };
}

/**
 * A player who skips or opted out: one who skips reads so, with Play after
 * all; one who opted out sees the face of a player who never signed up,
 * whose button reads I'll join again. Both buttons take part again, and sign
 * nothing. Null for any other standing.
 */
function sittingOut(standing: Participation["state"] | undefined): { status: AheadStatus | null; action: GameFaceAction } | null {
  if (standing === "skipping" || standing === "skipping-held") {
    return { status: "skipping", action: { kind: "take-part", label: words.PLAY_AFTER_ALL } };
  }
  if (standing === "opted-out" || standing === "opted-out-held") {
    return { status: null, action: { kind: "take-part", label: words.ILL_JOIN_AGAIN } };
  }
  return null;
}

/** A game ahead before its sign-up opens: no way in yet, only where the player stands. */
function beforeSignUp(startAt: number, nowSeconds: number, context: GameFaceContext): AheadFace {
  const out = sittingOut(context.participation?.state);
  if (out) return ahead(startAt, nowSeconds, context, out.status, out.action);
  return ahead(startAt, nowSeconds, context, context.participation?.state === "taking-part" ? "going" : null, null);
}

/**
 * The face of the block, state for state as the chat card draws it
 * (apps/jollity-worker/src/card/game-card.ts). For a game ahead:
 *  - a player who takes part reads You're going from the start, before the
 *    chat's sign-up for them has landed, and so does one whose sign-up from
 *    here is on its way;
 *  - I'll be there is for a player who never signed up, and for one whose
 *    sign-up the chat gave up on, or will not start in the last minute;
 *    while the standing is unread there is no button at all, as it may be
 *    a player the chat signs up;
 *  - a player who opted out sees the face of one who never signed up, with
 *    I'll join again; one who skips reads so, with Play after all;
 *  - no countdown: the last minutes read as the day did, then Live now and
 *    Start playing from the join, a minute ahead of the start;
 *  - before sign-up opens there is no way in.
 * A game called off says so in the chat's own line; one the player is not
 * in, once its sign-up has shut, gives way to the next game.
 * Null draws nothing, while the game is unread.
 */
export function weeklyGameFace(view: WeeklyGameView, nowSeconds: number, context: GameFaceContext = {}): GameFace | null {
  const { participation, registering = false } = context;
  const standing = participation?.state;
  switch (view.mode) {
    case "loading":
    case "unavailable":
      return null;
    case "no-game":
      return { kind: "line", label: words.NEXT_GAME, main: words.NOT_SCHEDULED, action: sittingOut(standing)?.action ?? null };
    case "upcoming":
    case "unknown":
      return beforeSignUp(view.startAt, nowSeconds, context);
    case "registration-open": {
      // Unread, the player may be one the chat signs up: no button until it
      // is known, so I'll be there never flashes up and goes again.
      if (standing === "unknown") return ahead(view.startAt, nowSeconds, context, null, null);
      const out = sittingOut(standing);
      if (out) return ahead(view.startAt, nowSeconds, context, out.status, out.action);
      const gaveUp = participation?.state === "taking-part" && participation.game === "gave-up";
      const chatTries = context.closesAt === undefined || nowSeconds < context.closesAt - AUTO_SIGN_UP_CLOSE_MARGIN_S;
      const automatic = standing === "taking-part" && !gaveUp && chatTries;
      if (registering || automatic) return ahead(view.startAt, nowSeconds, context, "going", null);
      return ahead(view.startAt, nowSeconds, context, null, REGISTER);
    }
    case "confirmed":
    case "play-now": {
      // only the chain still holds a player who skips or opted out for this game
      const out = sittingOut(standing);
      if (out) return ahead(view.startAt, nowSeconds, context, out.status, out.action);
      if (nowSeconds < view.startAt - JOIN_LEAD_S) return ahead(view.startAt, nowSeconds, context, "going", null);
      return ahead(view.startAt, nowSeconds, context, "live", { kind: "start-playing", label: words.START_PLAYING });
    }
    case "results-pending":
      return { kind: "line", label: null, main: words.VOTES_COMING, action: null };
    // No game after it listed yet: the same line as no game at all.
    case "closed":
      return { kind: "line", label: words.NEXT_GAME, main: words.NOT_SCHEDULED, action: sittingOut(standing)?.action ?? null };
    case "cancelled":
      return { kind: "line", label: words.GAME_CANCELLED, main: formatCardEndedDate(view.startAt), action: null };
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
