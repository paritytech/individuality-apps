// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

// Scarcity after a game: the pieces a person's collectables book held are in Scarcity ("Collectibles", stash.<tld>)
// on the same phone. The game lab writes the book's item names to a file (flow-steps.ts, PREVIEWNET_POC_PIECES_OUT);
// this lab opens stash on that phone as the same person and reads its list of pieces, `ul[aria-label="Your pieces"]`,
// one button per piece, labelled "<name>, <collection> · <rarity>, found <date>" (scarcity-stash engine/plist.ts).
// Scarcity shows a credit that is not minted yet exactly as a minted piece, and one piece for several of one item: so
// this proves the pieces are shown, not that they are minted (Scarcity mints a credit 45 days after its award).
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fail } from '@parity/product-lab';
import { step } from '@parity/product-lab/steps';
import { jsonEvidence } from '../shared/observations.ts';
import { judgeScarcity, scarcityNames } from './flow-rules.ts';
import { playerOf, world } from './people.ts';

/** What the game lab's book held, as it wrote it. */
type Book = { game: number; names: string[]; credits: number };

step("{actor}'s Scarcity lists the pieces her book held", async ({ lab }, name) => {
  const state = world(), who = playerOf(lab.actor(String(name))), page = await who.page();
  const file = process.env.PREVIEWNET_POC_PIECES_IN;
  if (!file) throw Error('PREVIEWNET_POC_PIECES_IN names no file: this sentence reads the book the game lab wrote (PREVIEWNET_POC_PIECES_OUT)');
  const book = JSON.parse(readFileSync(file, 'utf8')) as Book;
  // The list comes when Scarcity has read her credits: up to a minute and a half on a phone (game 390), and in game 393
  // (nine new credits) not within that, for a reason its evidence did not keep. A read that throws is kept apart from
  // a page without the list: the first is the lab losing the page, the second is what Scarcity shows.
  const waitMs = Number(process.env.PREVIEWNET_POC_SCARCITY_WAIT_SECONDS ?? 180) * 1000;
  let labels: string[] | null = null, read = 0, thrown = 0, lastError: string | null = null, firstList: number | null = null;
  const started = Date.now();
  // Scarcity at times does not start on a phone: its page stays empty, with no title and no text (emulator, 2 Dec
  // 2026, two of three openings). A person closes and opens it again; the lab does so once, after 30 s of an empty
  // page, and says so in the evidence. A second empty start is the outcome.
  // `loadedOnce`: a read found anything on the page at all; a page that never held anything is the app's doing.
  let blankSince: number | null = null, reopened: { afterMs: number; result: string } | null = null, loadedOnce = false;
  const reopen = (page as unknown as { reload?: () => Promise<void> }).reload?.bind(page);
  for (const until = Date.now() + waitMs; Date.now() < until; await delay(3_000, undefined, { signal: state.signal })) {
    read++;
    const seen = await page.evaluate(() => {
      const list = document.querySelector('ul[aria-label="Your pieces"]');
      return { read: true, blank: !document.title && !(document.body?.textContent ?? '').trim(),
        labels: list ? Array.from(list.querySelectorAll('button')).map(button => (button.textContent ?? '').replace(/\s+/g, ' ').trim()) : null };
    }, undefined).catch(error => { thrown++; lastError = String(error).slice(0, 300); return { read: false, blank: false, labels: null }; });
    labels = seen.labels;
    if (seen.read && !seen.blank) loadedOnce = true;
    blankSince = seen.blank ? (blankSince ?? Date.now()) : null;
    if (blankSince !== null && Date.now() - blankSince >= 30_000 && !reopened && reopen) {
      reopened = { afterMs: Date.now() - started, result: await reopen().then(() => 'reopened', error => `threw: ${String(error).slice(0, 200)}`) };
      blankSince = null;
      continue;
    }
    // Scarcity shows the list it kept on the device first and reads the chain after (2 Dec 2026: yesterday's 36
    // pieces at once, 0.3 s into the step): the check waits for the book's names, not for any list.
    if (labels && firstList === null) firstList = Date.now() - started;
    if (labels && judgeScarcity(book.names, scarcityNames(labels), true).length === 0) break;
  }
  const shown = scarcityNames(labels ?? []), wrong = judgeScarcity(book.names, shown, labels !== null);
  // What Scarcity showed instead, when the check fails: its words, its headings and buttons, and a picture.
  const instead = wrong.length ? await page.evaluate(() => {
    const visible = (element: Element) => element.getClientRects().length > 0;
    const text = (element: Element | null, most: number) => (element?.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, most);
    return { href: location.href, title: document.title, readyState: document.readyState, body: text(document.body, 1500),
      labelled: Array.from(document.querySelectorAll('[aria-label]')).filter(visible).map(element => `${element.tagName.toLowerCase()} ${element.getAttribute('aria-label')}`).slice(0, 40),
      buttons: Array.from(document.querySelectorAll('button')).filter(visible).map(button => button.getAttribute('aria-label') ?? text(button, 60)).slice(0, 30) };
  }, undefined).catch(error => ({ unreadable: String(error).slice(0, 300) })) : null;
  let picture: string | null = null;
  if (wrong.length) {
    const png = await who.screenshot(), shots = join(state.directory, 'screens');
    if (png) { mkdirSync(shots, { recursive: true }); picture = join(shots, `scarcity-${who.name}-${book.game}.png`); writeFileSync(picture, png); }
  }
  await lab.attach(jsonEvidence({ scarcity: { name: who.name, game: book.game, book: book.names, credits: book.credits, reads: read, readsThatThrew: thrown, lastError, firstListAfterMs: firstList, tookMs: Date.now() - started, reopened, loadedOnce, listed: labels?.length ?? null, shown, wrong, instead, picture } }));
  // A page that never held anything is the app's doing, not Scarcity's (2 Dec 2026: the Android app served
  // https://stash.paseo/ as an empty document, status 200, no scripts, and served it again on a reopen). Its own outcome,
  // so that the report points at the app and not at the pieces.
  if (wrong.length && !loadedOnce && thrown < read) fail('product-empty', `${who.name}'s Polkadot app served Scarcity's page empty (no title, no text, no scripts) for ${Math.round((Date.now() - started) / 1000)} s${reopened ? ', also after opening it again' : ''}: Scarcity never started, so whether it lists her book's ${book.names.length} item(s) from game ${book.game} is not known`);
  if (wrong.length) fail('screen-mismatch', `${who.name}'s Scarcity after game ${book.game}: ${wrong.join('; ')}${thrown ? ` (${thrown} of ${read} reads threw: ${lastError})` : ''}`);
}, { timeoutMs: 300_000 });
