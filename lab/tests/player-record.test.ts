// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { signedUp } from '../shared/player-record.ts';

// The row as runtime 3_007_000 holds it, read untyped on 17 Dec 2026 (Previewnet; paseo-next-v2 since that evening).
const common = { first_game: 436, sent_report: false, yes_person: 0, no_not_person: 0, expected_max_vote_weight: 0, vote_weight: 0 };
const row = (type: string) => ({ ...common, credibility: { type: 'Lite' }, registration: { type } });

describe('signedUp', () => {
  it('reads the registration', () => {
    expect(signedUp(row('Registered'))).toBe(true);
    expect(signedUp(row('NotRegistered'))).toBe(false);
    expect(signedUp(row('Unregistered'))).toBe(false);
  });
  it('reads no row as not signed up', () => {
    expect(signedUp(undefined)).toBe(false);
    expect(signedUp(null)).toBe(false);
  });
  it('throws on the old registered: bool row and on any other shape', () => {
    expect(() => signedUp({ ...common, registered: true })).toThrow('a row without registration');
    expect(() => signedUp({ ...common })).toThrow('a row without registration');
    expect(() => signedUp(row('Paused'))).toThrow('unknown registration "Paused"');
    expect(() => signedUp(true)).toThrow('not a player row');
  });
});
