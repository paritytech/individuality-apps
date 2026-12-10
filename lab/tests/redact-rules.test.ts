// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import { describe, expect, it } from 'vitest';
import { keptAccounts, phraseHash, phraseStretches, redactText } from '../previewnet-poc/ci/redact-rules.ts';

// Accounts of the iOS group in Paseo game 388: the GitHub bot (its own) and a co-player.
const OWN = '5FpYsjuwLXcHya47uLHT2CE6jKTZS2YQJscB8D13rnUT7WYA', OTHER = '5EPbBwJhY4AccuDK2fMzSJm1Re24HDHb1FSdQeQnRTZNKSv2';
const alias = (account: string) => `player-${account.slice(1, 5)}`;
const b64 = (text: string) => Buffer.from(text, 'utf8').toString('base64');

describe("a bot run's files before they are uploaded", () => {
  it("finds the bot's own account where the lab names its person, inside an attachment too", () => {
    const attachment = b64(JSON.stringify({ players: [{ name: 'Pat', account: OWN }] }));
    expect([...keptAccounts([`{"data":"${attachment}"}`])]).toEqual([OWN]);
    expect([...keptAccounts([`{"evidence":"{\\"name\\":\\"Pat\\",\\"account\\":\\"${OWN}\\"}"}`])]).toEqual([OWN]);
  });
  it("replaces another player's account and keeps the bot's own, in plain text", () => {
    const { text, count } = redactText(`tiles=${OTHER}:pending/votable=false,${OWN}:pending`, new Set([OWN]), alias);
    expect(text).toBe(`tiles=player-EPbB:pending/votable=false,${OWN}:pending`);
    expect(count).toBe(1);
  });
  it('replaces it inside a base64 attachment, which stays base64', () => {
    const line = `{"data":"${b64(`offer to ${OTHER} from ${OWN}`)}"}`;
    const { text, count } = redactText(line, new Set([OWN]), alias);
    expect(count).toBe(1);
    expect(Buffer.from(JSON.parse(text).data as string, 'base64').toString('utf8')).toBe(`offer to player-EPbB from ${OWN}`);
  });
  it('replaces an account a page view cut short, but not the start of her own or a plain number (game 388)', () => {
    const { text, count } = redactText(`ready=false,5CFpXVfzxxuu"} ${OWN.slice(0, 14)}" 51234567890`, new Set([OWN]), alias);
    expect(text).toBe(`ready=false,player-…"} ${OWN.slice(0, 14)}" 51234567890`);
    expect(count).toBe(1);
  });
  it('replaces an account that is a whole JSON string, which looks like base64 too (game 388: a peers list)', () => {
    expect(redactText(`{"self":"${OWN}","peers":["${OTHER}"]}`, new Set([OWN]), alias)).toEqual({ text: `{"self":"${OWN}","peers":["player-EPbB"]}`, count: 1, addresses: 0 });
  });
  it('never takes letters inside base64 for an account', () => {
    // Decoded, the attachment names an account; encoded, its letters hold runs that look like one and are left alone.
    const attachment = b64(`${'x'.repeat(30)} 5${'k'.repeat(47)}`), line = `{"data":"${attachment}"}`;
    expect(redactText(line, new Set(), alias)).toEqual({ text: line.replace(attachment, b64(`${'x'.repeat(30)} player-${'k'.repeat(4)}`)), count: 1, addresses: 0 });
    const lookalike = `{"data":"${'Q'.repeat(10)}+5${'k'.repeat(47)}+${'Q'.repeat(10)}"}`;
    expect(redactText(lookalike, new Set(), alias)).toEqual({ text: lookalike, count: 0, addresses: 0 });
  });
  it('leaves bytes that are not text alone, and a longer base58 run that is not an account', () => {
    const picture = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0xff, 0xfe, 0x00, 0x01, 0x02, 0x03, 0x04, 0x05, 0x06, 0x07, 0x08, 0x09, 0x0a, 0x0b, 0x0c, 0x0d, 0x0e, 0x0f, 0x10, 0x11, 0x12, 0x13, 0x14, 0x15, 0x16, 0x17]).toString('base64');
    expect(redactText(`{"png":"${picture}"}`, new Set(), alias).count).toBe(0);
    expect(redactText(`${OTHER}x`, new Set(), alias).count).toBe(0);
  });
});

// A made-up phrase: a real one never goes into a test. Its words are as common as a real phrase's.
const PHRASE = ['apple', 'brick', 'cloud', 'delta', 'ember', 'fable', 'glass', 'harbor', 'ivory', 'jungle', 'kettle', 'lemon'];
const check = { salt: 'test-salt', hashes: PHRASE.map(word => phraseHash('test-salt', word)) };

describe('her recovery phrase in a run\'s files', () => {
  it('finds the phrase screen printed as the onboarding saw it', () => {
    const screen = `[onboard emulator-5554] screen: Recovery phrase | Your 12 words | ${PHRASE.map((word, index) => `${index + 1} ${word}`).join(' | ')}`;
    expect(phraseStretches(screen, check)).toBeGreaterThan(0);
  });

  it('finds the check\'s shuffled words, and a part of the phrase only four words long', () => {
    expect(phraseStretches('Which word comes first? | 0 of 12 placed | kettle | apple | ivory | cloud | 12 words to go', check)).toBe(1);
    expect(phraseStretches('"text":"Brick Delta Fable Harbor"', check)).toBe(1);
  });

  it('finds it inside a report\'s base64 attachment', () => {
    expect(phraseStretches(`{"data":"${b64(`a page dump: ${PHRASE.slice(4, 9).join(' ')} and more`)}"}`, check)).toBe(1);
  });

  it('does not count three of her words together, nor her words spread through a long log (control)', () => {
    expect(phraseStretches('apple and brick and cloud', check)).toBe(0);
    const log = PHRASE.map(word => `${word} ${'other words in between '.repeat(3)}`).join('\n');
    expect(phraseStretches(log, check)).toBe(0);
  });

  it('does not count the onboarding\'s masked screens, nor a phrase of another run (control)', () => {
    expect(phraseStretches('Recovery phrase | Your 12 words | 1 ▒ | 2 ▒ | 3 ▒ | 4 ▒ | 5 ▒', check)).toBe(0);
    const other = { salt: 'another-salt', hashes: PHRASE.map(word => phraseHash('another-salt', `${word}s`)) };
    expect(phraseStretches(PHRASE.join(' '), other)).toBe(0);
  });
});
