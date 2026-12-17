// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/** The block and the Jollity chat's card read the count of players from the
 *  same `Game.Game` record, so the two show the same count for the same game:
 *  the chat's reader is apps/jollity-worker/src/game-record.ts, and Humanity's is
 *  `gamePlayerCount` in `@humanity/shared/chain/runtime-records.ts`. */
import { describe, expect, it } from "vitest";

import { gamePlayerCount } from "@humanity/shared/chain/runtime-records.ts";
import { playerCountOf } from "../../../../../jollity-worker/src/game-record.ts";

const state = (type: string, value: unknown) => ({ index: 490, state: { type, value } });

describe("the count of players reads the same as the chat card's", () => {
  it.each<[string, unknown]>([
    ["sign-up", state("Registration", { next_player_index: 599 })],
    ["sign-up as it opens", state("Registration", { next_player_index: 0 })],
    ["the shuffle", state("Shuffle", { step: { type: "Step1Insert", value: {} } })],
    ["the shuffle that walks the players", state("Shuffle", { step: { type: "Step2Retrieve", value: { next_player_index: 485 } } })],
    ["reporting", state("Reporting", { player_count: 599 })],
    ["processing", state("PlayerProcess", { step: { type: "Step1ProcessPlayers", value: { player_count: 599 } } })],
    ["a cancelled game", state("Cancelling", { player_count: 4 })],
    ["a state neither knows", state("Lobby", { next_player_index: 4 })],
    ["a count that is not a number", state("Registration", { next_player_index: "4" })],
    ["no game", undefined],
  ])("for %s", (_case, record) => {
    expect(gamePlayerCount(record)).toBe(playerCountOf(record));
  });
});
