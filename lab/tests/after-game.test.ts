// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import { describe, expect, it } from 'vitest';
import { coverDrag, goOnAfterGame, type AfterGameView } from '../previewnet-poc/after-game.ts';

describe("the drag that closes the collectables' book", () => {
  // The book as a phone showed it (Paseo game 376, 27 November 2026): its right page at 206,652, 171 wide, on a 412 x 820 page.
  const book = { left: 206, top: 652.16, width: 171 }, screen = { width: 412, height: 820 };

  it('takes the open cover left of the spine and lets go past the right page, inside the screen', () => {
    const { from, to, y } = coverDrag(book, screen);
    expect(from).toBeGreaterThan(book.left - book.width);
    expect(from).toBeLessThan(book.left);
    // Jollity shuts the cover by itself from 0.7 closed: the finger is past the spine by more than cos(0.7 π) of a page.
    expect(to - book.left).toBeGreaterThan(0.59 * book.width);
    expect(to).toBeLessThanOrEqual(screen.width - 4);
    expect(y).toBeGreaterThan(book.top);
    expect(y).toBeLessThanOrEqual(screen.height - 24);
  });

  it('stays on a narrow screen', () => {
    const { from, to } = coverDrag({ left: 160, top: 500, width: 171 }, { width: 320, height: 640 });
    expect(from).toBeGreaterThanOrEqual(4);
    expect(to).toBe(316);
  });
});

describe('the way on after a game, on a page that is gone', () => {
  // A CI runner's emulator after Paseo game 380 (28 November 2026): the webview stopped answering as the draw opened.
  it('ends with the page unreadable, so that the step can fail instead of passing on nothing', async () => {
    const gone = { evaluate: () => Promise.reject(Error('PageReplacedError: Runtime.evaluate: the WebView connection is not open')) };
    const went = await goOnAfterGame(gone as never, { waitMs: 50, signal: new AbortController().signal });
    expect(went).toMatchObject({ coin: 'not-asked', hold: 'not-offered', book: 'not-shown', trail: [] });
    expect('unreadable' in went.last && went.last.unreadable).toContain('the WebView connection is not open');
    expect(went.ended).toContain('the page could not be read');
  });
});

describe('the way on after a game, with the book kept open', () => {
  // A page as Jollity's collectables screen behaves (collectables-screen.ts C7, C8): the bubble counts and opens, the
  // book comes up with two pieces in the screen's list, and two more claims come while it lies open.
  const collectables = (over: Partial<AfterGameView>): AfterGameView => ({ path: '/collectables?game=383', width: 412, height: 820, text: '', draw: null, book: null, collectables: 'waiting', pieces: 0, found: null, ...over });
  const open = { shut: false, hidden: false, left: 206, top: 652, width: 171 };
  function phone() {
    let looks = 0, booked = 0, shut = false;
    const sent: string[] = [];
    return {
      sent,
      evaluate: async (_script: unknown, arg?: unknown) => {
        if (typeof arg === 'string') return true;
        if (arg && typeof arg === 'object') { const event = arg as { type: string; onto?: string }; sent.push(event.type); if (event.type === 'pointerup' && event.onto === '.pocket-book') shut = true; return 'div'; }
        looks++;
        if (looks === 1) return collectables({ pieces: 1, found: 1 });
        if (looks === 2) return collectables({ pieces: 2, found: 2 });
        booked++;
        return collectables({ collectables: 'book', book: { ...open, shut }, pieces: booked <= 4 ? 2 : 4 });
      },
    };
  }

  it('reads the screen\'s list while the book lies open and takes the cover only then', async () => {
    const page = phone();
    const went = await goOnAfterGame(page as never, { waitMs: 60_000, bookOpenMs: 600, signal: new AbortController().signal });
    expect(went).toMatchObject({ book: 'closed', found: 2, piecesAtOpen: 2, pieces: 4, ended: 'the book is shut' });
    expect(went.bookOpenMs).toBeGreaterThanOrEqual(480);
    const told = went.trail.map(entry => entry.did);
    expect(told).toContain('the line under the bubble says "Found 1"');
    expect(told).toContain('the line under the bubble says "Found 2"');
    expect(told).toContain('the screen holds 2 pieces as the book lies open');
    expect(told.some(line => /^the screen holds 4 pieces after \d+ s with the book open$/.test(line))).toBe(true);
    expect(told.some(line => /^kept the book open \d+ s: 2 pieces at first, 4 pieces at the end$/.test(line))).toBe(true);
    // No finger on the page before the wait is over: the first pointer event is the cover's.
    expect(told.findIndex(line => line.startsWith('kept the book open'))).toBeLessThan(told.findIndex(line => line.startsWith('dragged the cover')));
    expect(page.sent[0]).toBe('pointerdown');
    // The list's last read is the one as the cover is taken: after the wait, before the drag.
    const kept = went.trail.find(entry => entry.did.startsWith('kept the book open'))!.at, dragged = went.trail.find(entry => entry.did.startsWith('dragged the cover'))!.at;
    expect(went.piecesAt! >= kept && went.piecesAt! <= dragged).toBe(true);
  }, 20_000);

  it('takes the cover at once when it is not asked to keep the book open', async () => {
    const page = phone();
    const went = await goOnAfterGame(page as never, { waitMs: 60_000, signal: new AbortController().signal });
    expect(went).toMatchObject({ book: 'closed', found: 2, piecesAtOpen: 2, pieces: 2, bookOpenMs: 0 });
    expect(went.trail.some(entry => entry.did.startsWith('kept the book open'))).toBe(false);
  }, 20_000);
});

