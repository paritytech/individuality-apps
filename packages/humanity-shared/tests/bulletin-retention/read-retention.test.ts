// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import { beforeEach, describe, expect, it, vi } from "vitest";

import { readBulletin } from "@humanity/shared/bulletin-retention/read-retention.ts";

const DIGEST = `0x${"aa".repeat(32)}` as const;
const BEST = { at: "best" };

const chain = vi.hoisted(() => ({
  block: 70_000 as unknown,
  retentionPeriod: 201_600 as unknown,
  location: undefined as unknown,
  /** The arguments of each storage read, in order. */
  reads: [] as unknown[][],
}));

vi.mock("@humanity/shared/chain/bulletin-client.ts", () => {
  /** A storage entry whose read answers with `answer()`. */
  const entry = (answer: () => unknown) => ({
    getValue: (...args: unknown[]) => {
      chain.reads.push(args);
      return Promise.resolve(answer());
    },
  });
  return {
    getBulletinApi: () =>
      Promise.resolve({
        query: {
          System: { Number: entry(() => chain.block) },
          TransactionStorage: {
            RetentionPeriod: entry(() => chain.retentionPeriod),
            TransactionByContentHash: entry(() => chain.location),
          },
        },
      }),
  };
});

describe("readBulletin", () => {
  beforeEach(() => {
    chain.block = 70_000;
    chain.retentionPeriod = 201_600;
    chain.location = undefined;
    chain.reads = [];
  });

  it("reads the block, the retention period and the hash's store block at the best block", async () => {
    chain.location = [40_000, 3];
    expect(await readBulletin(DIGEST)).toEqual({ block: 70_000, retentionPeriod: 201_600, storedAt: 40_000 });
    expect(chain.reads).toEqual([[BEST], [BEST], [DIGEST, BEST]]);
  });

  it("reads a hash that Bulletin does not have as not stored", async () => {
    expect(await readBulletin(DIGEST)).toEqual({ block: 70_000, retentionPeriod: 201_600, storedAt: null });
  });

  it("rejects a block number or a retention period that is not a number", async () => {
    chain.block = 70_000n;
    await expect(readBulletin(DIGEST)).rejects.toThrow("not a number");
    chain.block = 70_000;
    chain.retentionPeriod = undefined;
    await expect(readBulletin(DIGEST)).rejects.toThrow("not a number");
  });

  it("rejects a store location that does not start with a block number", async () => {
    for (const location of [{ block: 40_000, index: 3 }, ["40000", 3], null]) {
      chain.location = location;
      await expect(readBulletin(DIGEST)).rejects.toThrow("store location");
    }
  });
});
