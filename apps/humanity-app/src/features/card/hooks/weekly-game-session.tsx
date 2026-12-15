// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import { createContext, useContext, type ReactNode } from "react";
import { openGame } from "@features/card/domain/game-link.ts";
import { useRegisterForGame } from "./use-register-for-game.ts";
import { useWeeklyGameData } from "./use-weekly-game-data.ts";

type Session = ReturnType<typeof useWeeklyGameData> & { signUp: ReturnType<typeof useRegisterForGame> };
const Context = createContext<Session | null>(null);

/** Keep registration alive when a launch opens the daily prize or username screen. */
export function WeeklyGameSession({ enabled, register, prepareForTap = true, children }: { enabled: boolean; register: boolean; prepareForTap?: boolean; children: ReactNode }) {
  const data = useWeeklyGameData(enabled);
  const { cardQuery } = data;
  const card = cardQuery.signedInCard;
  const game = enabled ? data.observedGame : null;
  const seat = register && enabled ? card?.playerIdentities.accountAddress ?? null : null;
  const previousGame = data.canStart && card?.state.kind !== "not-enrolled" &&
    card?.playerIdentities.accountAddress === seat ? card?.participant?.lastAttendedGame : null;
  const signUp = useRegisterForGame(seat, game, openGame, previousGame, data.registration, card?.accountAddress ?? null, prepareForTap);
  return <Context.Provider value={{ ...data, signUp }}>{children}</Context.Provider>;
}

export function useWeeklyGameSession(): Session {
  const session = useContext(Context);
  if (!session) throw new Error("Weekly game session is missing");
  return session;
}
