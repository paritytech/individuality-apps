// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import { useMutation, useQueryClient } from "@tanstack/react-query";

import { leaveGame } from "@features/card/chain/leave-game.ts";
import { LEAVE_GAME_FAILED } from "@features/card/domain/take-a-break.ts";

export interface LeaveGameControl {
  /** Takes the player off `gameIndex`'s list (`Game.unregister`). */
  leave: (gameIndex: number) => void;
  /** True while it is on its way. */
  leaving: boolean;
  /** Set when the chain did not take the player off the game they asked to leave. */
  error: string | null;
  /** The game the last leave was for. */
  gameIndex: number | null;
  /** True once the chain took the player off `gameIndex`, or had them on no list. */
  left: boolean;
}

/**
 * Leaving a game the chain holds the player for, at the tap of a skip or an
 * opt-out (`leave-game.ts`). Once it is in a block the game and the card are
 * read again, so the block shows the player off its list (the card's seat
 * reads `Unregistered`).
 */
export function useLeaveGame(): LeaveGameControl {
  const queryClient = useQueryClient();
  const mutation = useMutation({
    mutationKey: ["card", "leave-game"],
    mutationFn: async (gameIndex: number) => {
      const outcome = await leaveGame(gameIndex);
      if (outcome.kind === "failed") throw new Error(outcome.detail);
      return outcome;
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: ["chain", "current-game"] });
      void queryClient.invalidateQueries({ queryKey: ["chain", "humanity-card"] });
    },
  });
  return {
    leave: (gameIndex) => mutation.mutate(gameIndex),
    leaving: mutation.isPending,
    error: mutation.isError ? LEAVE_GAME_FAILED : null,
    gameIndex: mutation.variables ?? null,
    left: mutation.isSuccess,
  };
}
