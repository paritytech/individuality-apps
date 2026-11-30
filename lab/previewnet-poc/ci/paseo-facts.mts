// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

// Prints what Paseo Next V2 holds about people's part in one game: standing, draw, credits. Reads only.
//   node --import tsx lab/previewnet-poc/ci/paseo-facts.mts <game index> <account> [<account> ...]
import { paseoChains, readCredits, readDrawPart, readStanding } from '../paseo-facts.ts';
import { judgeAttendance, judgeMinted } from '../flow-rules.ts';

const [gameText, ...accounts] = process.argv.slice(2), game = Number(gameText);
if (!Number.isInteger(game) || !accounts.length) { console.error('usage: paseo-facts.mts <game index> <account> [<account> ...]'); process.exit(2); }
const chains = paseoChains();
try {
  for (const account of accounts) {
    const [standing, draw, credits] = await Promise.all([readStanding(chains, account), readDrawPart(chains, game, account), readCredits(chains, account, game)]);
    console.log(JSON.stringify({ account, game, standing, draw, credits, attendance: judgeAttendance(standing, game), minted: judgeMinted(credits.credits, game) }, null, 1));
  }
} finally { chains.close(); }
