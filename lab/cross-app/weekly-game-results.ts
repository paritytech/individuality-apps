// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import assert from "node:assert/strict";

export interface GameCall {
  readonly player: string;
  readonly method: string;
  readonly block: number;
  readonly index: number;
  readonly nonce: number;
  /** Events filtered to this extrinsic's phase in its finalized block. */
  readonly events: readonly string[];
}
export interface WindowScan {
  readonly game: number;
  readonly opens: number;
  readonly closes: number;
  readonly from: number;
  readonly through: number;
  readonly undecoded: number;
  readonly calls: readonly GameCall[];
}
function playerCalls(scan: WindowScan, player: string) {
  assert.ok([scan.game, scan.opens, scan.closes, scan.from, scan.through].every(n => Number.isSafeInteger(n) && n >= 0),
    "capture must identify the game and its finalized block heights");
  assert.ok(scan.opens < scan.closes && scan.from <= scan.opens && scan.through >= scan.closes,
    "capture must cover the complete registration window");
  assert.equal(scan.undecoded, 0, "undecoded extrinsics can hide an extra sign-up");
  return scan.calls.filter(call => call.player === player && call.block >= scan.opens && call.block <= scan.closes);
}
function oneSignUp(calls: readonly GameCall[], player: string) {
  const registrations = calls.filter(call => call.method.startsWith("Game.sign_up"));
  assert.equal(registrations.length, 1, player + " must have exactly one sign-up");
  const registration = registrations[0]!;
  assert.equal(registration.method, "Game.sign_up_with_account", player + " must register the weekly game account");
  assert.ok(registration.events.includes("System.ExtrinsicSuccess") && registration.events.includes("Game.SignedUp"),
    player + " sign-up must succeed");
  return registration;
}
export interface ReturningPlayer {
  readonly player: string;
  readonly attendedGame: number;
  readonly promotionDue: boolean;
  readonly registerTaps: number;
  readonly signatures: readonly { method: string; nonce: number }[];
}

export function checkNextGame(scan: WindowScan, players: readonly ReturningPlayer[]) {
  assert.equal(players.length, 2);
  assert.ok(players.every(row => typeof row.player === "string" && row.player.length > 0));
  assert.notEqual(players[0]!.player, players[1]!.player);
  assert.equal(players.filter(player => player.promotionDue).length, 1, "exercise the promotion case");
  for (const player of players) {
    assert.equal(typeof player.promotionDue, "boolean");
    assert.equal(player.attendedGame + 1, scan.game);
    assert.equal(player.registerTaps, 0);
    const calls = playerCalls(scan, player.player);
    for (const call of calls) {
      assert.ok(Number.isInteger(call.index) && call.index >= 0 && Number.isSafeInteger(call.nonce) && call.nonce >= 0,
        "each observed player call needs an extrinsic index and nonce");
    }
    const registration = oneSignUp(calls, player.player);
    const promotions = calls.filter(call => call.method === "Score.register");
    assert.equal(promotions.length, Number(player.promotionDue), player.player + " promotion count");
    const promotion = promotions[0];
    if (promotion) {
      assert.ok(promotion.events.includes("System.ExtrinsicSuccess"), "promotion must succeed");
      assert.ok(promotion.block < registration.block ||
        (promotion.block === registration.block && promotion.index < registration.index), "promotion must land first");
      assert.equal(registration.nonce, promotion.nonce + 1, "registration must sign with the next nonce");
    }
    const expected = [...promotions, registration].map(({ method, nonce }) => ({ method, nonce }));
    assert.deepEqual(player.signatures, expected, player.player + " pre-sign observations must match finalized calls");
    assert.ok(registration.events.includes("Airdrop.AliasRegistered"), player.player + " renewal missed its draw ticket");
  }
}

export interface GameResult {
  readonly player: string;
  readonly registeredInHumanity: boolean;
  readonly framesFrom: readonly string[];
  readonly lastAttended: number;
  readonly score: number;
}
/** framesFrom must contain peers observed presenting video during this game. */
export function checkPeerResults(game: number, players: readonly GameResult[]) {
  assert.equal(players.length, 2);
  assert.ok(players.every(row => typeof row.player === "string" && row.player.length > 0));
  assert.notEqual(players[0]!.player, players[1]!.player);
  for (const [index, player] of players.entries()) {
    assert.equal(player.registeredInHumanity, true, player.player + " must enter with Humanity's registration");
    const peer = players[1 - index]!;
    assert.ok(player.framesFrom.includes(peer.player), player.player + " never saw the other player");
    assert.equal(player.lastAttended, game);
    assert.ok(Number.isFinite(player.score) && player.score > 0, player.player + " must have a positive finalized score");
  }
}
