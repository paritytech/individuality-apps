// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { AvatarRetentionRecord } from "@humanity/shared/avatar/avatar-retention-cache.ts";
import {
  BULLETIN_MIN_BLOCK_MS,
  DUE_RECHECK_MS,
  IDLE_RECHECK_MS,
  DEFAULT_RENEW_WINDOW_BLOCKS,
  type BulletinReading,
} from "@humanity/shared/bulletin-retention/retention.ts";
import type { StoreOutcome } from "@humanity/shared/bulletin-retention/store-again.ts";

import { createAvatarTracker, TICK_MS, type AvatarTrackerDeps } from "../src/avatar-tracker.ts";

const NOW = 1_800_000_000_000;
const RETENTION = 201_600;
/** The first block at which an avatar stored at block 1,000 is due. */
const DUE_BLOCK = 1_000 + RETENTION - DEFAULT_RENEW_WINDOW_BLOCKS;
const DIGEST_A = `0x${"aa".repeat(32)}` as const;
const DIGEST_B = `0x${"bb".repeat(32)}` as const;

/** A fake host: what each read and the store return, and how often the tracker used them. */
function fakeHost() {
  const host = {
    now: NOW,
    bulletin: true,
    name: "dave.01" as string | null,
    /** The avatar digest in the profile record of each name. */
    avatars: { "dave.01": DIGEST_A } as Record<string, `0x${string}` | null>,
    reading: { block: 50_000, retentionPeriod: RETENTION, storedAt: 1_000 } as BulletinReading,
    /** What a store answers. A successful one moves the avatar's store block to `storedAtAfterStore`. */
    storeOutcome: { ok: true } as StoreOutcome,
    storedAtAfterStore: null as number | null,
    storeTakesMs: 0,
    cache: null as AvatarRetentionRecord | null,
    recordReads: [] as string[],
    bulletinReads: [] as string[],
    stores: [] as string[],
    releases: 0,
    failRecordRead: false,
  };
  const deps: AvatarTrackerDeps = {
    hasBulletin: () => host.bulletin,
    resolveName: () => Promise.resolve(host.name),
    readAvatarDigest: (name) => {
      host.recordReads.push(name);
      return host.failRecordRead ? Promise.reject(new Error("Asset Hub is unreachable")) : Promise.resolve(host.avatars[name] ?? null);
    },
    readBulletin: (digest) => {
      host.bulletinReads.push(digest);
      return Promise.resolve(host.reading);
    },
    storeAgain: (digest) => {
      host.stores.push(digest);
      host.now += host.storeTakesMs;
      if (host.storeOutcome.ok && host.storedAtAfterStore != null) {
        host.reading = { ...host.reading, storedAt: host.storedAtAfterStore };
      }
      return Promise.resolve(host.storeOutcome);
    },
    releaseChains: () => {
      host.releases += 1;
    },
    readCache: () => Promise.resolve(host.cache),
    writeCache: (record) => {
      host.cache = record;
      return Promise.resolve();
    },
    now: () => host.now,
  };
  const chainReads = () => host.recordReads.length + host.bulletinReads.length;
  return { host, deps, chainReads };
}

describe("avatar tracker check", () => {
  it("reads the record and Bulletin, and stores when the next read is needed", async () => {
    const { host, deps } = fakeHost();
    const record = await createAvatarTracker(deps).check();

    expect(record).toEqual({
      name: "dave.01",
      digest: DIGEST_A,
      state: "retained",
      retainedThroughBlock: 1_000 + RETENTION,
      checkedAtMs: NOW,
      nextCheckAtMs: NOW + (DUE_BLOCK - 50_000) * BULLETIN_MIN_BLOCK_MS,
    });
    expect(host.cache).toEqual(record);
    expect(host.recordReads).toEqual(["dave.01"]);
    expect(host.bulletinReads).toEqual([DIGEST_A]);
    expect(host.stores).toHaveLength(0);
  });

  it("reads no chain before the stored time", async () => {
    const { host, deps, chainReads } = fakeHost();
    const tracker = createAvatarTracker(deps);
    const first = await tracker.check();
    const readsAfterFirst = chainReads();

    host.now = (first?.nextCheckAtMs ?? 0) - 1;
    expect(await tracker.check()).toEqual(first);
    expect(chainReads()).toBe(readsAfterFirst);
  });

  it("reads the chains again when the stored time arrives", async () => {
    const { host, deps, chainReads } = fakeHost();
    const tracker = createAvatarTracker(deps);
    const first = await tracker.check();
    const readsAfterFirst = chainReads();

    host.now = first?.nextCheckAtMs ?? 0;
    host.reading = { ...host.reading, block: DUE_BLOCK - 1 };
    const second = await tracker.check();
    expect(chainReads()).toBeGreaterThan(readsAfterFirst);
    expect(second?.state).toBe("retained");
    expect(second?.checkedAtMs).toBe(host.now);
  });

  it("reads the chains again when the device clock is before the stored check", async () => {
    const { host, deps, chainReads } = fakeHost();
    const tracker = createAvatarTracker(deps);
    await tracker.check();
    const readsAfterFirst = chainReads();

    host.now = NOW - 1;
    await tracker.check();
    expect(chainReads()).toBeGreaterThan(readsAfterFirst);
    expect(host.cache?.checkedAtMs).toBe(NOW - 1);
  });

  it("reads the record of the full name once the host reports it as primary", async () => {
    const { host, deps } = fakeHost();
    const tracker = createAvatarTracker(deps);
    await tracker.check();

    host.name = "dave";
    host.avatars["dave"] = DIGEST_B;
    host.reading = { ...host.reading, storedAt: 40_000 };
    const record = await tracker.check();
    expect(record?.name).toBe("dave");
    expect(record?.digest).toBe(DIGEST_B);
    expect(record?.retainedThroughBlock).toBe(40_000 + RETENTION);
    expect(host.recordReads).toEqual(["dave.01", "dave"]);
    expect(host.bulletinReads).toEqual([DIGEST_A, DIGEST_B]);
  });

  it("does not read Bulletin when the record has no avatar, and looks again a day later", async () => {
    const { host, deps } = fakeHost();
    host.avatars = { "dave.01": null };
    const record = await createAvatarTracker(deps).check();
    expect(record).toEqual({
      name: "dave.01",
      digest: null,
      state: "none",
      retainedThroughBlock: null,
      checkedAtMs: NOW,
      nextCheckAtMs: NOW + IDLE_RECHECK_MS,
    });
    expect(host.bulletinReads).toHaveLength(0);
  });

  it("does nothing while the person has no name", async () => {
    const { host, deps, chainReads } = fakeHost();
    host.name = null;
    expect(await createAvatarTracker(deps).check()).toBeNull();
    expect(chainReads()).toBe(0);
    expect(host.cache).toBeNull();
    expect(host.releases).toBe(0);
  });

  it("rejects when a chain read fails and leaves the stored record alone", async () => {
    const { host, deps } = fakeHost();
    const tracker = createAvatarTracker(deps);
    const first = await tracker.check();

    host.now = first?.nextCheckAtMs ?? 0;
    host.failRecordRead = true;
    await expect(tracker.check()).rejects.toThrow("Asset Hub is unreachable");
    expect(host.cache).toEqual(first);
  });

  it("closes the chain connections after each pass that read the chains, and not after another pass", async () => {
    const { host, deps } = fakeHost();
    const tracker = createAvatarTracker(deps);
    const first = await tracker.check();
    expect(host.releases).toBe(1);

    host.now = (first?.nextCheckAtMs ?? 0) - 1;
    await tracker.check();
    expect(host.releases).toBe(1);

    host.now = first?.nextCheckAtMs ?? 0;
    host.failRecordRead = true;
    await expect(tracker.check()).rejects.toThrow();
    expect(host.releases).toBe(2);
  });

  it("shares one pass between checks that overlap", async () => {
    const { host, deps } = fakeHost();
    const tracker = createAvatarTracker(deps);
    const [first, second] = await Promise.all([tracker.check(), tracker.check()]);
    expect(first).toEqual(second);
    expect(host.recordReads).toEqual(["dave.01"]);
  });
});

describe("avatar tracker store", () => {
  it("stores a due avatar again and records the new retention", async () => {
    const { host, deps } = fakeHost();
    host.reading = { ...host.reading, block: DUE_BLOCK };
    host.storedAtAfterStore = DUE_BLOCK + 2;
    host.storeTakesMs = 90_000;
    const record = await createAvatarTracker(deps).check();

    expect(host.stores).toEqual([DIGEST_A]);
    expect(host.bulletinReads).toEqual([DIGEST_A, DIGEST_A]);
    const dueBlockAfterStore = DUE_BLOCK + 2 + RETENTION - DEFAULT_RENEW_WINDOW_BLOCKS;
    expect(record).toEqual({
      name: "dave.01",
      digest: DIGEST_A,
      state: "retained",
      retainedThroughBlock: DUE_BLOCK + 2 + RETENTION,
      checkedAtMs: NOW + 90_000,
      nextCheckAtMs: NOW + 90_000 + (dueBlockAfterStore - DUE_BLOCK) * BULLETIN_MIN_BLOCK_MS,
    });
    expect(host.cache).toEqual(record);
  });

  it("stores an avatar that is due by the renew window it was created with", async () => {
    const { host, deps } = fakeHost();
    host.storedAtAfterStore = 50_002;
    // Stored at block 1,000 and read at block 50,000: retained by the default window, due by this one.
    const record = await createAvatarTracker(deps, RETENTION - 40_000).check();
    expect(host.stores).toEqual([DIGEST_A]);
    expect(record?.state).toBe("retained");
    expect(record?.retainedThroughBlock).toBe(50_002 + RETENTION);
  });

  it("leaves the avatar due after a failed store and tries again after the wait", async () => {
    const { host, deps } = fakeHost();
    host.reading = { ...host.reading, block: DUE_BLOCK };
    host.storeOutcome = { ok: false, reason: "the host did not store the blob: Rejected" };
    const tracker = createAvatarTracker(deps);
    const first = await tracker.check();

    expect(first?.state).toBe("due");
    expect(first?.nextCheckAtMs).toBe(NOW + DUE_RECHECK_MS);
    expect(host.stores).toEqual([DIGEST_A]);
    expect(host.bulletinReads).toEqual([DIGEST_A]);

    host.now = NOW + DUE_RECHECK_MS - 1;
    await tracker.check();
    expect(host.stores).toHaveLength(1);

    host.now = NOW + DUE_RECHECK_MS;
    host.storeOutcome = { ok: true };
    host.storedAtAfterStore = DUE_BLOCK + 9;
    expect((await tracker.check())?.state).toBe("retained");
    expect(host.stores).toHaveLength(2);
  });
});

describe("avatar tracker timer", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("checks at start and then every tick, reading the chains only when needed", async () => {
    const { host, deps, chainReads } = fakeHost();
    const tracker = createAvatarTracker(deps);
    tracker.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(host.cache?.state).toBe("retained");
    const readsAfterStart = chainReads();

    host.now = NOW + TICK_MS;
    await vi.advanceTimersByTimeAsync(TICK_MS);
    expect(chainReads()).toBe(readsAfterStart);

    host.now = host.cache?.nextCheckAtMs ?? 0;
    await vi.advanceTimersByTimeAsync(TICK_MS);
    expect(chainReads()).toBeGreaterThan(readsAfterStart);

    tracker.stop();
    const readsAfterStop = chainReads();
    host.now += 10 * IDLE_RECHECK_MS;
    await vi.advanceTimersByTimeAsync(3 * TICK_MS);
    expect(chainReads()).toBe(readsAfterStop);
  });

  it("does not start on a network without a Bulletin chain", async () => {
    const { host, deps, chainReads } = fakeHost();
    host.bulletin = false;
    createAvatarTracker(deps).start();
    await vi.advanceTimersByTimeAsync(3 * TICK_MS);
    expect(chainReads()).toBe(0);
    expect(host.cache).toBeNull();
  });

  it("keeps ticking after a failed check", async () => {
    const { host, deps } = fakeHost();
    host.failRecordRead = true;
    const tracker = createAvatarTracker(deps);
    tracker.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(host.cache).toBeNull();

    host.failRecordRead = false;
    await vi.advanceTimersByTimeAsync(TICK_MS);
    expect(host.cache?.state).toBe("retained");
    tracker.stop();
  });
});
