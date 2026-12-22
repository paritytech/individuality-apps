// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import { registrationInFlight } from "@individuality/shared-records";

import { offersRegister } from "@features/card/domain/current-game.ts";
import { freshness, useForegroundSession } from "@shared/session/foreground-session.ts";
import { useHumanityCard } from "@features/card/hooks/use-humanity-card.ts";
import { useGameRegistration } from "@features/card/hooks/use-game-registration.ts";
import { useCurrentGame } from "@features/card/hooks/use-current-game.ts";
import { useDebugCardOverride } from "@features/debug/use-debug-card-override.ts";

/** The card, game and cross-product registration for this foreground visit. */
export function useWeeklyGameData(isLive: boolean) {
  const session = useForegroundSession();
  const rawCard = useHumanityCard(isLive);
  const cardQuery = useDebugCardOverride(rawCard);
  const registrationQuery = useGameRegistration(isLive);
  const registration = registrationQuery.data;
  // A recorded sign-up, Jollity's or this home's, is on its way, or landed where the finalized read has
  // yet to see it: the game is read quickly until the chain says the same.
  const signUpRecorded = registration != null && registration.phase !== "failed";
  const gameQuery = useCurrentGame(cardQuery.data, isLive, signUpRecorded);
  // Never offer Register on an answer this foreground session has not read:
  // the person may have registered in Jollity since, whose sign-up shows on
  // chain only once it is in a block. Both reads pause while the page is
  // hidden, so the block waits for both.
  const holdGame =
    offersRegister(gameQuery.data) &&
    (freshness(gameQuery, session) !== "fresh" ||
      freshness(registrationQuery, session) !== "fresh");
  const game = gameQuery.data;
  return {
    cardQuery, rawCard, registration,
    // A sign-up of any surface on its way, which holds a restore; null until this foreground session has read the records.
    signUpOnItsWay: freshness(registrationQuery, session) === "fresh" ? registrationInFlight(registration) : null,
    observedGame: game,
    canStart: !holdGame && !gameQuery.error && (cardQuery.signedInAt ?? 0) >= session.startedAt,
    gameQuery: {
      data: holdGame ? undefined : gameQuery.data,
      error: gameQuery.error,
      isPending: gameQuery.isPending || holdGame,
      // Whether `data` was read since this mount, in this foreground session: a
      // game hydrated from storage can be days old, and nothing may be sent on it.
      fresh: gameQuery.isFetchedAfterMount && freshness(gameQuery, session) === "fresh",
    },
  };
}
