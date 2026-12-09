// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import { describe, expect, it } from "vitest";
import { checkNextGame, checkPeerResults, type GameCall } from "../../../../lab/cross-app/weekly-game-results.ts";

import capture from "../../../../lab/cross-app/fixtures/game-365-366.json";

const signedUp = ["System.ExtrinsicSuccess", "Game.SignedUp", "Airdrop.AliasRegistered"];
const renew = (player: string, nonce: number, block: number): GameCall => ({
  player, nonce, block, index: 1, method: "Game.sign_up_with_account", events: signedUp,
});
const promotion = { player: "B", nonce: 2, block: 21, index: 0, method: "Score.register", events: ["System.ExtrinsicSuccess"] };
const calls = [renew("A", 5, 22), promotion, renew("B", 3, 21)];
const scan = { game: 3, opens: 20, closes: 30, from: 19, through: 31, undecoded: 0, calls };
const returning = ["A", "B"].map(player => ({
  player, attendedGame: 2, promotionDue: player === "B", registerTaps: 0,
  signatures: calls.filter(call => call.player === player).map(({ method, nonce }) => ({ method, nonce })),
}));

describe("the next game's evidence", () => {
  it("checks both signers, the promotion and both draw entries", () => {
    checkNextGame(scan, returning);
  });
  it("rejects the successful seat that missed its ticket after promotion", () => {
    const missed = { ...calls[2]!, events: signedUp.slice(0, 2) };
    expect(() => checkNextGame({ ...scan, calls: [...calls.slice(0, 2), missed] }, returning)).toThrow("B renewal missed");
  });
  it("rejects truncated counts, duplicate signatures and a renewal signed before promotion", () => {
    expect(() => checkNextGame({ ...scan, through: 29 }, returning)).toThrow("complete registration window");
    expect(() => checkNextGame({ ...scan, calls: [...calls, calls[2]!] }, returning)).toThrow("exactly one");
    expect(() => checkNextGame(scan, [returning[0]!, { ...returning[1]!, signatures: [] }])).toThrow("pre-sign");
    expect(() => checkNextGame({ ...scan, calls: [{ ...promotion, index: 2 }, calls[0]!, calls[2]!] }, returning)).toThrow("land first");
    expect(() => checkNextGame({ ...scan, calls: [promotion, calls[0]!, { ...calls[2]!, nonce: 2 }] }, returning)).toThrow("next nonce");
  });
});

describe("the two-player game result", () => {
  const a = { player: "A", framesFrom: ["B"], registeredInHumanity: true, lastAttended: 2, score: 1 };
  const b = { ...a, player: "B", framesFrom: ["A"] };
  it("requires a frame from the other player in each direction and two positive scores", () => {
    checkPeerResults(2, [a, b]);
    expect(() => checkPeerResults(2, [a, { ...b, framesFrom: ["B"] }])).toThrow("never saw");
    expect(() => checkPeerResults(2, [a, { ...b, score: 0 }])).toThrow("positive finalized score");
    expect(() => checkPeerResults(2, [a, { ...b, lastAttended: 1 }])).toThrow();
  });
});

describe("the recorded games 365 and 366", () => {
  it("matches each player's remote video, attendance and finalized non-zero score", () => {
    checkPeerResults(capture.played.game, capture.played.players);
  });

  it("detects the recorded missed draw entry despite two successful renewals", () => {
    expect(capture.renewal.scan.game).toBe(capture.played.game + 1);
    expect(() => checkNextGame(capture.renewal.scan, capture.renewal.players)).toThrow("B renewal missed its draw ticket");
  });
});
