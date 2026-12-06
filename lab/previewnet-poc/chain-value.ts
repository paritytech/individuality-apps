// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

// A chain value as plain JSON, for evidence and for the judges: bigints as decimal strings, binaries (anything with
// `asHex`) as hex, and a value the chain does not hold (a storage read that found nothing) as null. Its own module,
// free of chain clients, so the rules' tests can import it.

/**
 * The value as plain JSON. `undefined` is null: game 402 (5 Dec 2026) had no draw on chain, `Airdrop.Events` gave
 * undefined, and `JSON.parse(JSON.stringify(undefined))` threw '"undefined" is not valid JSON' before the step could
 * say "no draw" (paseo-facts.ts, readDrawPart).
 */
export function plainChainValue(value: unknown): unknown {
  if (value === undefined) return null;
  return JSON.parse(JSON.stringify(value, (_, inner: unknown) =>
    typeof inner === 'bigint' ? inner.toString() : inner && typeof inner === 'object' && 'asHex' in inner ? (inner as { asHex(): string }).asHex() : inner)) as unknown;
}
