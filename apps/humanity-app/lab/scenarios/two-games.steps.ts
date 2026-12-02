// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { step } from '@parity/product-lab/steps';
import { crossAppSessions, scenario } from '../../../../lab/shared/session.ts';
import { fundNameLink } from '../../../../lab/shared/name-funding.ts';
import { thresholdPlan } from '../../../../lab/shared/chain-plan.ts';
import { gameAirdropEventIds } from '@parity/product-sdk-individuality';
import { scanWeeklyCalls } from './two-game-blocks.ts';
import { assertDim2ReportProof, isShutOut, playDim2InApp, readDim2Report, readReportDeadline } from '../../../../lab/shared/upstream/lab/steps/dim2/live-game.ts';
import { ConfirmTogether } from '../../../../lab/shared/upstream/lab/steps/dim2/confirm-together.ts';
import { assertDim2Votes, readDim2Votes } from '../../../../lab/shared/upstream/lab/steps/dim2/finalized-votes.ts';

type Player = ReturnType<typeof scenario>;
const players: Player[] = [];

/** Each player's apps share one host data directory and open in turn (LAB_ONE_HOST_STATE_PER_PLAYER, applied by
 * qualify-weekly-registration.sh). Jollity then reads the communication key Humanity kept for the sign-up. */
function useApp(p: Player, app: 'peopl' | 'dim2') {
  const switchTo = p.actor().useApp;
  assert.ok(switchTo, 'the two-game run needs one host data directory per player (LAB_ONE_HOST_STATE_PER_PLAYER=1)');
  return switchTo(app);
}

/** WEEKLY_EVIDENCE_DIR: where each player's Jollity debug log is kept after a game, for the run's report. */
async function keepJollityLog(p: Player, name: string) {
  const directory = process.env.WEEKLY_EVIDENCE_DIR;
  if (!directory) return;
  try {
    const page = p.network.localPage(p.apps.jollity!);
    const log = await page.evaluate(async () => {
      const hook = (window as unknown as { __jollityHarness?: { exportLogs(): Promise<string> } }).__jollityHarness;
      return hook ? hook.exportLogs() : null;
    });
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    writeFileSync(join(directory, name), log ?? '{"exported":false,"reason":"no harness hook in this Jollity build"}', { mode: 0o600 });
  } catch (error) {
    console.log('Weekly Jollity log not kept', name, String(error).slice(0, 300));
  }
}

step('two independently hosted Humanity players on the same owned fork', async () => {
  const first = scenario();
  // Each adapter owns its browser, proxies, identity backend client and host stores.
  // Both receive the same Engine environment, whose ownership each checks at startup.
  const secondSession = await crossAppSessions(first.context);
  first.cleanups.push(() => secondSession.close());
  const second = scenario();
  players.splice(0, players.length, first, second);
  await first.chain.drainImportedGames();
  for (const [i, state] of players.entries()) {
    await state.create('Ada');
    console.log('Weekly fork actor', i + 1, state.actor().game.address);
    await fundNameLink(state, { actor: i === 0 ? 'First player' : 'Second player', journal: 'weekly local name deposit' });
  }
  const accounts = players.map(p => p.actor().game);
  assert.notEqual(accounts[0]!.address, accounts[1]!.address);
  await first.chain.batch('Fund the two players and set the local promotion threshold', [
    ...await first.chain.fundingCalls(accounts), thresholdPlan(1),
  ]);
}, { timeoutMs: 900_000 });

let attendedGame: number;
const registered = { name: 'Registered, open the game', exact: true };
const pageOf = (p: Player) => p.network.localPage(p.apps.humanity);

async function scheduleWithDraw(state: Player) {
  const before = await state.people.access.finalizedHead();
  const index = await state.chain.games.schedule({ ownedBatch: state.chain.target, withPrize: true, startsInSeconds: 570 });
  const { value } = await state.chain.read('Game', 'Game');
  const game = value as { index: number; airdrops_scheduled: number; game_date: number };
  const playsAt = Number(game.game_date) * 1000;
  assert.ok(Number.isSafeInteger(playsAt) && playsAt > Date.now(), 'the scheduled game must play in the future');
  assert.equal(game.index, index);
  assert.equal(game.airdrops_scheduled, 1);
  const base = await state.people.access.constant('Game', 'airdrop_event_id_base');
  assert.equal(typeof base, 'string', 'the game draw prefix must be a hex string');
  const [draw] = gameAirdropEventIds({ base: base as string, gameIndex: index, airdropsScheduled: 1 });
  return { index, from: before.number + 1, draw: draw!, playsAt };
}

step('both players register in Humanity and attend the first game together', async ({ lab }) => {
  const first = players[0]!;
  const game = await scheduleWithDraw(first);
  attendedGame = game.index;
  await Promise.all(players.map(async p => {
    const card = pageOf(p);
    await card.getByRole('button', { name: 'Register', exact: true }).click({ timeout: 120_000 });
    await card.getByRole('button', registered).waitFor({ timeout: 180_000 });
    // The card can show a best-block seat before finality. Keep the card alive
    // until the fork actually finalizes this player's manual registration.
    const account = p.actor().game.address;
    await p.chain.until('finalized first sign-up for ' + account, async () => {
      const { value } = await p.chain.read('Game', 'Players', [{ type: 'Account', value: account }]);
      return (value as { registered?: boolean } | undefined)?.registered ? true : undefined;
    }, 180_000);
    // As in game 365: the player's Humanity host stops before its game host starts on the same data directory.
    await useApp(p, 'dim2');
  }));
  const head = await first.people.access.finalizedHead();
  const calls = await scanWeeklyCalls(first, players.map(p => p.actor().game.address), game.from, head.number);
  console.log('Weekly first registrations', JSON.stringify(calls));
  for (const p of players) {
    const registrations = calls.filter(c => c.account === p.actor().game.address && c.method.startsWith('Game.sign_up'));
    assert.equal(registrations.length, 1, 'first opt-in must have one finalized sign-up');
    assert.ok(registrations[0]!.events.includes('Game.SignedUp'));
  }
  await lab.attach({ game, registrations: calls });
  console.log('Weekly first game', game.index, 'draw', game.draw, 'plays at', new Date(game.playsAt).toISOString());
  const firstGame = { index: game.index, fromBlock: game.from };
  // The finalized group is read while the game is reporting, beside the play.
  let group: Array<{ type: string; value: string } | undefined> | undefined;
  const playing = new AbortController();
  const groupRead = (async () => {
    while (!group && !playing.signal.aborted) {
      const snapshot = await first.chain.read('Game', 'Game');
      const active = snapshot.value as { index: number; state: { type: string } } | undefined;
      if (active?.index === game.index && active.state.type === 'Reporting') {
        group = await Promise.all([0, 1, 2].map(slot => first.people.access.historicalStorage(
          'Game', 'IndexToPlayer', [[0, slot]], snapshot.at.hash,
        ) as Promise<{ type: string; value: string } | undefined>));
        await lab.attach({ firstGame: game.index, groupBlock: snapshot.at, players: group.slice(0, 2) });
      } else await new Promise(resolve => setTimeout(resolve, 1000));
    }
  })();
  // The lab's real-play driver, as game 365's players: each approves every co-player tile Jollity makes votable,
  // then both confirm together. No Game.report is sent by the lab.
  const together = new ConfirmTogether();
  const plays = await Promise.allSettled(players.map(async (p, n) => {
    const page = p.network.localPage(p.apps.jollity!);
    let allowAt = 0;
    try {
      return await playDim2InApp(page, undefined, first.people.signal, game.playsAt, undefined, view => {
        // A new game host asks for the camera once. The test camera answers; the screen still waits for the tap.
        if (view.startsWith('/permissions,') && view.includes('"Allow access"') && Date.now() - allowAt > 3000) {
          allowAt = Date.now();
          void page.getByRole('button', { name: 'Allow access', exact: true }).click({ timeout: 2000 }).catch(() => undefined);
        }
      }, together.join('player ' + (n + 1)), () => readReportDeadline(first.people, firstGame));
    } finally {
      await keepJollityLog(p, `jollity-player-${n + 1}-game-${game.index}.json`);
    }
  }));
  for (const [n, play] of plays.entries()) {
    if (play.status === 'rejected') { playing.abort(); throw play.reason; }
    console.log('Weekly play', n + 1, JSON.stringify({ taps: play.value.taps, roundTaps: play.value.votes.roundTaps,
      confirmTaps: play.value.votes.confirmTaps, confirmations: play.value.confirmations, confirm: play.value.confirm }));
  }
  await first.chain.until('both registered players to attend game ' + game.index, async () => {
    const scores = await Promise.all(players.map(p => first.chain.read('Score', 'Participants', [{ type: 'Account', value: p.actor().game.address }])));
    if (scores.every(s => (s.value as { last_attended_game?: number })?.last_attended_game === game.index)) return true;
    const active = (await first.chain.read('Game', 'Game')).value as { index: number } | undefined;
    assert.equal(active?.index, game.index, 'game ended without finalized attendance for both registered accounts');
    return undefined;
  }, 600_000);
  playing.abort();
  await groupRead;
  assert.ok(group, 'the finalized group must be read while the game reports');
  assert.ok(group.slice(0, 2).every(row => row?.type === 'Account'));
  assert.deepEqual(group.slice(0, 2).map(row => row!.value).sort(), players.map(p => p.actor().game.address).sort());
  assert.ok(group[2] == null, 'no third player in the game group');
  for (const p of players) {
    const account = p.actor().game.address;
    const report = await readDim2Report(first.people, firstGame, account);
    assert.ok(!isShutOut(report), 'both players must submit a game report');
    assertDim2ReportProof(report, firstGame, account);
    assert.equal(report.lastAttendedGame, game.index);
    assert.ok(report.score > 0);
    const votes = await readDim2Votes(first.people.access, report, firstGame, account);
    assertDim2Votes(votes, [{ round: '1', person: '1', notperson: '0' }]);
    await lab.attach(votes);
  }
}, { timeoutMs: 1_800_000 });

step('opening each card once enters that player in the next game and its draw', async ({ lab }) => {
  const first = players[0]!;
  await first.chain.until('first game to finish processing', async () => (await first.chain.read('Game', 'Game')).value == null ? true : undefined);
  const accounts = players.map(p => p.actor().game.address);
  const threshold = Number((await first.chain.read('Score', 'PersonhoodThreshold')).value);
  const due = await Promise.all(accounts.map(async account => {
    const { value } = await first.chain.score(account);
    assert.equal(value.last_attended_game, attendedGame);
    return value.recognition.type === 'NotRecognized' && value.score >= threshold;
  }));
  assert.ok(due.some(Boolean), 'at least one returning player must qualify for promotion');
  const game = await scheduleWithDraw(first);
  assert.equal(game.index, attendedGame + 1);
  // Each player opens Humanity once, as a fresh start of its host. Nothing is tapped in this game.
  await Promise.all(players.map(p => useApp(p, 'peopl')));
  const end = await first.chain.until('second registration window to close', async () => {
    const { value, at } = await first.chain.read('Game', 'Game');
    const current = value as { index: number; state: { type: string } } | undefined;
    return current?.index === game.index && current.state.type === 'Registration' ? undefined : at;
  }, 900_000);
  const calls = await scanWeeklyCalls(first, accounts, game.from, end.number);
  console.log('Weekly renewal calls', JSON.stringify(calls));
  await lab.attach({ game, accounts, due, calls, through: end.number });
  for (const [i, account] of accounts.entries()) {
    const mine = calls.filter(c => c.account === account);
    const signups = mine.filter(c => c.method.startsWith('Game.sign_up'));
    assert.equal(signups.length, 1, account + ' must have exactly one sign-up');
    const signup = signups[0]!;
    assert.equal(signup.method, 'Game.sign_up_with_account');
    assert.ok(signup.events.includes('Game.SignedUp') && signup.events.includes('System.ExtrinsicSuccess'));
    const promotions = mine.filter(c => c.method === 'Score.register');
    assert.equal(promotions.length, Number(due[i]));
    if (promotions.length) {
      const promotion = promotions[0]!;
      assert.ok(promotion.events.includes('System.ExtrinsicSuccess'));
      assert.ok(promotion.block < signup.block || promotion.block === signup.block && promotion.index < signup.index);
    }
    assert.deepEqual(signup.draws, [game.draw], account + ' must enter the scheduled draw on its own sign-up');
  }
}, { timeoutMs: 1_800_000 });
