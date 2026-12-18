// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

// Runtime 3_007_000 seats a new account through the lite invite only: `Game.sign_up_with_account` takes active
// players, and `sign_up_with_account_lite_invite` runs under a lite alias origin. That origin comes from the
// PeopleLiteAuth extension's `AsLiteAliasWithAccount` arm, which reads `PeopleLite.AccountToAlias[signer]` and
// requires its revision to match the lite ring's. The real binding (`PeopleLite.set_alias_account`) needs a lite
// ring proof the lab cannot mint, so on an owned chain copy root writes the binding, and the sign-up stays real.
import { getVerifyMultiSignatureTxCreator } from 'polkadot-api/tx-creator';
import { AccountId, Blake2256 } from '@polkadot-api/substrate-bindings';
import { mergeUint8, toHex } from 'polkadot-api/utils';
import { ringCollectionId, withLiteAlias } from '@parity/product-sdk/individuality';
import type { KeySigner, Signer } from '@parity/product-lab/ports/chain';

/** The lite ring's collection, as `Members.Root` keys it. */
export const litePeopleCollection = toHex(ringCollectionId('people-lite'));
const aliasDomain = new TextEncoder().encode('jollity-lab/lite-alias/');
/** The lab's lite alias for an account: unique per account and the same on every run, so a rerun finds it bound. */
export function labLiteAlias(address: string) { return toHex(Blake2256(mergeUint8([aliasDomain, AccountId().enc(address)]))); }

/** `PeopleLite.AccountToAlias`'s value: the alias in the score context, at the lite ring's current revision. */
export interface LiteBinding { revision: number; ring: number; ca: { alias: string; context: string } }
export function liteBinding(address: string, context: string, ring: number, revision: number): LiteBinding {
  if (!/^0x[0-9a-f]{64}$/i.test(context)) throw Error('The score context must be 32 bytes');
  if (![ring, revision].every(n => Number.isSafeInteger(n) && n >= 0)) throw Error('Invalid lite ring or revision');
  return { revision, ring, ca: { alias: labLiteAlias(address), context } };
}
/** Whether a stored binding already seats this account: the lab's alias, the score context and the ring's revision. */
export function isLabBinding(stored: unknown, wanted: LiteBinding) {
  const b = stored as LiteBinding | undefined;
  return !!b && b.ring === wanted.ring && b.revision === wanted.revision
    && b.ca.context.toLowerCase() === wanted.ca.context.toLowerCase() && b.ca.alias.toLowerCase() === wanted.ca.alias.toLowerCase();
}

const schemes = { sr25519: 'Sr25519', ed25519: 'Ed25519', ecdsa: 'Ecdsa' } as const;
const isKeySigner = (signer: Signer): signer is KeySigner =>
  typeof (signer as KeySigner).sign === 'function' && (signer as KeySigner).scheme in schemes;
/**
 * Signs as the account's lite alias. PeopleLiteAuth sits in a versioned extension set, which only a v5 general
 * transaction carries, so the key signs through `VerifyMultiSignature` rather than a v4 signature. product-lab's
 * submitter takes a function signer as a polkadot-api TxCreator as it is; `publicKey` names the account to it.
 */
export function liteAliasSigner(signer: Signer) {
  if (!isKeySigner(signer)) throw Error('A lite alias sign-up needs a key signer');
  if (signer.scheme === 'ecdsa') throw Error('A lite alias sign-up needs an sr25519 or ed25519 key');
  const creator = getVerifyMultiSignatureTxCreator(signer.publicKey, schemes[signer.scheme], payload => signer.sign(payload));
  // The v5 creator carries one spec more than the CommonSignerTxCreator withLiteAlias is typed for: VerifyMultiSignature,
  // which holds the signature. withLiteAlias only fills the PeopleLiteAuth slot and passes the rest through.
  const base = creator as unknown as Parameters<typeof withLiteAlias>[0];
  return Object.assign(withLiteAlias(base, { tag: 'AliasWithAccount' }), { publicKey: signer.publicKey });
}
