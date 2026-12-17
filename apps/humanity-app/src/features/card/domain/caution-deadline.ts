// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/** The Caution window's deadline. Everything is timed from the real next
 *  game: no game the player can still act on means no deadline. */
import type { CurrentGameResult } from "./current-game.ts";
import { calendarDaysBetween, formatRemaining } from "./game-schedule.ts";
import { resolveWeeklyGameView } from "./weekly-game-view.ts";

/** What the player can still do about the next game, in the weekly block's
 *  own terms: register, keep the registration they have, or play it now. */
export type CautionAction = "registration-open" | "confirmed" | "play-now";

export interface CautionDeadline {
  gameIndex: number;
  gameDateSeconds: number;
  /** Local calendar days until the game: 0 on the day itself. */
  daysLeft: number;
  /** The game is today — the cue for the last-day sheet. */
  urgent: boolean;
  action: CautionAction;
  /** Time left to register, for a player who has not; `null` otherwise. */
  registrationCloses: string | null;
}

/** Only advertise an action while the real game still accepts it. */
export function cautionDeadline(
  game: CurrentGameResult | null,
  pending: boolean,
  unavailable: boolean,
  nowSeconds: number,
): CautionDeadline | null {
  if (game?.kind !== "game" || game.registered === null) return null;
  const view = resolveWeeklyGameView(game, pending, unavailable, nowSeconds);
  const action: CautionAction | null =
    view.mode === "registration-open" || view.mode === "confirmed" || view.mode === "play-now"
      ? view.mode
      : null;
  if (action == null) return null;
  const daysLeft = Math.max(0, calendarDaysBetween(nowSeconds, game.gameDateSeconds));
  return {
    gameIndex: game.gameIndex,
    gameDateSeconds: game.gameDateSeconds,
    daysLeft,
    urgent: daysLeft === 0,
    action,
    registrationCloses:
      action === "registration-open"
        ? formatRemaining(game.registrationEndsSeconds - nowSeconds)
        : null,
  };
}
