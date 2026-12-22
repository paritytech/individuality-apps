// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import { createContext, useContext, type ReactNode } from "react";
import { openGame } from "@features/card/domain/game-link.ts";
import { useParticipation } from "./use-participation.ts";
import { useRegisterForGame } from "./use-register-for-game.ts";
import { useWeeklyGameData } from "./use-weekly-game-data.ts";

type Session = ReturnType<typeof useWeeklyGameData> & {
  signUp: ReturnType<typeof useRegisterForGame>;
  participation: ReturnType<typeof useParticipation>;
};
const Context = createContext<Session | null>(null);

/** Keep registration alive when a launch opens the daily prize or username screen. */
export function WeeklyGameSession({ enabled, register, prepareForTap = true, children }: { enabled: boolean; register: boolean; prepareForTap?: boolean; children: ReactNode }) {
  const data = useWeeklyGameData(enabled);
  const { cardQuery } = data;
  const card = cardQuery.signedInCard;
  const game = enabled ? data.observedGame : null;
  const seat = register && enabled ? card?.playerIdentities.accountAddress ?? null : null;
  // A seat in Game.Players with no choice on record takes part; a card from an earlier session says nothing of it.
  // A card restored from an older cache may carry no snapshot: no seat read.
  const seatList = (card?.snapshot as NonNullable<typeof card>["snapshot"] | undefined)?.chain.seat?.list;
  const seated = enabled && seatList !== undefined ? seatList === "players" : null;
  const participation = useParticipation(enabled, game, seated);
  // A sign-up of the player's own tap here is them taking part in the weekly games.
  const tookPart = () => {
    if (participation.standing.state !== "taking-part" && participation.standing.state !== "unknown") participation.act("take-part");
  };
  const signUp = useRegisterForGame(seat, game, openGame, data.registration, card?.accountAddress ?? null, prepareForTap, tookPart);
  return <Context.Provider value={{ ...data, signUp, participation }}>{children}</Context.Provider>;
}

export function useWeeklyGameSession(): Session {
  const session = useContext(Context);
  if (!session) throw new Error("Weekly game session is missing");
  return session;
}
