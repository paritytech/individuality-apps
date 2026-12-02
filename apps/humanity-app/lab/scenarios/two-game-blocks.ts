// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import assert from 'node:assert/strict';
import type { scenario } from '../../../../lab/shared/session.ts';
import { accountKey } from '../../../../lab/shared/upstream/lab/full-journey/identity.ts';
import { signUpCall } from '../../../../lab/cross-app/media-registration.ts';

interface EventRow {
  phase: { type: string; value: number };
  event: { type: string; value: { type: string; value?: { event_id?: string; who?: { type: string; value: string } } } };
}

interface ObservedCall {
  account: string;
  block: number;
  hash: string;
  extrinsicHash: string;
  index: number;
  method: string;
  events: string[];
  draws: string[];
}

export async function scanWeeklyCalls(state: ReturnType<typeof scenario>, accounts: string[], from: number, through: number) {
  const { access } = state.people;
  const calls: ObservedCall[] = [];
  for (let block = from; block <= through; block++) {
    const at = await access.blockAt(block);
    assert.ok(at, 'missing finalized block ' + block);
    const hash = at.hash;
    const decoded = await access.extrinsics(hash, { includeCallArguments: true });
    assert.ok(decoded, 'missing extrinsics at ' + hash);
    let events: EventRow[] | undefined;
    for (const ext of decoded) {
      assert.ok(ext.call, 'undecoded extrinsic at ' + block + ':' + ext.index);
      const method = ext.call.pallet + '.' + ext.call.name;
      assert.ok(!signUpCall(ext) || method.startsWith('Game.sign_up'), 'unexpected nested sign-up at ' + block + ':' + ext.index);
      if (!method.startsWith('Game.sign_up') && method !== 'Score.register') continue;
      events ??= await access.historicalStorage('System', 'Events', [], hash) as EventRow[];
      const mine = events.filter(e => e.phase.type === 'ApplyExtrinsic' && e.phase.value === ext.index).map(e => e.event);
      const outcome = mine.find(e => method === 'Score.register'
        ? e.type === 'Score' && e.value.type === 'PersonhoodRecognized'
        : e.type === 'Game' && e.value.type === 'SignedUp');
      const who = outcome?.value.value?.who;
      const args = ext.callArguments as { account?: string } | undefined;
      const candidate = (method.startsWith('Game.sign_up') ? args?.account : undefined)
        ?? ext.signer ?? (who?.type === 'Account' ? who.value : undefined);
      const account = candidate && accounts.find(a => accountKey(a) === accountKey(candidate));
      if (who?.type === 'Account') assert.ok(account && accountKey(who.value) === accountKey(account), 'finalized event and call must name the same account');
      // Fresh owned fork: there are only two test players. An unattributable
      // relevant call must not disappear from our duplicate count.
      assert.ok(account, 'unattributed ' + method + ' at ' + block + ':' + ext.index);
      calls.push({ account, block, hash, extrinsicHash: ext.hash, index: ext.index, method, events: mine.map(e => e.type + '.' + e.value.type),
        draws: mine.filter(e => e.type === 'Airdrop' && e.value.type === 'AliasRegistered').map(e => {
          const id = e.value.value?.event_id;
          assert.equal(typeof id, 'string', 'AliasRegistered must identify its draw');
          return id!;
        }) });
    }
  }
  return calls;
}
