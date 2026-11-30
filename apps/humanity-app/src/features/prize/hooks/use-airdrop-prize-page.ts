// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/** Live-prize data assembly for `PrizePage`. Pulls the card, current game
 *  and people-airdrop standing together, derives the resolved surface and
 *  fires background registration whenever the standing changes. Claiming is not one of them: the daily screen submits
 *  the claim when it opens (`useAutoClaimDraws`).
 *  Owning the data shape here keeps `PrizePage` short and makes the surface
 *  visible to a future "now playing on this draw" panel without changing the
 *  page.
 *
 *  The card is read first because the standing query needs its account; the
 *  game is read next so the home block has schedule data; the standing is
 *  read last and drives the surface. The auto-register effect runs
 *  alongside — see `useAutoRegisterDraws`. */
import type { CurrentGameResult } from "@features/card/domain/current-game.ts";
import type { useWeeklyGameData } from "@features/card/hooks/use-weekly-game-data.ts";
import type { AirdropStanding } from "@individuality/daily-dollar";
import type {
  AutoRegisterState,
} from "@features/airdrops/hooks/use-auto-register-draws.ts";
import { useAutoRegisterDraws } from "@features/airdrops/hooks/use-auto-register-draws.ts";
import { useAirdropStanding } from "@features/airdrops/hooks/use-airdrop-standing.ts";
import type { HumanityCardResult } from "@humanity/shared/card/read-humanity-card.ts";
import {
  resolveLiveSurface,
  type LiveSurface,
} from "@features/prize/domain/live-prize-surface.ts";

// `error` is typed as `Error | null` to match the `QueryView<T>` contract
// that `useHumanityCard` / `useCurrentGame` / `useAirdropStanding` already
// expose — `blockingError` requires that exact shape, and a wider `unknown`
// would force a cast at every call site. The card path is normalised to
// `HumanityCardResult | undefined` (no `null`) because the `QueryView<T>`
// data field is `T | undefined`, `useDebugCardOverride` never widens it to
// `null`, and `DebugInput.card` declares `undefined`-only — so the spurious
// `null` was a typing mistake, not a real value the hook could ever carry.
export interface AirdropPrizePageData {
  cardQuery: {
    data: HumanityCardResult | undefined;
    /** The card before the best-block overlay: what anything that must not
     *  act ahead of finality (the automatic `Score.register`) reads. */
    finalizedData: HumanityCardResult | undefined;
    error: Error | null;
    isPending: boolean;
  };
  gameQuery: {
    data: CurrentGameResult | undefined;
    error: Error | null;
    isPending: boolean;
  };
  standingQuery: {
    data: AirdropStanding | undefined;
    error: Error | null;
    isPending: boolean;
  };
  standing: AirdropStanding | undefined;
  surface: LiveSurface;
  nowSeconds: number;
  autoRegister: AutoRegisterState;
  /** Jollity (its chat or its app) or this home is signing this account up for the game
   *  the home shows, or has seen that land, which the chain does not hold yet
   *  (`useGameRegistration`). */
  signUpUnderWay: boolean;
}

export function useAirdropPrizePageData(isLive: boolean, weekly: ReturnType<typeof useWeeklyGameData>): AirdropPrizePageData {
  const { cardQuery, gameQuery, signUpUnderWay } = weekly;
  const standingQuery = useAirdropStanding(isLive);
  const standing = standingQuery.data;
  // Registration proves against the `people` ring: a lite-only or onboarding key proves NotMember.
  const inMembershipRing =
    cardQuery.data?.kind === "card" &&
    cardQuery.data.snapshot.membershipRing?.kind === "included";
  const autoRegister = useAutoRegisterDraws(standing, isLive && inMembershipRing);
  const nowSeconds = Math.floor(Date.now() / 1000);
  const surface = resolveLiveSurface(standing, nowSeconds);
  return {
    cardQuery: {
      data: cardQuery.data,
      finalizedData: cardQuery.finalizedData,
      error: cardQuery.error,
      isPending: cardQuery.isPending,
    },
    gameQuery,
    standingQuery: {
      data: standing,
      error: standingQuery.error,
      isPending: standingQuery.isPending,
    },
    standing,
    surface,
    nowSeconds,
    autoRegister,
    signUpUnderWay,
  };
}
