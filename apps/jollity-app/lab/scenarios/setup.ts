// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import { call, fundingHeadroom } from '../../../../lab/shared/chain-plan.ts';
import type { ScenarioChain } from '../../../../lab/shared/chain.ts';
export const homeSetups = {
  'no game scheduled': 'no-game', 'registration open': 'register', 'Ada registered by transaction': 'registered',
  'registration closed, Ada not in it': 'missed', 'game in PlayerProcess': 'wrapping-up',
} as const;
export function homeSetup(value: string) { if (!Object.hasOwn(homeSetups, value)) throw Error('Unknown DIM2 home setup'); return homeSetups[value as keyof typeof homeSetups]; }
export const wrappingReason = 'PlayerProcess is transient: existing game helpers wait through processing to completion; no supported helper holds this phase long enough for a finalized home observation';
/** Tops a game account up to fee headroom on the owned People copy. Runtime 3_007_000 has no play deposit, so a new
 * person needs nothing more to register. */
export async function fundGame(chain: ScenarioChain, account: string) {
  const free = ((await chain.read('System', 'Account', [account])).value as { data: { free: bigint } }).data.free;
  if (free < fundingHeadroom) await chain.batch('Fund Jollity game account on the owned People copy', [call('Utility', 'dispatch_as_fallible', {
    as_origin: { type: 'system', value: { type: 'Signed', value: chain.authority.address } },
    call: call('Balances', 'transfer_keep_alive', { dest: { type: 'Id', value: account }, value: fundingHeadroom - free }),
  })]);
  const funded = (await chain.read('System', 'Account', [account])).value as { data: { free: bigint } };
  return { free: funded.data.free };
}
