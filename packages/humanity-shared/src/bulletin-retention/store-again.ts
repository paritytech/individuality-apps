// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Stores a blob on Bulletin again, which starts a new retention period for it.
 *
 * A product cannot renew a stored blob through the host, so the bytes make a
 * round trip: the host's preimage lookup delivers them, the SDK checks them
 * against the content hash, and the host's preimage submit stores them. The
 * host signs that store with the product's Bulletin allowance.
 *
 * The host client ends a call that gets no answer within 120 seconds. A submit
 * that takes longer is a failure here even when the host completes it, and the
 * next read of Bulletin then shows the new store.
 */
import { getVerifiedArtwork, preimageSource } from "@parity/product-sdk/nfts";

import { describeError } from "@humanity/shared/chain/error-detail.ts";
import type { PreimageManager } from "@humanity/shared/chain/host-api.ts";

/** How long the host has to deliver the bytes. */
export const LOOKUP_TIMEOUT_MS = 30_000;

export type StoreOutcome = { readonly ok: true } | { readonly ok: false; readonly reason: string };

/**
 * Reads the blob with the blake2b-256 content hash `digest` through
 * `preimages` and submits it again. A blob over `maxBytes` is not submitted.
 * Resolves to the outcome.
 */
export async function storeAgain(
  digest: `0x${string}`,
  preimages: PreimageManager,
  maxBytes: number,
): Promise<StoreOutcome> {
  // A digest alone names a blob by its blake2b-256 hash.
  const lookup = await getVerifiedArtwork(
    { hex: digest, text: null },
    { source: preimageSource(preimages, LOOKUP_TIMEOUT_MS) },
  );
  if (lookup.ok && lookup.value.tag === "Mismatch") {
    return failed("the bytes the host delivered do not match the content hash");
  }
  if (!lookup.ok || lookup.value.tag !== "Verified") return failed("the host did not deliver the bytes");
  const { bytes } = lookup.value;
  if (bytes.length > maxBytes) return failed(`the blob is ${bytes.length} bytes, over the limit`);

  let key: string;
  try {
    key = await preimages.submit(bytes);
  } catch (error) {
    return failed(`the host did not store the blob: ${describeError(error)}`);
  }
  if (key.toLowerCase() !== digest.toLowerCase()) {
    return failed("the host stored the blob under a key that is not its content hash");
  }
  return { ok: true };
}

function failed(reason: string): StoreOutcome {
  return { ok: false, reason };
}
