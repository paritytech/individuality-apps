// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

// Humanity (peopl.<tld>) on a phone, opened as the person the phone holds (lab.paseo-humanity.config.ts). On a host
// with Pocket, Humanity's page hides its own card: the host draws the card in its Pocket from the worker, which the
// lab cannot read, and the page opens beneath it (apps/humanity-app MemberHomeScreen). What the page still shows is
// read here: the home's card state, the line under the card, the next game, the story, the attendance row.
// Humanity's page names no game account where the card is hidden, so the game account comes from outside:
// PREVIEWNET_POC_GAME_ACCOUNT, the one her Jollity shows.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { step } from '@parity/product-lab/steps';
import type { PapiChainAccess } from '@parity/product-lab/chain-papi';
import { fail } from '@parity/product-lab';
import { attendanceView, jsonEvidence, nextGame } from '../shared/observations.ts';
import { standingLabel, type Participant } from './rules.ts';
import { judgeHumanityPage, type HumanityChain, type HumanityView } from './flow-rules.ts';
import { paseoChains, readStanding } from './paseo-facts.ts';
import { playerOf, world } from './people.ts';

const read = async (access: PapiChainAccess, pallet: string, item: string, keys: unknown[], hash: string) =>
  access.historicalStorage(pallet, item, keys, hash, { orDefault: true });
const player = (account: string) => [{ type: 'Account', value: account }];
const plain = (value: unknown) => JSON.parse(JSON.stringify(value ?? null, (_, v) => typeof v === 'bigint' ? v.toString() : v));

/** Her game account: Humanity's page does not show it on a phone. */
export function gameAccount(): string {
  const account = process.env.PREVIEWNET_POC_GAME_ACCOUNT?.trim();
  if (!account || !/^[1-9A-HJ-NP-Za-km-z]{47,48}$/.test(account)) throw Error('PREVIEWNET_POC_GAME_ACCOUNT names no game account: Humanity\'s page on a phone does not show it, so the run passes the one her Jollity shows');
  return account;
}

/** Everything Humanity's page shows that a check could hold against the chain, in one read. */
async function humanityPage(page: Awaited<ReturnType<ReturnType<typeof playerOf>['page']>>) {
  return page.evaluate(() => {
    const visible = (element: Element) => element.getClientRects().length > 0;
    const text = (element: Element | null, most = 400) => (element?.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, most);
    const home = document.querySelector('[data-testid="humanity-home"]');
    return {
      href: location.href, title: document.title,
      home: home ? { visible: visible(home), data: Object.fromEntries(Array.from(home.attributes).filter(a => a.name.startsWith('data-')).map(a => [a.name, a.value])) } : null,
      testIds: Array.from(document.querySelectorAll('[data-testid]')).map(element => ({ id: element.getAttribute('data-testid'), visible: visible(element), text: text(element, 160),
        data: Object.fromEntries(Array.from(element.attributes).filter(a => a.name.startsWith('data-') && a.name !== 'data-testid').map(a => [a.name, a.value])) })),
      sections: Array.from(document.querySelectorAll('section')).map(section => ({ label: section.getAttribute('aria-label'), className: section.className, visible: visible(section), text: text(section) })),
      buttons: Array.from(document.querySelectorAll('button')).filter(visible).map(button => button.getAttribute('aria-label') ?? text(button, 80)),
      body: text(document.body, 2000),
    };
  }, undefined);
}

/**
 * A probe, not a check: what Humanity's page shows on a phone, beside what the People chain holds for her game account
 * at one finalized block. The checks of the phone scenario are written from what this shows.
 */
step("the lab reads {actor}'s Humanity page beside the chain", async ({ lab }, name) => {
  const state = world(), who = playerOf(lab.actor(String(name))), page = await who.page(), account = gameAccount();
  // A phone's page has no waitForFunction (product-lab 0.7.0 on Android, 2 Dec 2026): it is asked every two seconds.
  for (const until = Date.now() + 120_000; Date.now() < until; await delay(2_000, undefined, { signal: state.signal })) {
    if (await page.evaluate(() => document.querySelector('[data-testid="humanity-home"]') !== null, undefined).catch(() => false)) break;
  }
  const shown = await humanityPage(page).catch(error => ({ unreadable: String(error).slice(0, 300) }));
  const head = await state.people.finalizedHead();
  const [participant, row] = await Promise.all([
    read(state.people, 'Score', 'Participants', player(account), head.hash) as Promise<Participant | undefined>,
    read(state.people, 'Game', 'Players', player(account), head.hash),
  ]);
  const png = await who.screenshot(), shots = join(state.directory, 'screens');
  if (png) { mkdirSync(shots, { recursive: true }); writeFileSync(join(shots, `humanity-probe-${who.name}.png`), png); }
  await lab.attach(jsonEvidence({ humanityProbe: {
    name: who.name, account, at: head, page: shown,
    nextGame: await nextGame(page).catch(error => ({ unreadable: String(error).slice(0, 200) })),
    attendance: await attendanceView(page).catch(error => ({ unreadable: String(error).slice(0, 200) })),
    chain: { participant: plain(participant), standing: standingLabel(participant) ?? 'Person', gamePlayersRow: plain(row) },
    screenshot: png ? join(shots, `humanity-probe-${who.name}.png`) : null,
  } }));
  if (!('home' in shown) || !shown.home) throw Error(`${who.name}'s Humanity page shows no home ("humanity-home") within two minutes: ${'body' in shown ? shown.body.slice(0, 300) : JSON.stringify(shown)}`);
}, { timeoutMs: 240_000 });

type Page = Awaited<ReturnType<ReturnType<typeof playerOf>['page']>>;
type Game = { index: number; game_date: number; state: { type: string } };

/** What a check holds against the chain: the home's card state, the line under the card, the next-game block. */
async function humanityView(page: Page): Promise<HumanityView> {
  const shown = await page.evaluate(() => ({
    cardState: document.querySelector('[data-testid="humanity-home"]')?.getAttribute('data-card-state') ?? null,
    notice: (document.querySelector('[data-testid="home-notice"]')?.textContent ?? '').replace(/\s+/g, ' ').trim() || null,
  }), undefined);
  const block = await nextGame(page).catch(() => undefined);
  return { ...shown, nextGame: block ? { mode: block.mode, value: block.value } : null };
}

/** Her personhood state (the SDK's, as Humanity reads it), the game on chain at the same block, and her row in it. */
async function humanityChain(page: Page, account: string): Promise<HumanityChain & { at: number }> {
  const state = world(), chains = paseoChains(state.people.client);
  try {
    const head = await state.people.finalizedHead();
    const [standing, game, row] = await Promise.all([
      readStanding(chains, account),
      read(state.people, 'Game', 'Game', [], head.hash) as Promise<Game | undefined>,
      read(state.people, 'Game', 'Players', player(account), head.hash) as Promise<{ registered?: boolean } | undefined>,
    ]);
    // The game's time on the phone's own clock, which is the clock Humanity writes it in.
    const clock = game ? await page.evaluate((ms: number) => { const date = new Date(ms); return { hours: date.getHours(), minutes: date.getMinutes() }; }, game.game_date * 1000) : null;
    return { at: head.number, state: standing.state, registered: row?.registered === true,
      game: game && clock ? { index: game.index, state: game.state.type, ...clock } : null };
  } finally { chains.close(); }
}

/**
 * Humanity's page shows what the chain holds for her: her card state, a line under the card, and the next game as the
 * chain has it (Register, or Registered once she is). Read again for up to a minute and a half, as the page catches up
 * with a block the lab has already read; what is wrong after that is the outcome.
 */
step("{actor}'s Humanity page shows her standing on chain", async ({ lab }, name) => {
  const state = world(), who = playerOf(lab.actor(String(name))), page = await who.page(), account = gameAccount();
  let view: HumanityView | null = null, chain: Awaited<ReturnType<typeof humanityChain>> | null = null, wrong: string[] = ['not read'], reads = 0;
  for (const until = Date.now() + 90_000; ; await delay(3_000, undefined, { signal: state.signal })) {
    reads++;
    view = await humanityView(page).catch(() => null);
    chain = await humanityChain(page, account);
    wrong = view ? judgeHumanityPage(view, chain) : ['Humanity\'s page could not be read'];
    if (!wrong.length || Date.now() >= until) break;
  }
  const png = await who.screenshot(), shots = join(state.directory, 'screens'), file = join(shots, `humanity-${who.name}-${Date.now()}.png`);
  if (png) { mkdirSync(shots, { recursive: true }); writeFileSync(file, png); }
  await lab.attach(jsonEvidence({ humanity: { name: who.name, account, reads, view, chain, wrong, screenshot: png ? file : null } }));
  if (wrong.length) fail('screen-mismatch', `${who.name}'s Humanity page against the chain (block ${chain?.at}): ${wrong.join('; ')}`);
}, { timeoutMs: 180_000 });

/**
 * She signs up for the next game in Humanity on her phone: Register on its next-game block, which signs her Jollity
 * game account up through the host (peopl.paseo and dim2.paseo grant each other their context). One tap, as a person
 * gives it, then the chain is the proof: Game.Players has her registered within five minutes, and the block says so.
 */
step('{actor} registers for the game in Humanity on her phone', async ({ lab }, name) => {
  const state = world(), who = playerOf(lab.actor(String(name))), page = await who.page(), account = gameAccount();
  const registered = async () => {
    const head = await state.people.finalizedHead();
    const row = await read(state.people, 'Game', 'Players', player(account), head.hash) as { registered?: boolean } | undefined;
    return row?.registered ? { at: head.number, row: plain(row) } : undefined;
  };
  if (await registered()) throw Error(`${who.name} is already registered for this game: the scenario needs a game she has not signed up for`);
  let block = await nextGame(page).catch(() => undefined);
  for (const until = Date.now() + 120_000; block?.mode !== 'registration-open' && Date.now() < until; ) {
    await delay(2_000, undefined, { signal: state.signal }); block = await nextGame(page).catch(() => undefined);
  }
  await lab.attach(jsonEvidence({ humanityBlockBefore: block ?? null }));
  if (block?.mode !== 'registration-open') fail('screen-mismatch', `Humanity does not offer Register: ${JSON.stringify(block ?? null)}`);
  const tappedAt = new Date().toISOString();
  // One tap. A tap that threw may still have reached the page, so it is never repeated: the chain says what it did.
  const tap = await page.getByRole('button', { name: 'Register', exact: true }).click({ timeout: 10_000 }).then(() => 'tapped', error => `threw: ${String(error).slice(0, 200)}`);
  let landed: Awaited<ReturnType<typeof registered>>;
  for (const until = Date.now() + 300_000; !(landed = await registered()) && Date.now() < until; ) await delay(3_000, undefined, { signal: state.signal });
  const afterTap = await nextGame(page).catch(() => undefined);
  await lab.attach(jsonEvidence({ humanitySignUp: { name: who.name, account, tappedAt, tap, landed: landed ?? null, block: afterTap ?? null } }));
  if (!landed) fail('not-on-chain', `${who.name}'s sign-up from Humanity is not on chain five minutes after the tap (${tap}); the block shows ${JSON.stringify(afterTap ?? null)}`);
  // The landed sign-up turns the block to "Registered".
  let shown = afterTap;
  for (const until = Date.now() + 120_000; shown?.mode !== 'confirmed' && Date.now() < until; ) { await delay(2_000, undefined, { signal: state.signal }); shown = await nextGame(page).catch(() => undefined); }
  await lab.attach(jsonEvidence({ humanityBlockAfter: shown ?? null }));
  if (shown?.mode !== 'confirmed') fail('screen-mismatch', `${who.name} is registered on chain (block ${landed.at}), but Humanity does not say so: ${JSON.stringify(shown ?? null)}`);
}, { timeoutMs: 600_000 });
