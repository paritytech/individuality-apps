// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import { expect, it } from 'vitest';
import { Sr25519KeyDerivation } from '@parity/product-lab/keys-sr25519';
import type { FinalizedExtrinsic } from '@parity/product-lab/ports/chain';
import type { ScenarioChain } from '../../../../lab/shared/chain.ts';
import { registrationCall, registrationDispatch, assertRegistrationTable, readRegistrationRoute, seatRoute, assertNothingReserved, readFreeRouteReserve } from '../../lab/scenarios/registration.ts';
import { fundGame } from '../../lab/scenarios/setup.ts';
import { fundingHeadroom } from '../../../../lab/shared/chain-plan.ts';
const ada = new Sr25519KeyDerivation().derive('//Alice').address;
const other = new Sr25519KeyDerivation().derive('//Bob').address;
const entry = (route = 'free', signer = ada): FinalizedExtrinsic => ({ index: 2, hash: '0xaa', decoded: 'complete', signer,
  call: { pallet: 'Game', name: route === 'free' ? 'sign_up_with_account_lite_invite' : 'sign_up_with_account' }, callArguments: { account: ada } });
it('checks the free seat call, and rejects sign_up_with_account, which takes only active players on 3_007_000', () => {
  expect(seatRoute('free')).toBe('free');
  expect(registrationCall(entry('free'), ada)).toBe(true);
  expect(registrationCall(entry('deposit'), ada)).toBe(false);
});
it('negative control rejects partial decode, an unrelated signer and an undeclared wrapper', () => {
  expect(registrationCall({ ...entry(), decoded: 'partial' }, ada)).toBe(false);
  expect(registrationCall({ ...entry(), signer: other, callArguments: { account: other } }, ada)).toBe(false);
  expect(registrationCall({ ...entry(), call: { pallet: 'Proxy', name: 'proxy' } }, ada)).toBe(false);
});
it('accepts a decoded Utility batch only when it contains this actor and the free seat call', () => {
  const batched = (name: string): FinalizedExtrinsic => ({ ...entry(), call: { pallet: 'Utility', name: 'batch_all' },
    callArguments: { calls: [{ type: 'Game', value: { type: name, value: { account: ada } } }] } });
  expect(registrationCall(batched('sign_up_with_account_lite_invite'), ada)).toBe(true);
  expect(registrationCall(batched('sign_up_with_account_lite_invite'), other)).toBe(false);
  expect(registrationCall(batched('sign_up_with_account'), ada)).toBe(false);
});
it('requires the whole registration table and a known seat route', () => {
  expect(() => assertRegistrationTable([['registered', 'true']])).not.toThrow();
  for (const rows of [[], [['registered', 'false']], [['unknown', 'true']], [['registered', 'true'], ['extra', 'row']]])
    expect(() => assertRegistrationTable(rows)).toThrow('Expected exactly');
  for (const route of ['returning', 'deposit']) expect(() => seatRoute(route)).toThrow('Unknown');
});
it('requires successful dispatch at the canonical finalized block of the selected route', async () => {
  const chain = { people: { access: { finalizedHead: async () => ({ number: 7 }), blockAt: async () => ({ number: 7, hash: '0x07' }),
    extrinsics: async () => [entry()], dispatchOutcome: async () => ({ ok: true, events: [{ type: 'Game', value: { type: 'SignedUp', value: { who: { type: 'Account', value: ada } } } }] }) } } } as unknown as ScenarioChain;
  await expect(readRegistrationRoute(chain, ada, 7)).resolves.toMatchObject({ block: { hash: '0x07' }, extrinsic: { index: 2 } });
  chain.people.access.dispatchOutcome = async () => ({ ok: false, events: [] });
  await expect(readRegistrationRoute(chain, ada, 7)).rejects.toThrow('No successful finalized free-seat registration');
});

it('negative control rejects swallowed Utility failures and a sign-up event for another account', () => {
  const success = { ok: true, events: [{ type: 'Game', value: { type: 'SignedUp', value: { who: { type: 'Account', value: ada } } } }] };
  expect(registrationDispatch(success, ada)).toBe(true);
  expect(registrationDispatch(success, other)).toBe(false);
  expect(registrationDispatch({ ok: true, events: [] }, ada)).toBe(false);
  for (const type of ['BatchInterrupted', 'ItemFailed']) expect(registrationDispatch({ ...success, events: [...success.events, { type: 'Utility', value: { type } }] }, ada)).toBe(false);
});

it('funds a game account up to fee headroom only, and leaves one already there alone', async () => {
  const batches: unknown[] = [];
  let free = 0n;
  const chain = { authority: { address: ada }, batch: async (_label: string, calls: Array<{ value: { value: { call: { value: { value: { value: bigint } } } } } }>) => {
    batches.push(calls); free += calls[0]!.value.value.call.value.value.value; },
  read: async (pallet: string, item: string) => { if (pallet !== 'System' || item !== 'Account') throw Error(`unexpected read ${pallet}.${item}`); return { value: { data: { free } } }; } } as unknown as ScenarioChain;
  await expect(fundGame(chain, ada)).resolves.toEqual({ free: fundingHeadroom });
  expect(batches).toHaveLength(1);
  await expect(fundGame(chain, ada)).resolves.toEqual({ free: fundingHeadroom });
  expect(batches).toHaveLength(1);
});
it('negative control fails the free seat when its sign-up reserved anything (3_007_000 has no play deposit)', () => {
  const at = (reserved: bigint) => ({ data: { reserved } });
  expect(assertNothingReserved(at(5n), at(5n))).toEqual({ reservedBefore: 5n, reservedAfter: 5n });
  expect(assertNothingReserved(at(5n), at(0n))).toEqual({ reservedBefore: 5n, reservedAfter: 0n });
  expect(() => assertNothingReserved(at(0n), at(1n))).toThrow('The free seat reserved funds across its sign-up block');
  expect(() => assertNothingReserved(undefined, at(0n))).toThrow('Missing reserved balance');
});
const reserveChain = (reads: unknown[], reservedAtBlock: bigint) => ({ people: { access: { blockAt: async (number: number) => ({ number, hash: `0x0${number}` }),
  historicalStorage: async (pallet: string, item: string, _keys: unknown[], at: string) => { reads.push([pallet, item, at]);
    return { data: { reserved: at === '0x07' ? reservedAtBlock : 0n } }; } } } }) as unknown as ScenarioChain;
it('reads the reserve at the sign-up block and its parent, and nothing else', async () => {
  const reads: unknown[] = [];
  await expect(readFreeRouteReserve(reserveChain(reads, 0n), ada, { number: 7, hash: '0x07' })).resolves.toEqual({ reservedBefore: 0n, reservedAfter: 0n });
  expect(reads).toEqual([['System', 'Account', '0x06'], ['System', 'Account', '0x07']]);
  await expect(readFreeRouteReserve(reserveChain([], 1n), ada, { number: 7, hash: '0x07' })).rejects.toThrow('reserved funds');
});
