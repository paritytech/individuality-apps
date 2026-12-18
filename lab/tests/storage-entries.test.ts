// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { declaresStorage } from '../shared/storage.ts';

// Game's storage as the two runtimes declare it, trimmed; read on 18 Dec 2026 (paseo-next-v2 moved to 3_007_000 on 17 Dec).
const game = (...items: string[]) => ({ name: 'Game', storage: { items: items.map(name => ({ name })) } });
const before = { pallets: [{ name: 'System', storage: { items: [{ name: 'Account' }] } }, game('Players', 'PlayDepositAmount', 'LiteInvites')] };
const after = { pallets: [{ name: 'System', storage: { items: [{ name: 'Account' }] } }, game('Players', 'LiteInvites', 'TenureClaims')] };

describe('declaresStorage', () => {
  it('finds the play deposit on 3_006_000 and not on 3_007_000', () => {
    expect(declaresStorage(before, 'Game', 'PlayDepositAmount')).toBe(true);
    expect(declaresStorage(after, 'Game', 'PlayDepositAmount')).toBe(false);
    expect(declaresStorage(after, 'Game', 'Players')).toBe(true);
  });
  it('matches the entry in its own pallet only, and a pallet without storage declares none', () => {
    expect(declaresStorage(after, 'System', 'Players')).toBe(false);
    expect(declaresStorage({ pallets: [{ name: 'Game' }] }, 'Game', 'Players')).toBe(false);
    expect(declaresStorage(after, 'Missing', 'Account')).toBe(false);
  });
});
