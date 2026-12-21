// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * The card's state as the home shows it: the card read's standing, derived
 * again with the two things only the home holds.
 *
 * - The player's choice on the weekly games, which moves the seat between
 *   playing and sitting out (`deriveHumanityCardState`). The card read holds
 *   none, and derives its own state with the choice unread.
 * - The SDK's seat path, read only for a seat that is out of the games, which
 *   says whether this account can take a seat again (`seat-path-read.ts`).
 *
 * `now` turns a seat that is out into one that can be removed without a new
 * read; the card refetches every few seconds, which is often enough for a
 * delay counted in weeks.
 */
import { useMemo } from "react";
import { skipToken, useQuery } from "@tanstack/react-query";
import type { Participation } from "@individuality/shared-records";

import type { ResolvedHumanityCard } from "@humanity/shared/card/humanity-card-data.ts";
import { deriveHumanityCardState, type HumanityCardState } from "@humanity/shared/card/humanity-card-state.ts";
import { readSeatPath } from "@features/card/chain/seat-path-read.ts";

const SEAT_PATH_STALE_MS = 60_000;

export function useHomeCardState(card: ResolvedHumanityCard, choice: Participation, live = true): HumanityCardState {
  // A card restored from storage is typed as one with a snapshot; one that has none keeps the state it carries.
  const chain = (card.snapshot as ResolvedHumanityCard["snapshot"] | undefined)?.chain;
  const archived = chain?.seat?.list === "archived";
  const account = card.playerIdentities?.accountAddress ?? null;
  const seatPath = useQuery({
    queryKey: ["chain", "seat-path", account ?? ""],
    enabled: live && archived && account != null,
    retry: false,
    staleTime: SEAT_PATH_STALE_MS,
    refetchInterval: SEAT_PATH_STALE_MS,
    queryFn: account == null ? skipToken : () => readSeatPath(account),
  }).data;
  // The choice is a new object on every render of the hook that reads it: memoise on what it says.
  const choiceKey = JSON.stringify(choice);
  return useMemo(() => {
    if (chain === undefined) return card.state;
    const snapshot = archived && seatPath != null ? { ...card.snapshot, chain: { ...chain, seatPath } } : card.snapshot;
    return deriveHumanityCardState(snapshot, JSON.parse(choiceKey) as Participation, Date.now());
  }, [card, chain, archived, seatPath, choiceKey]);
}
