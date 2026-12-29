// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { participation, type Participation, type ParticipationAct, type ParticipationGame } from "@individuality/shared-records";

import type { CurrentGameResult } from "@features/card/domain/current-game.ts";
import { participationIndex } from "@features/card/domain/weekly-game-view.ts";
import { readParticipationRecords, writeParticipationAct, type ParticipationRecords } from "@features/card/chain/participation-read.ts";

/**
 * How often the home looks at the two records. Host storage has no change
 * notification across products, so a home on screen polls it: one local
 * read each, as for the sign-up record (`use-game-registration.ts`).
 */
const POLL_INTERVAL_MS = 2_000;

const QUERY_KEY = ["host", "participation"] as const;

/** Said under the button when storage did not take the choice; the block keeps showing the one it has. */
export const PARTICIPATION_SAVE_FAILED = "We couldn’t save that. Try again.";

export interface ParticipationControl {
  /** Where the player stands with the weekly games: unknown until both
   *  records are read; once read, a later read that fails keeps the last
   *  known one on screen. */
  standing: Participation;
  /** Records an opt-out, a skip of one game, or a way back in: true once
   *  storage took it, false when it did not (`error` then says so). What
   *  follows from a choice, a leave from the chain's list, waits for true. */
  act: (act: ParticipationAct) => Promise<boolean>;
  /** True while the choice is being saved. */
  acting: boolean;
  /** Set when the last choice was not saved. */
  error: string | null;
}

/** The running game as the standing reads it, from its registration until its play ends. */
export function participationGame(game: CurrentGameResult | null | undefined, nowSeconds: number): ParticipationGame | null {
  if (game?.kind !== "game" || nowSeconds >= game.playEndsSeconds) return null;
  return {
    index: game.gameIndex,
    registered: game.registered,
    open: game.phase.label === "registration" && nowSeconds < game.registrationEndsSeconds,
  };
}

/** What the query holds: the records as last read, which a write goes by, and the records shown. */
interface ParticipationReads {
  records: ParticipationRecords;
  /**
   * Each record as last read well: a read that failed (a host slow to answer
   * as the page comes back) keeps the one before it on screen, so the
   * standing never drops to unknown for a moment and back. A write still
   * goes by `records`, and refuses while either is unknown.
   */
  shown: ParticipationRecords;
}

function lastKnown(next: ParticipationRecords, before: ParticipationRecords | undefined): ParticipationRecords {
  return {
    jollity: next.jollity === undefined ? before?.jollity : next.jollity,
    humanity: next.humanity === undefined ? before?.humanity : next.humanity,
  };
}

/**
 * Where the player stands with the weekly games (`participation` in
 * `@individuality/shared-records`), from Jollity's record, this product's and
 * the game read, and the acts that change it. A choice shows once storage
 * took it: a write that failed leaves the standing as it was, with an error.
 * `seated` is whether the chain seats the player in `Game.Players`: with no
 * act on record, a seat takes part (derived, never written); unread, archived
 * or none, it is no seat.
 */
export function useParticipation(enabled: boolean, game: CurrentGameResult | null | undefined, seated?: boolean | null): ParticipationControl {
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: QUERY_KEY,
    enabled,
    retry: false,
    staleTime: 0,
    refetchInterval: POLL_INTERVAL_MS,
    queryFn: async (): Promise<ParticipationReads> => {
      const records = await readParticipationRecords();
      return { records, shown: lastKnown(records, queryClient.getQueryData<ParticipationReads>(QUERY_KEY)?.shown) };
    },
  });
  const mutation = useMutation({
    mutationFn: (act: ParticipationAct) => {
      const reads = queryClient.getQueryData<ParticipationReads>(QUERY_KEY);
      return writeParticipationAct(act, reads?.records ?? { jollity: undefined, humanity: undefined });
    },
    onSuccess: (humanity) => {
      queryClient.setQueryData<ParticipationReads>(QUERY_KEY, (reads) =>
        reads ? { records: { ...reads.records, humanity }, shown: { ...reads.shown, humanity } } : reads,
      );
      void queryClient.invalidateQueries({ queryKey: QUERY_KEY });
    },
  });
  const records = query.data?.shown;
  const nowSeconds = Math.floor(Date.now() / 1000);
  const standing = participation({
    jollity: records?.jollity,
    humanity: records?.humanity,
    game: participationGame(game, nowSeconds),
    runningIndex: participationIndex(game, nowSeconds),
    seated,
  });
  return {
    standing,
    act: (act) => mutation.mutateAsync(act).then(() => true, () => false),
    acting: mutation.isPending,
    error: mutation.isError ? PARTICIPATION_SAVE_FAILED : null,
  };
}
