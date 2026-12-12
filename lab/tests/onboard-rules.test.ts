// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import { describe, expect, it } from 'vitest';
import { AFTER_RESTART_MS, FIRST_TRY_MS, ONBOARDING_CAP_MS, STALL_MS, deadlineAfterRestart, loggedTexts, phraseMove, phraseShown, stallAction, withoutPhrase } from '../previewnet-poc/onboard-rules.ts';

const MIN = 60_000;
// Game 407's def7fdc run: started 13:27:58, claimed at 13:29:2x, "Creating new account" from about 13:29:40 on.
const started = 0, stuckFrom = 1.7 * MIN;

describe('a stalled onboarding gets one restart', () => {
  it('restarts the app once the same screen has stood three minutes after the claim', () => {
    expect(stallAction({ claimed: true, restarted: false, sameScreenSinceMs: stuckFrom, startedMs: started, nowMs: stuckFrom + STALL_MS })).toBe('restart');
  });

  it('waits while the screen is younger than three minutes (control)', () => {
    expect(stallAction({ claimed: true, restarted: false, sameScreenSinceMs: stuckFrom, startedMs: started, nowMs: stuckFrom + STALL_MS - 1 })).toBe('wait');
  });

  it('never restarts before the claim: a slow first screen is the network or the queue', () => {
    expect(stallAction({ claimed: false, restarted: false, sameScreenSinceMs: 0, startedMs: started, nowMs: 7 * MIN })).toBe('wait');
  });

  it('restarts only once', () => {
    expect(stallAction({ claimed: true, restarted: true, sameScreenSinceMs: stuckFrom, startedMs: started, nowMs: 9 * MIN })).toBe('wait');
  });

  it('does not restart when less than a minute is left under the cap', () => {
    expect(stallAction({ claimed: true, restarted: false, sameScreenSinceMs: 7 * MIN, startedMs: started, nowMs: ONBOARDING_CAP_MS - 30_000 })).toBe('wait');
  });

  it('gives four more minutes after the restart, never past twelve in all', () => {
    // game 407: a restart at 4.7 minutes ends the onboarding by 8.7 at the latest
    expect(deadlineAfterRestart(FIRST_TRY_MS, started, 4.7 * MIN)).toBe(FIRST_TRY_MS + 0.7 * MIN);
    expect(deadlineAfterRestart(FIRST_TRY_MS, started, 10 * MIN)).toBe(ONBOARDING_CAP_MS);
    // never shortens the first try's deadline
    expect(deadlineAfterRestart(FIRST_TRY_MS, started, 2 * MIN)).toBe(FIRST_TRY_MS);
    expect(AFTER_RESTART_MS).toBe(4 * MIN);
  });
});

// The screens of the nightly of 9 December 2026 (build 1098) as the emulator's tree gave them on 10 December, with
// made-up words: a real phrase never goes into a test.
const PHRASE = ['apple', 'brick', 'cloud', 'delta', 'ember', 'fable', 'glass', 'harbor', 'ivory', 'jungle', 'kettle', 'lemon'];
const header = ['Recovery phrase'];
const shownScreen = [...header, 'Your 12 words', 'On paper, in this order, they bring your wallet back. Anyone with these words has full access to it.',
  ...PHRASE.map((word, index) => `${index + 1} ${word}`), "I've written them down"];
/** The check with `placed` in the slots, in that order, and the rest of the words below them. */
const checkScreen = (placed: string[]) => [...header, placed.length === 12 ? 'Check the order' : 'Which word comes first?', `${placed.length} of 12 placed`,
  ...Array.from({ length: 12 }, (_, index) => `${index + 1} ${placed[index] ?? ''}`), 'Tapping a placed word puts it back.',
  ...PHRASE.filter(word => !placed.includes(word)), `${12 - placed.length} words to go`];

describe('the recovery phrase', () => {
  it('reads the 12 words in their order from the screen that shows them', () => {
    expect(phraseShown(shownScreen)).toEqual(PHRASE);
  });

  it('reads them under the title of the nightly of 11 December too, and keeps them out of the log there', () => {
    // 39b916f renamed "Your 12 words" to "Write these words down"; the toolbar's "Recovery phrase" stayed
    const renamed = shownScreen.map(text => text === 'Your 12 words' ? 'Write these words down' : text);
    expect(phraseShown(renamed)).toEqual(PHRASE);
    const logged = loggedTexts(renamed).join(' | ');
    for (const word of PHRASE) expect(logged).not.toContain(word);
  });

  it('reads no phrase from the check, whose filled slots look the same (control)', () => {
    expect(phraseShown(checkScreen(PHRASE))).toBeUndefined();
    expect(phraseShown(shownScreen.filter(text => text !== '7 glass'))).toBeUndefined();
  });

  it('places the next word of the phrase', () => {
    expect(phraseMove(checkScreen([]), PHRASE)).toEqual({ kind: 'place', word: 'apple' });
    expect(phraseMove(checkScreen(PHRASE.slice(0, 9)), PHRASE)).toEqual({ kind: 'place', word: 'jungle' });
  });

  it('puts back the last word first when a tap landed on the wrong one', () => {
    // 10 December: the third tap hit the eleventh word while the words below were still moving
    const placed = ['apple', 'brick', 'kettle', 'delta', 'ember'];
    expect(phraseMove(checkScreen(placed), PHRASE)).toEqual({ kind: 'put back', slot: 5 });
    expect(phraseMove(checkScreen(placed.slice(0, 3)), PHRASE)).toEqual({ kind: 'put back', slot: 3 });
    expect(phraseMove(checkScreen(placed.slice(0, 2)), PHRASE)).toEqual({ kind: 'place', word: 'cloud' });
  });

  it('is done with all twelve in order, and not with twelve out of order (control)', () => {
    expect(phraseMove(checkScreen(PHRASE), PHRASE)).toEqual({ kind: 'done' });
    const swapped = [...PHRASE.slice(0, 10), 'lemon', 'kettle'];
    expect(phraseMove(checkScreen(swapped), PHRASE)).toEqual({ kind: 'put back', slot: 12 });
  });

  it('says so when the slots are not all on the screen', () => {
    expect(phraseMove(checkScreen([]).filter(text => text !== '12 '), PHRASE)).toEqual({ kind: 'unreadable' });
  });

  it('keeps every word of the phrase out of the log, on both screens', () => {
    const logged = [...loggedTexts(shownScreen), ...loggedTexts(checkScreen(PHRASE.slice(0, 4)))].join(' | ');
    for (const word of PHRASE) expect(logged).not.toContain(word);
    expect(logged).toContain('Your 12 words');
    expect(logged).toContain('4 of 12 placed');
  });

  it('logs other screens as they are (control)', () => {
    const username = ['Welcome to Polkadot', 'Pick a username', 'jolcipbklek', '01', "It's yours!"];
    expect(loggedTexts(username)).toEqual(username);
  });

  it('blanks her words in any line the onboarding prints once it holds them, whatever their case', () => {
    const line = withoutPhrase('the app has shown the same screen (Recovery phrase | 3 cloud | Kettle) for 3 minutes', PHRASE);
    for (const word of PHRASE) expect(line.toLowerCase()).not.toContain(word);
    expect(line).toContain('the app has shown the same screen');
    // a word that only holds one of hers is left alone (control)
    expect(withoutPhrase('applesauce and cloudy', PHRASE)).toBe('applesauce and cloudy');
  });
});
