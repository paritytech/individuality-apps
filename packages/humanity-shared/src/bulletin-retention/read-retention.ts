// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * The Bulletin read behind a retention check: where the chain stores a
 * content hash, its retention period and its block number, at the best block.
 */
import { CHAIN_READ_TIMEOUT_MS } from "@humanity/shared/chain/bounded-read.ts";
import { getBulletinApi } from "@humanity/shared/chain/bulletin-client.ts";
import { isCount } from "@humanity/shared/utils/is-count.ts";
import { withTimeout } from "@humanity/shared/utils/with-timeout.ts";

import type { BulletinReading } from "./retention.ts";

const BEST = { at: "best" } as const;

/**
 * Bulletin's state for the content hash `digest`. Rejects when the selected
 * network has no Bulletin chain, and when the read fails or times out.
 */
export async function readBulletin(digest: `0x${string}`): Promise<BulletinReading> {
  const api = await getBulletinApi();
  const [block, retentionPeriod, location]: [unknown, unknown, unknown] = await withTimeout(
    Promise.all([
      api.query.System.Number.getValue(BEST),
      api.query.TransactionStorage.RetentionPeriod.getValue(BEST),
      api.query.TransactionStorage.TransactionByContentHash.getValue(digest, BEST),
    ]),
    CHAIN_READ_TIMEOUT_MS,
    "Timed out reading retention from Bulletin.",
  );
  // The API decodes without the descriptor's compatibility check
  // (`bulletin-client.ts`), so a runtime whose values changed shape fails here.
  if (!isCount(block) || !isCount(retentionPeriod)) {
    throw new Error("Bulletin returned a block number or a retention period that is not a number.");
  }
  // Bulletin has no transaction with this content hash.
  if (location === undefined) return { block, retentionPeriod, storedAt: null };
  // A location is `[block, index in the block]`.
  const storedAt: unknown = Array.isArray(location) ? location[0] : undefined;
  if (!isCount(storedAt)) {
    throw new Error("Bulletin returned a store location that does not start with a block number.");
  }
  return { block, retentionPeriod, storedAt };
}
