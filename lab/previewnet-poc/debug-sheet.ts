// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

// Jollity's own debug log, read from its debug sheet: a module of its own so that the sign-up step (steps.ts) and the
// play step (play-steps.ts) can both read it without one step file loading the other's sentences.
import { setTimeout as delay } from 'node:timers/promises';
import type { BrowserPage } from '@parity/product-lab/ports/browser';

/**
 * Jollity's own debug log, read from its debug sheet as a person can open it (Ctrl+D, or five taps at the top on a
 * phone): why the app did or did not go into a game, or why a sign-up went nowhere, is said there and nowhere on
 * screen. A phone's page keeps no console for the lab, so on a phone this is the only word from Jollity itself. The
 * sheet holds the last 250 entries. It is closed again: the play loop refuses to tap under it.
 */
export async function debugLog(page: Pick<BrowserPage, 'evaluate'>) {
  try {
    await page.evaluate(() => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'd', ctrlKey: true, bubbles: true })); }, undefined);
    await delay(1_500);
    // One line per entry: its time, tag and message, and the start of its data. The sheet draws each entry as a row
    // of three spans over an optional <pre>.
    const lines = await page.evaluate(() => {
      const sheet = document.querySelector<HTMLElement>('[role="dialog"][aria-label="Debug logs"]');
      if (!sheet) return null;
      const out: string[] = [];
      for (const row of Array.from(sheet.querySelectorAll('div'))) {
        const spans = row.querySelectorAll(':scope > div > span');
        if (spans.length < 3) continue;
        const data = row.querySelector(':scope > pre')?.textContent?.replace(/\s+/g, ' ').slice(0, 280) ?? '';
        out.push(`${spans[0]!.textContent} ${spans[1]!.textContent} ${spans[2]!.textContent} ${data}`.trim());
      }
      return out;
    }, undefined);
    await page.evaluate(() => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); }, undefined);
    if (!lines) return ['the debug sheet did not open'];
    return lines.slice(-250);
  } catch (error) { return [`unreadable: ${String(error).slice(0, 200)}`]; }
}

/**
 * A phone step's body, and after it, passed or failed, Jollity's debug log as it then stands, attached to the step.
 * The sheet keeps only its last 250 entries, so each phone step keeps its own (game 408, 7 Dec 2026: the iOS book
 * said "Finding your collectables" for 62 minutes and the run kept no word from Jollity after the game). It is read
 * once the body is done with the page, since the sheet lies over it. The body's error stays the step's: a log that
 * cannot be read or attached is never thrown in its place.
 */
export async function keepingDebugLog<T>(attach: (evidence: unknown) => unknown, page: Pick<BrowserPage, 'evaluate'>, body: () => Promise<T>,
  read: (page: Pick<BrowserPage, 'evaluate'>) => Promise<string[]> = debugLog): Promise<T> {
  try {
    return await body();
  } finally {
    try {
      const lines = await read(page);
      await attach({ debugLog: { when: 'the end of the step', entries: lines.length, lines } });
    } catch { /* evidence only: the step's outcome is the body's */ }
  }
}
