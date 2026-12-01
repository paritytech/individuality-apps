// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

// Scarcity after a game: the pieces a person's collectables book held are in Scarcity ("Collectibles", stash.<tld>)
// on the same phone. The game lab writes the book's item names to a file (flow-steps.ts, PREVIEWNET_POC_PIECES_OUT);
// this lab opens stash on that phone as the same person and reads its list of pieces, `ul[aria-label="Your pieces"]`,
// one button per piece, labelled "<name>, <collection> · <rarity>, found <date>" (scarcity-stash engine/plist.ts).
// Scarcity shows a credit that is not minted yet exactly as a minted piece, and one piece for several of one item: so
// this proves the pieces are shown, not that they are minted (Scarcity mints a credit 45 days after its award).
import { readFileSync } from 'node:fs';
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
  // The list comes when Scarcity has read her credits: up to a minute and a half on a phone.
  let labels: string[] | null = null, read = 0;
  for (const until = Date.now() + 90_000; Date.now() < until; await delay(3_000, undefined, { signal: state.signal })) {
    read++;
    labels = await page.evaluate(() => {
      const list = document.querySelector('ul[aria-label="Your pieces"]');
      return list ? Array.from(list.querySelectorAll('button')).map(button => (button.textContent ?? '').replace(/\s+/g, ' ').trim()) : null;
    }, undefined).catch(() => null);
    if (labels && (labels.length > 0 || book.names.length === 0)) break;
  }
  const shown = scarcityNames(labels ?? []), wrong = judgeScarcity(book.names, shown, labels !== null);
  await lab.attach(jsonEvidence({ scarcity: { name: who.name, game: book.game, book: book.names, credits: book.credits, reads: read, listed: labels?.length ?? null, shown, wrong } }));
  if (wrong.length) fail('screen-mismatch', `${who.name}'s Scarcity after game ${book.game}: ${wrong.join('; ')}`);
}, { timeoutMs: 180_000 });
