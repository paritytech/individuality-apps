// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

// What the play steps leave for the whole-flow sentences that follow them in a scenario (flow-steps.ts): the game a
// person played and what her walk after it did. Keyed by the person's id, one scenario at a time.
import type { AfterGame } from './after-game.ts';

/** `fromBlock`: a finalized block in which this game was the running one (read as the play step began). */
export const gamesPlayed = new Map<string, { index: number; gameDate: number; fromBlock: number }>();
export const afterGames = new Map<string, AfterGame>();
