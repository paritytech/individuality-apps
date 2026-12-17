// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { signedUp } from '../shared/player-record.ts';

// The rows as the two runtimes hold them, read untyped on 17 Dec 2026 (paseo-next-v2 at 3_006_000, Previewnet at 3_007_000).
const common = { first_game: 436, sent_report: false, yes_person: 0, no_not_person: 0, expected_max_vote_weight: 0, vote_weight: 0 };
const before = (registered: boolean) => ({ ...common, registered });
const after = (type: string) => ({ ...common, credibility: { type: 'Lite' }, registration: { type } });

describe('signedUp', () => {
  it('reads the 3_006_000 row', () => {
    expect(signedUp(before(true))).toBe(true);
    expect(signedUp(before(false))).toBe(false);
  });
  it('reads the 3_007_000 row, where opting out is not signed up', () => {
    expect(signedUp(after('Registered'))).toBe(true);
    expect(signedUp(after('NotRegistered'))).toBe(false);
    expect(signedUp(after('Unregistered'))).toBe(false);
  });
  it('reads no row as not signed up', () => {
    expect(signedUp(undefined)).toBe(false);
    expect(signedUp(null)).toBe(false);
  });
  it('throws on a shape neither runtime has', () => {
    expect(() => signedUp({ ...common })).toThrow('neither registered nor registration');
    expect(() => signedUp(after('Paused'))).toThrow('unknown registration "Paused"');
    expect(() => signedUp(true)).toThrow('not a player row');
  });
});
