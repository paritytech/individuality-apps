// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

// Scarcity after a game: the pieces a person's collectables book held are in Scarcity ("Collectibles", stash.<tld>)
// on the same phone. The game lab writes the book's item names to a file (flow-steps.ts, PREVIEWNET_POC_PIECES_OUT);
// this lab opens stash on that phone as the same person and reads its list of pieces, `ul[aria-label="Your pieces"]`,
// one button per piece, labelled "<name>, <collection> · <rarity>, found <date>" (scarcity-stash engine/plist.ts).
// Scarcity shows a credit that is not minted yet exactly as a minted piece, and one piece for several of one item: so
// this proves the pieces are shown, not that they are minted (Scarcity mints a credit 45 days after its award).
import { appendFileSync, readFileSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import { fail } from '@parity/product-lab';
import { step } from '@parity/product-lab/steps';
import { jsonEvidence } from '../shared/observations.ts';
import { judgeScarcity, scarcityNames, scarcityRenames } from './flow-rules.ts';
import { playerOf, world } from './people.ts';

/** What the game lab's book held, as it wrote it. */
type Book = { game: number; names: string[]; credits: number };

step("{actor}'s Scarcity lists the pieces her book held", async ({ lab }, name) => {
  const state = world(), who = playerOf(lab.actor(String(name))), page = await who.page();
  const file = process.env.PREVIEWNET_POC_PIECES_IN;
  if (!file) throw Error('PREVIEWNET_POC_PIECES_IN names no file: this sentence reads the book the game lab wrote (PREVIEWNET_POC_PIECES_OUT)');
  const book = JSON.parse(readFileSync(file, 'utf8')) as Book;
  // The list comes when Scarcity has read her credits, up to a minute and a half on a phone, and it fills piece by
  // piece: in games 449 and 450 the first read that found it held one piece of four and of eight. So it is read until it
  // holds her book, or until the minute and a half is up; the sizes of each read go with the evidence, to tell a list
  // that was still filling from one that stayed short.
  let labels: string[] | null = null, read = 0;
  const sizes: (number | null)[] = [];
  for (const until = Date.now() + 90_000; Date.now() < until; await delay(3_000, undefined, { signal: state.signal })) {
    read++;
    const now = await page.evaluate(() => {
      const list = document.querySelector('ul[aria-label="Your pieces"]');
      return list ? Array.from(list.querySelectorAll('button')).map(button => (button.textContent ?? '').replace(/\s+/g, ' ').trim()) : null;
    }, undefined).catch(() => null);
    sizes.push(now?.length ?? null);
    if (now) labels = now;
    if (labels && !judgeScarcity(book.names, scarcityNames(labels), true).length) break;
  }
  const shown = scarcityNames(labels ?? []), wrong = judgeScarcity(book.names, shown, labels !== null);
  // Items listed under the name Collectibles gives them (individuality-apps#262) pass, with a warning on the run.
  const renamed = scarcityRenames(book.names, shown);
  await lab.attach(jsonEvidence({ scarcity: { name: who.name, game: book.game, book: book.names, credits: book.credits, reads: read, sizes, listed: labels?.length ?? null, shown, renamed, wrong } }));
  if (renamed.length && process.env.PREVIEWNET_POC_WARNINGS_OUT) {
    appendFileSync(process.env.PREVIEWNET_POC_WARNINGS_OUT, `${who.name}'s Scarcity after game ${book.game} names ${renamed.length} of her book's items differently, as individuality-apps#262 says: ${renamed.join(', ')}\n`);
  }
  if (wrong.length) fail('screen-mismatch', `${who.name}'s Scarcity after game ${book.game}: ${wrong.join('; ')}`);
}, { timeoutMs: 180_000 });
