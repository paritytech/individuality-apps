// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { getTypedCodecs } from 'polkadot-api';
import { Sr25519KeyDerivation } from '@parity/product-lab/keys-sr25519';
import { people } from '../shared/upstream/lab/chain/descriptors.ts';
import { ScenarioChain } from '../shared/chain.ts';
import { isLabBinding, labLiteAlias, liteAliasSigner, liteBinding, litePeopleCollection } from '../shared/lite-seat.ts';

const ada = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY', bob = '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty';
// Score.score_context on paseo-next-v2, read on 18 Dec 2026.
const context = '0x99f1920ec7217a74f0a682b5713af915aea099843bab68e74cd6463e5ec6e842';

describe('the lab lite alias', () => {
  it('is 32 bytes, the same on every run and different per account', () => {
    expect(labLiteAlias(ada)).toMatch(/^0x[0-9a-f]{64}$/);
    expect(labLiteAlias(ada)).toBe(labLiteAlias(ada));
    expect(labLiteAlias(ada)).not.toBe(labLiteAlias(bob));
  });
  it('binds in the given context at the ring revision, and refuses a malformed context or revision', () => {
    expect(liteBinding(ada, context, 0, 239)).toEqual({ revision: 239, ring: 0, ca: { alias: labLiteAlias(ada), context } });
    expect(() => liteBinding(ada, '0x1234', 0, 239)).toThrow('32 bytes');
    expect(() => liteBinding(ada, context, 0, -1)).toThrow('Invalid lite ring');
  });
  it('@negative-control: a binding at another revision, context or alias does not seat the account', () => {
    const wanted = liteBinding(ada, context, 0, 239);
    expect(isLabBinding({ ...wanted, ca: { alias: wanted.ca.alias.toUpperCase().replace('0X', '0x'), context } }, wanted)).toBe(true);
    expect(isLabBinding(undefined, wanted)).toBe(false);
    expect(isLabBinding({ ...wanted, revision: 238 }, wanted)).toBe(false);
    expect(isLabBinding({ ...wanted, ca: { ...wanted.ca, context: `0x${'00'.repeat(32)}` } }, wanted)).toBe(false);
    expect(isLabBinding({ ...wanted, ca: { ...wanted.ca, alias: labLiteAlias(bob) } }, wanted)).toBe(false);
  });
  it('names the people-lite ring collection, as Members.Root keys it', () => {
    expect(Buffer.from(litePeopleCollection.slice(2), 'hex').toString()).toBe('pop:polkadot.network/people-lite');
  });
});

describe('the lite alias signer', () => {
  it('wraps a key signer as a TxCreator that keeps its public key', () => {
    const key = new Sr25519KeyDerivation().derive(`0x${'11'.repeat(32)}`).signer;
    const signer = liteAliasSigner(key);
    expect(typeof signer).toBe('function');
    expect(signer.publicKey).toEqual(key.publicKey);
  });
  it('@negative-control: refuses a signer without key material, and an ecdsa key', () => {
    expect(() => liteAliasSigner({ publicKey: new Uint8Array(32) })).toThrow('key signer');
    expect(() => liteAliasSigner({ publicKey: new Uint8Array(33), scheme: 'ecdsa', sign: () => new Uint8Array(65) } as never)).toThrow('sr25519 or ed25519');
  });
});

describe('ScenarioChain.liteBindingCalls', () => {
  const fake = (stored: Record<string, unknown>, root: unknown = { revision: 239 }) => {
    const reads: unknown[][] = [];
    const chain = {
      people: { api: {
        constants: { Score: { score_context: async () => context } },
        query: { PeopleLite: {
          AccountToAlias: { getKey: async (a: string) => `0xaa${Buffer.from(a).toString('hex')}` },
          AliasToAccount: { getKey: async (ca: { alias: string }) => `0xbb${ca.alias.slice(2)}` },
        } },
      } },
      setupRead: async (pallet: string, item: string, keys: unknown[]) => {
        reads.push([pallet, item, ...keys]);
        return { value: pallet === 'Members' ? root : stored[keys[0] as string] };
      },
    };
    return { chain, reads, run: (accounts: Array<{ address: string }>) => ScenarioChain.prototype.liteBindingCalls.call(chain as never, accounts) };
  };
  it('writes both maps for an unbound account, in one root set_storage, and skips one already bound', async () => {
    const { run, reads } = fake({ [bob]: liteBinding(bob, context, 0, 239) });
    const calls = await run([{ address: ada }, { address: bob }]);
    expect(reads).toContainEqual(['Members', 'Root', litePeopleCollection, 0]);
    expect(calls).toHaveLength(1);
    const { type, value } = calls[0] as { type: string; value: { type: string; value: { items: [Uint8Array, Uint8Array][] } } };
    expect([type, value.type]).toEqual(['System', 'set_storage']);
    const items = value.value.items, codecs = await getTypedCodecs(people);
    expect(items).toHaveLength(2);
    expect(codecs.query.PeopleLite.AccountToAlias.value.dec(items[0]![1])).toEqual(liteBinding(ada, context, 0, 239));
    expect(codecs.query.PeopleLite.AliasToAccount.value.dec(items[1]![1])).toBe(ada);
    expect(Buffer.from(items[1]![0]).toString('hex')).toBe(`bb${labLiteAlias(ada).slice(2)}`);
  });
  it('rebinds an account whose binding is from an older ring revision, and writes nothing when all are bound', async () => {
    expect(await fake({ [ada]: liteBinding(ada, context, 0, 238) }).run([{ address: ada }])).toHaveLength(1);
    expect(await fake({ [ada]: liteBinding(ada, context, 0, 239) }).run([{ address: ada }])).toEqual([]);
  });
  it('@negative-control: refuses a chain whose lite ring 0 has no root', async () => {
    await expect(fake({}, null).run([{ address: ada }])).rejects.toThrow('no root');
  });
});
