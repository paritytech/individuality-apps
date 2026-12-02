// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Keeps one blob on Bulletin: reads its retention, and stores the blob again
 * when it is due.
 *
 * The blob is named by its blake2b-256 content hash and nothing else. Which
 * blobs a product keeps, where it records the answer and when it looks again
 * are the caller's: the answer contains the time of the next read.
 */
import { describeError } from "@humanity/shared/chain/error-detail.ts";

import {
  MIN_RECHECK_MS,
  retentionOf,
  type BulletinReading,
  type Retention,
} from "./retention.ts";
import type { StoreOutcome } from "./store-again.ts";

export interface KeepDeps {
  /** Bulletin's state for the content hash `digest`. */
  readBulletin(digest: `0x${string}`): Promise<BulletinReading>;
  /** Stores the blob with the content hash `digest` on Bulletin again. A rejection counts as a failed store. */
  storeAgain(digest: `0x${string}`): Promise<StoreOutcome>;
  /** The device clock, in epoch milliseconds. */
  now(): number;
}

/**
 * What a store did:
 * - `stored`: the host stored the blob and Bulletin shows the new store.
 * - `unconfirmed`: the host stored the blob and Bulletin still shows the earlier store.
 * - `failed`: the blob was not stored, for `reason`.
 */
export type StoreResult =
  | { readonly outcome: "stored" }
  | { readonly outcome: "unconfirmed" }
  | { readonly outcome: "failed"; readonly reason: string };

export interface KeptRetention extends Retention {
  /** The device clock at the read this retention comes from, in epoch milliseconds. */
  readonly checkedAtMs: number;
  /** What the store did. Null when the blob was not due. */
  readonly store: StoreResult | null;
}

/**
 * The retention of the blob with the content hash `digest`, after a store when
 * it was due. The blob is due when `renewWindowBlocks` of retention or less
 * remain, 5 days when the caller names no window. A failed store leaves the
 * blob due, and the read after the due wait tries again. A store that Bulletin
 * does not show also leaves it due, with the shortest wait. Rejects when a
 * chain read fails.
 */
export async function keepRetained(
  digest: `0x${string}`,
  deps: KeepDeps,
  renewWindowBlocks?: number,
): Promise<KeptRetention> {
  const read = async () => {
    const checkedAtMs = deps.now();
    return { ...retentionOf(await deps.readBulletin(digest), checkedAtMs, renewWindowBlocks), checkedAtMs };
  };

  const before = await read();
  if (before.state !== "due") return { ...before, store: null };

  const stored = await deps
    .storeAgain(digest)
    .catch((error: unknown): StoreOutcome => ({ ok: false, reason: describeError(error) }));
  if (!stored.ok) return { ...before, store: { outcome: "failed", reason: stored.reason } };

  // The store can take minutes, so the confirming read gets its own time.
  const after = await read();
  if (after.state !== "due") return { ...after, store: { outcome: "stored" } };
  return { ...after, nextCheckAtMs: after.checkedAtMs + MIN_RECHECK_MS, store: { outcome: "unconfirmed" } };
}
