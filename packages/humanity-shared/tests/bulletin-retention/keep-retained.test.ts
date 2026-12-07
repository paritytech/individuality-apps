// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import { describe, expect, it } from "vitest";

import { keepRetained, type KeepDeps } from "@humanity/shared/bulletin-retention/keep-retained.ts";
import {
  BULLETIN_MIN_BLOCK_MS,
  DUE_RECHECK_MS,
  IDLE_RECHECK_MS,
  MIN_RECHECK_MS,
  DEFAULT_RENEW_WINDOW_BLOCKS,
  type BulletinReading,
} from "@humanity/shared/bulletin-retention/retention.ts";
import type { StoreOutcome } from "@humanity/shared/bulletin-retention/store-again.ts";

const NOW = 1_800_000_000_000;
const RETENTION = 201_600;
/** The first block at which a blob stored at block 1,000 is due. */
const DUE_BLOCK = 1_000 + RETENTION - DEFAULT_RENEW_WINDOW_BLOCKS;
const DIGEST = `0x${"aa".repeat(32)}` as const;

/** A fake chain and host: what a read and a store answer, and how often the keeper used them. */
function fakeChain() {
  const chain = {
    now: NOW,
    reading: { block: 50_000, retentionPeriod: RETENTION, storedAt: 1_000 } as BulletinReading,
    /** What a store answers. A successful one moves the blob's store block to `storedAtAfterStore`. */
    storeOutcome: { ok: true } as StoreOutcome,
    storedAtAfterStore: null as number | null,
    storeTakesMs: 0,
    reads: [] as string[],
    stores: [] as string[],
  };
  const deps: KeepDeps = {
    readBulletin: (digest) => {
      chain.reads.push(digest);
      return Promise.resolve(chain.reading);
    },
    storeAgain: (digest) => {
      chain.stores.push(digest);
      chain.now += chain.storeTakesMs;
      if (chain.storeOutcome.ok && chain.storedAtAfterStore != null) {
        chain.reading = { ...chain.reading, storedAt: chain.storedAtAfterStore };
      }
      return Promise.resolve(chain.storeOutcome);
    },
    now: () => chain.now,
  };
  return { chain, deps };
}

describe("keepRetained", () => {
  it("reads once and does not store a blob that is not due", async () => {
    const { chain, deps } = fakeChain();
    expect(await keepRetained(DIGEST, deps)).toEqual({
      state: "retained",
      retainedThroughBlock: 1_000 + RETENTION,
      nextCheckAtMs: NOW + (DUE_BLOCK - 50_000) * BULLETIN_MIN_BLOCK_MS,
      checkedAtMs: NOW,
      store: null,
    });
    expect(chain.reads).toEqual([DIGEST]);
    expect(chain.stores).toHaveLength(0);
  });

  it("stores a blob that is due by the window that the caller names", async () => {
    const { chain, deps } = fakeChain();
    chain.storedAtAfterStore = 50_002;
    // Stored at block 1,000 and read at block 50,000: due when 40,000 blocks after the store is too late.
    const kept = await keepRetained(DIGEST, deps, RETENTION - 40_000);
    expect(chain.stores).toEqual([DIGEST]);
    expect(kept.state).toBe("retained");
    expect(kept.store).toEqual({ outcome: "stored" });
  });

  it("does not store a blob that Bulletin does not have", async () => {
    const { chain, deps } = fakeChain();
    chain.reading = { ...chain.reading, storedAt: null };
    expect(await keepRetained(DIGEST, deps)).toEqual({
      state: "missing",
      retainedThroughBlock: null,
      nextCheckAtMs: NOW + IDLE_RECHECK_MS,
      checkedAtMs: NOW,
      store: null,
    });
    expect(chain.stores).toHaveLength(0);
  });

  it("stores a due blob again and answers with the retention of the new store", async () => {
    const { chain, deps } = fakeChain();
    chain.reading = { ...chain.reading, block: DUE_BLOCK };
    chain.storedAtAfterStore = DUE_BLOCK + 2;
    chain.storeTakesMs = 90_000;

    const dueBlockAfterStore = DUE_BLOCK + 2 + RETENTION - DEFAULT_RENEW_WINDOW_BLOCKS;
    expect(await keepRetained(DIGEST, deps)).toEqual({
      state: "retained",
      retainedThroughBlock: DUE_BLOCK + 2 + RETENTION,
      // The time of the confirming read, which is after the store.
      checkedAtMs: NOW + 90_000,
      nextCheckAtMs: NOW + 90_000 + (dueBlockAfterStore - DUE_BLOCK) * BULLETIN_MIN_BLOCK_MS,
      store: { outcome: "stored" },
    });
    expect(chain.stores).toEqual([DIGEST]);
    expect(chain.reads).toEqual([DIGEST, DIGEST]);
  });

  it("leaves the blob due after a failed store, without a second read", async () => {
    const { chain, deps } = fakeChain();
    chain.reading = { ...chain.reading, block: DUE_BLOCK };
    chain.storeOutcome = { ok: false, reason: "the host did not store the blob: Rejected" };
    expect(await keepRetained(DIGEST, deps)).toEqual({
      state: "due",
      retainedThroughBlock: 1_000 + RETENTION,
      nextCheckAtMs: NOW + DUE_RECHECK_MS,
      checkedAtMs: NOW,
      store: { outcome: "failed", reason: "the host did not store the blob: Rejected" },
    });
    expect(chain.reads).toEqual([DIGEST]);
  });

  it("counts a store that rejects as a failed store", async () => {
    const { chain, deps } = fakeChain();
    chain.reading = { ...chain.reading, block: DUE_BLOCK };
    deps.storeAgain = () => Promise.reject(new Error("no preimage manager"));
    const kept = await keepRetained(DIGEST, deps);
    expect(kept.state).toBe("due");
    expect(kept.nextCheckAtMs).toBe(NOW + DUE_RECHECK_MS);
    expect(kept.store).toEqual({ outcome: "failed", reason: "no preimage manager" });
  });

  it("gives the shortest wait when Bulletin still shows the earlier store", async () => {
    const { chain, deps } = fakeChain();
    chain.reading = { ...chain.reading, block: DUE_BLOCK };
    const kept = await keepRetained(DIGEST, deps);
    expect(kept.state).toBe("due");
    expect(kept.nextCheckAtMs).toBe(NOW + MIN_RECHECK_MS);
    expect(kept.store).toEqual({ outcome: "unconfirmed" });
  });

  it("rejects when a read fails, also after a store", async () => {
    const { chain, deps } = fakeChain();
    chain.reading = { ...chain.reading, block: DUE_BLOCK };
    const readBulletin = deps.readBulletin;
    let reads = 0;
    deps.readBulletin = (digest) => {
      reads += 1;
      return reads === 2 ? Promise.reject(new Error("Bulletin is unreachable")) : readBulletin(digest);
    };
    await expect(keepRetained(DIGEST, deps)).rejects.toThrow("Bulletin is unreachable");
    expect(chain.stores).toEqual([DIGEST]);
  });
});
