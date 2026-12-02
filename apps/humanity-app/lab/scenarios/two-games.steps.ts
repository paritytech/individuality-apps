// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import assert from 'node:assert/strict';
import { step } from '@parity/product-lab/steps';
import { crossAppSessions, scenario } from '../../../../lab/shared/session.ts';
import { fundNameLink } from '../../../../lab/shared/name-funding.ts';
import { thresholdPlan } from '../../../../lab/shared/chain-plan.ts';
import { gameAirdropEventIds } from '@parity/product-sdk-individuality';
import { scanWeeklyCalls } from './two-game-blocks.ts';
import { assertDim2ReportProof, isShutOut, readDim2Report } from '../../../../lab/shared/upstream/lab/steps/dim2/live-game.ts';
import { assertDim2Votes, readDim2Votes } from '../../../../lab/shared/upstream/lab/steps/dim2/finalized-votes.ts';

type Player = ReturnType<typeof scenario>;
const players: Player[] = [];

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
  assert.equal(game.index, index);
  assert.equal(game.airdrops_scheduled, 1);
  const base = await state.people.access.constant('Game', 'airdrop_event_id_base');
  assert.equal(typeof base, 'string', 'the game draw prefix must be a hex string');
  const [draw] = gameAirdropEventIds({ base: base as string, gameIndex: index, airdropsScheduled: 1 });
  return { index, from: before.number + 1, draw: draw! };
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
    await card.goto('about:blank');
    const jollity = p.network.localPage(p.apps.jollity!);
    const allow = jollity.getByRole('button', { name: 'Allow access', exact: true });
    if (await allow.isVisible()) await allow.click();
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
  console.log('Weekly first game', game.index, 'draw', game.draw);
  let lastView = '';
  let confirmedPair = false;
  await first.chain.until('both registered players to attend game ' + game.index, async () => {
    const views = await Promise.all(players.map(async p => {
      const page = p.network.localPage(p.apps.jollity!);
      const observation = await page.evaluate(() => ({
        path: location.pathname,
        decodedVideos: [...document.querySelectorAll('video')].filter(v => v.videoWidth > 0 && v.readyState >= 2).length,
        votableTiles: document.querySelectorAll('[data-tile-votable="true"]').length,
        confirmOffered: [...document.querySelectorAll('button')].some(b => b.textContent?.trim() === 'Confirm votes'),
      }));
      return observation;
    }));
    const view = JSON.stringify(views);
    if (view !== lastView) { console.log('Weekly Jollity screens', view); lastView = view; }
    const scores = await Promise.all(players.map(p => first.chain.read('Score', 'Participants', [{ type: 'Account', value: p.actor().game.address }])));
    if (scores.every(s => (s.value as { last_attended_game?: number })?.last_attended_game === game.index)) return true;
    const snapshot = await first.chain.read('Game', 'Game');
    const active = snapshot.value as { index: number; state: { type: string } } | undefined;
    assert.equal(active?.index, game.index, 'game ended without finalized attendance for both registered accounts');
    if (!confirmedPair && active?.state.type === 'Reporting') {
      const group = await Promise.all([0, 1, 2].map(slot => first.people.access.historicalStorage(
        'Game', 'IndexToPlayer', [[0, slot]], snapshot.at.hash,
      ) as Promise<{ type: string; value: string } | undefined>));
      assert.ok(group.slice(0, 2).every(row => row?.type === 'Account'));
      assert.deepEqual(group.slice(0, 2).map(row => row!.value).sort(), players.map(p => p.actor().game.address).sort());
      assert.ok(group[2] == null, 'no third player in the game group');
      confirmedPair = true;
      await lab.attach({ firstGame: game.index, groupBlock: snapshot.at, players: group.slice(0, 2) });
    }
    return undefined;
  }, 1_200_000);
  assert.ok(confirmedPair, 'the finalized group must contain the two registered players');
  const firstGame = { index: game.index, fromBlock: game.from };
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
  await Promise.all(players.map(p => p.actor().view.reload()));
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
