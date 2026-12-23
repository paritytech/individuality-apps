// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

// The whole-flow sentences for a live game on Paseo Next V2: what a person's pages showed after her game, held
// against what the chains hold (paseo-facts.ts), by rules that are tested apart (flow-rules.ts). They follow the play
// steps in a scenario and read what those left (flow-state.ts). Each attaches the facts it judged, pass or fail.
import { appendFileSync, writeFileSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import { fail } from '@parity/product-lab';
import { step } from '@parity/product-lab/steps';
import { jsonEvidence } from '../shared/observations.ts';
import { bookWaitSaid, judgeAttendance, judgeDrawWalk, judgePieces, lateCredits, lastWhere, rowStands } from './flow-rules.ts';
import { afterGames, gamesPlayed } from './flow-state.ts';
import { paseoChains, readCredits, readDrawPart, readStanding } from './paseo-facts.ts';
import { playerOf, world } from './people.ts';

/** Her row in the running game: the votes others gave her and what the chain made of them. */
type PlayerRow = { registered?: boolean; sent_report?: boolean; yes_person?: number; no_not_person?: number; vote_weight?: number; expected_max_vote_weight?: number;
  early_attendance_enactment?: { attendance?: boolean } | null; credibility?: { type?: string } };
type Game = { index?: number; report_ends?: number | bigint; state?: { type?: string } };

/** The person, her game and the chains, or a failure that says which earlier sentence is missing. */
async function after(lab: { actor(name: string): { id: string; name: string } }, name: unknown) {
  const state = world(), who = playerOf(lab.actor(String(name))), game = gamesPlayed.get(who.id);
  if (!game) throw Error(`${who.name} played no game in this scenario: this sentence follows "plays the game"`);
  return { state, who, game, account: await who.account(), chains: paseoChains(state.people.client) };
}
const plain = (value: unknown) => JSON.parse(JSON.stringify(value ?? null, (_, v) => typeof v === 'bigint' ? Number(v) : v)) as unknown;

async function rowOf(state: ReturnType<typeof world>, account: string, at?: { number: number; hash: string }) {
  const head = at ?? await state.people.finalizedHead();
  const [game, row] = await Promise.all([
    state.people.historicalStorage('Game', 'Game', [], head.hash) as Promise<Game | undefined>,
    state.people.historicalStorage('Game', 'Players', [{ type: 'Account', value: account }], head.hash) as Promise<PlayerRow | undefined>,
  ]);
  return { head, game: plain(game) as Game | null, row: plain(row) as PlayerRow | null };
}

/**
 * Her row as her game left it. A game is over within minutes once everybody has reported (Paseo game 386: the next
 * game's sign-up was open three and a half minutes after play), and its rows go before it does (rowStands): then the
 * row is read in the last block that held it, where the votes for her and what the chain made of them still stand.
 * `fromBlock` held it: the play step checked her row there.
 */
async function lastRowOf(state: ReturnType<typeof world>, account: string, game: { index: number; fromBlock: number }) {
  const now = await rowOf(state, account);
  if (rowStands(now, game.index)) return { ...now, lastBlockWithRow: false };
  const stands = async (number: number) => {
    const block = await state.people.blockAt(number);
    return block ? rowStands(await rowOf(state, account, { number, hash: block.hash }), game.index) : false;
  };
  const number = await lastWhere(game.fromBlock, now.head.number, stands), block = await state.people.blockAt(number);
  if (!block) throw Error(`Block ${number}, the last with her row in game ${game.index}, cannot be read`);
  return { ...await rowOf(state, account, { number, hash: block.hash }), lastBlockWithRow: true, chainNow: now.game };
}

// What the chain made of her game, kept with the run and judged by nobody: for a bot among real players, who vote on
// what they see (Paseo game 385: 2 yes and 10 no for the emulator's person, and no attendance).
step("the chain's record of {actor} in the game is kept", async ({ lab }, name) => {
  const { state, who, game, account, chains } = await after(lab, name);
  try {
    const [seat, standing] = await Promise.all([lastRowOf(state, account, game), readStanding(chains, account)]);
    if (!seat.row) fail('not-on-chain', `Game ${game.index} holds no row for ${who.name} in block ${seat.head.number}`);
    await lab.attach(jsonEvidence({ chainRecord: { name: who.name, account, game: game.index, at: seat.head, lastBlockWithRow: seat.lastBlockWithRow, chainGame: seat.game, row: seat.row, standing, present: judgeAttendance(standing, game.index) } }));
  } finally { chains.close(); }
}, { timeoutMs: 300_000 });

// For a person the others are expected to vote for: the chain counts her present. Her row says so while her game is
// the running one, once the votes are enacted; after that her score's last attended game does.
step('the chain counts {actor} present in the game', async ({ lab }, name) => {
  const { state, who, game, account, chains } = await after(lab, name);
  try {
    const deadline = Date.now() + 75 * 60_000;
    for (;;) {
      state.signal.throwIfAborted();
      const seat = await rowOf(state, account);
      if (seat.game?.index === game.index && seat.row?.early_attendance_enactment) {
        await lab.attach(jsonEvidence({ attendance: { at: seat.head, row: seat.row } }));
        if (seat.row.early_attendance_enactment.attendance === true) return;
        fail('not-on-chain', `The chain does not count ${who.name} present in game ${game.index}: the others voted ${seat.row.yes_person ?? '?'} yes and ${seat.row.no_not_person ?? '?'} no for her (her own report sent: ${String(seat.row.sent_report)})`);
      }
      if (!rowStands(seat, game.index)) {
        // Her row is gone, with her game or before it: her row's last block says what the votes made of her, her
        // score what came of it.
        const last = await lastRowOf(state, account, game), standing = await readStanding(chains, account), wrong = judgeAttendance(standing, game.index);
        await lab.attach(jsonEvidence({ attendance: { at: last.head, row: last.row, chainNow: seat.game, standing } }));
        if (last.row?.early_attendance_enactment?.attendance === true) return;
        if (last.row?.early_attendance_enactment) fail('not-on-chain', `The chain does not count ${who.name} present in game ${game.index}: the others voted ${last.row.yes_person ?? '?'} yes and ${last.row.no_not_person ?? '?'} no for her`);
        if (wrong.length) fail('not-on-chain', wrong.join('; '));
        return;
      }
      if (Date.now() >= deadline) fail('not-on-chain', `Game ${game.index} enacted no attendance for ${who.name} within 75 minutes: ${JSON.stringify(seat.row)}`);
      await delay(15_000, undefined, { signal: state.signal });
    }
  } finally { chains.close(); }
}, { timeoutMs: 80 * 60_000 });

// The draw's page against the chain: the coin is asked of a person whose sign-up entered the draw, and of nobody else.
step("{actor}'s part in the draw is what the chain holds", async ({ lab }, name) => {
  const { who, game, account, chains } = await after(lab, name);
  try {
    const went = afterGames.get(who.id);
    if (!went) throw Error(`${who.name} did not go on after her game in this scenario: this sentence follows "holds on the draw and closes the book"`);
    const part = await readDrawPart(chains, game.index, account), wrong = judgeDrawWalk(part, went);
    await lab.attach(jsonEvidence({ draw: { name: who.name, account, chain: part, page: { coin: went.coin, hold: went.hold }, wrong } }));
    if (wrong.length) fail('screen-mismatch', wrong.join('; '));
  } finally { chains.close(); }
}, { timeoutMs: 120_000 });

// Her book against the chain: a piece for each credit the game awarded her. The count is the screen's list when the
// book's cover was taken, after the book was kept open (after-game.ts); what it held at first and the bubble's
// "Found N" go into the evidence and fail nothing. The awards are in blocks a few seconds before the book comes up;
// a count that differs is read again for three minutes before it is called wrong.
step("{actor}'s book held a piece for each collectable the chain awarded her", async ({ lab }, name) => {
  const { state, who, game, account, chains } = await after(lab, name);
  try {
    const went = afterGames.get(who.id);
    if (!went) throw Error(`${who.name} did not go on after her game in this scenario: this sentence follows "holds on the draw and closes the book"`);
    if (went.book !== 'closed' && went.book !== 'nothing-to-keep') fail('screen-mismatch', `${who.name}'s collectables screen came to no book and no "nothing to keep" (${went.book}: ${went.ended})`);
    const pieces = went.book === 'nothing-to-keep' ? 0 : went.pieces;
    if (pieces === null) fail('screen-mismatch', `${who.name}'s book was shut before its pieces were counted (${went.ended})`);
    const deadline = Date.now() + 180_000;
    for (;;) {
      state.signal.throwIfAborted();
      const readAt = went.piecesAt ?? null;
      const read = await readCredits(chains, account, game.index), wrong = judgePieces(pieces, read.credits, game.index, readAt);
      if (!wrong.length || Date.now() >= deadline) {
        const open = { pieces: went.pieces, piecesAtOpen: went.piecesAtOpen, found: went.found, bookOpenMs: went.bookOpenMs }, names = went.pieceNames ?? null, said = went.book === 'closed' ? bookWaitSaid(open) : null;
        // Credits that came too late for her book: a warning on the run (ci/raise-warnings.sh), never a failure.
        const late = wrong.length ? null : lateCredits(pieces, read.credits, game.index, readAt);
        await lab.attach(jsonEvidence({ collectables: { name: who.name, account, game: game.index, pieces, piecesAt: readAt, book: went.book, open: went.book === 'closed' ? { ...open, said, names } : null, chain: read, wrong, late } }));
        if (late && process.env.PREVIEWNET_POC_WARNINGS_OUT) appendFileSync(process.env.PREVIEWNET_POC_WARNINGS_OUT, `${who.name}'s book after game ${game.index}: ${late.replace(/\s+/g, ' ')}\n`);
        // The book's items for the lab that looks for them in Scarcity afterwards (scarcity-steps.ts), pass or fail.
        if (process.env.PREVIEWNET_POC_PIECES_OUT) writeFileSync(process.env.PREVIEWNET_POC_PIECES_OUT, JSON.stringify({ game: game.index, names: names ?? [], credits: read.credits.length }));
        if (wrong.length) fail('screen-mismatch', `${wrong.join('; ')}${said ? ` (${said})` : ''}`);
        return;
      }
      await delay(20_000, undefined, { signal: state.signal });
    }
  } finally { chains.close(); }
}, { timeoutMs: 300_000 });
