// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { step } from "@parity/product-lab/steps";
import { checkNextGame, checkPeerResults, type GameResult, type ReturningPlayer, type WindowScan } from "./weekly-game-results.ts";

interface Capture {
  version: 1;
  played: { game: number; players: GameResult[] };
  renewal: { scan: WindowScan; players: ReturningPlayer[] };
}

async function capture(): Promise<Capture> {
  const path = process.env.WEEKLY_GAME_CAPTURE;
  assert.ok(path, "Set WEEKLY_GAME_CAPTURE to the normalized capture from the observed game");
  const value = JSON.parse(await readFile(path, "utf8"));
  assert.equal(value.version, 1);
  return value;
}

step("the renewal check rejects player B’s successful sign-up for its missing draw ticket", async () => {
  const { played, renewal } = await capture();
  assert.equal(played.game + 1, renewal.scan.game);
  assert.deepEqual(played.players.map(p => p.player).sort(), renewal.players.map(p => p.player).sort());
  for (const result of played.players) {
    assert.ok(result.registeredInHumanity && result.lastAttended === played.game);
  }
  assert.throws(() => checkNextGame(renewal.scan, renewal.players), {
    name: "AssertionError", message: "B renewal missed its draw ticket",
  });
});

step("the captured game contains reciprocal peer video and positive finalized scores for both Humanity players", async () => {
  const { played } = await capture();
  checkPeerResults(played.game, played.players);
});
