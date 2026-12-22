// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Where a player stands on the People chain, for any product: the stage of
 * their Membership, their game seat and whether the next miss suspends them
 * (./standing.ts, ./misses.ts), what the next-game block shows for it
 * (./next-game.ts), whether a suspended Membership is restored now
 * (./restore.ts), what one more miss costs (./miss-cost.ts), what the
 * choice does where the player stands (./effects.ts), and the policy of the two things a product keeps between
 * reads: the pallet constants (./constants-cache.ts) and the block time
 * (./block-time.ts). Pure: the reads and the restore transaction are ./chain,
 * a subpath of its own.
 */
export {
  atRiskNow,
  holdsMembership,
  playerStanding,
  type ChainSeat,
  type ChainStanding,
  type ComeBack,
  type PlayerStanding,
  type RemovalDeadline,
  type RingStanding,
  type Seat,
  type SittingOutWhy,
  type Stage,
  type StandingBlock,
  type StandingRules,
} from "./standing"
export { nextMissSuspends } from "./misses"
export { afterOneMiss, missCost, missesBeforeSuspension, type MissCost } from "./miss-cost"
export { standingEffects } from "./effects"
export {
  gameMoment,
  nextGame,
  nextGameAt,
  type GameMode,
  type GameMoment,
  type GameRead,
  type MustPlay,
  type NextGameAction,
  type NextGameBlock,
  type NextGameMoment,
  type NextGameNote,
  type NextGameRules,
  type ShutGame,
} from "./next-game"
export { restoreReadiness, restoring, type RestoreReadiness } from "./restore"
export {
  constantsCache,
  constantsFor,
  parseConstantsEntry,
  type ConstantsCache,
  type ConstantsEntry,
  type RuntimeSeen,
  type StandingConstants,
} from "./constants-cache"
export { blockTimeBetween, blockTimeMeter, MIN_BLOCK_SPAN, type BlockSample, type BlockTimeMeter } from "./block-time"
