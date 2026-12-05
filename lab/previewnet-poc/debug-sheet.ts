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
