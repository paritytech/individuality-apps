// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import { describe, expect, it } from 'vitest';
import { plainChainValue } from '../previewnet-poc/chain-value.ts';
import { judgeDrawWalk, type DrawPart } from '../previewnet-poc/flow-rules.ts';

describe('a chain value as plain JSON', () => {
  it('turns a value the chain does not hold into null (game 402, 5 Dec 2026: no draw on chain)', () => {
    expect(plainChainValue(undefined)).toBeNull();
    expect((plainChainValue(undefined) as { phase?: unknown } | null)?.phase ?? null).toBeNull();
  });

  it('negative control: the old conversion throws on the same value, so the case above is the bug', () => {
    expect(() => JSON.parse(JSON.stringify(undefined)) as unknown).toThrow(/"undefined" is not valid JSON|Unexpected token/);
  });

  it('keeps every value the chain does hold: bigints as decimal text, binaries as hex, null as null', () => {
    expect(plainChainValue({ phase: { type: 'Drawn' }, count: 12n, id: { asHex: () => '0x2a' } })).toEqual({ phase: { type: 'Drawn' }, count: '12', id: '0x2a' });
    expect(plainChainValue(null)).toBeNull();
    expect(plainChainValue(0)).toBe(0);
  });
});

describe('a game with no draw on chain', () => {
  const noDraw: DrawPart = { game: 402, airdropIndex: 0, eventId: '0x00', drawExists: false, phase: null, tickets: 0, winnersListed: 0, ticket: null, listedWinner: false, claim: {} };
  it('is judged, not thrown: nothing is wrong when the page did not ask for her coin', () => {
    expect(judgeDrawWalk(noDraw, { coin: 'not-asked', hold: 'not-offered' } as Parameters<typeof judgeDrawWalk>[1])).toEqual([]);
  });
  it('negative control: the page asking for her coin with no draw on chain is still wrong', () => {
    expect(judgeDrawWalk(noDraw, { coin: 'went-in', hold: 'not-offered' } as Parameters<typeof judgeDrawWalk>[1]).join(' ')).toContain('has no draw on chain');
  });
});
