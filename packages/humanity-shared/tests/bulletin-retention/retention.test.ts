// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import { describe, expect, it } from "vitest";

import {
  BLOCKS_PER_DAY,
  BULLETIN_MIN_BLOCK_MS,
  DUE_RECHECK_MS,
  IDLE_RECHECK_MS,
  MIN_RECHECK_MS,
  DEFAULT_RENEW_WINDOW_BLOCKS,
  retentionOf,
  type BulletinReading,
} from "@humanity/shared/bulletin-retention/retention.ts";

const NOW = 1_800_000_000_000;
/** Paseo's and previewnet's retention period: 14 days of 6 s blocks. */
const RETENTION = 201_600;
const STORED_AT = 1_000;
const DUE_BLOCK = STORED_AT + RETENTION - DEFAULT_RENEW_WINDOW_BLOCKS;

const reading = (block: number, storedAt: number | null = STORED_AT): BulletinReading => ({
  block,
  retentionPeriod: RETENTION,
  storedAt,
});

describe("retentionOf", () => {
  it("retains a blob through its store block plus the retention period", () => {
    const retention = retentionOf(reading(STORED_AT), NOW);
    expect(retention.state).toBe("retained");
    expect(retention.retainedThroughBlock).toBe(STORED_AT + RETENTION);
  });

  it("gives the earliest time the due block can arrive", () => {
    const block = 50_000;
    expect(retentionOf(reading(block), NOW).nextCheckAtMs).toBe(NOW + (DUE_BLOCK - block) * BULLETIN_MIN_BLOCK_MS);
  });

  it("is due once the renew window or less remains", () => {
    expect(retentionOf(reading(DUE_BLOCK - 1), NOW).state).toBe("retained");
    expect(retentionOf(reading(DUE_BLOCK), NOW)).toEqual({
      state: "due",
      retainedThroughBlock: STORED_AT + RETENTION,
      nextCheckAtMs: NOW + DUE_RECHECK_MS,
    });
    expect(retentionOf(reading(STORED_AT + RETENTION + 5), NOW).state).toBe("due");
  });

  it("uses the renew window that the caller names", () => {
    expect(DEFAULT_RENEW_WINDOW_BLOCKS).toBe(5 * BLOCKS_PER_DAY);
    const twoDaysBeforeDue = reading(DUE_BLOCK - 2 * BLOCKS_PER_DAY);
    expect(retentionOf(twoDaysBeforeDue, NOW).state).toBe("retained");
    expect(retentionOf(twoDaysBeforeDue, NOW, 7 * BLOCKS_PER_DAY).state).toBe("due");
    expect(retentionOf(reading(DUE_BLOCK), NOW, 3 * BLOCKS_PER_DAY)).toEqual({
      state: "retained",
      retainedThroughBlock: STORED_AT + RETENTION,
      nextCheckAtMs: NOW + 2 * BLOCKS_PER_DAY * BULLETIN_MIN_BLOCK_MS,
    });
  });

  it("waits at least the minimum between two reads when the due block is close", () => {
    expect(retentionOf(reading(DUE_BLOCK - 1), NOW).nextCheckAtMs).toBe(NOW + MIN_RECHECK_MS);
  });

  it("reports a blob that Bulletin does not have as missing", () => {
    expect(retentionOf(reading(60_000, null), NOW)).toEqual({
      state: "missing",
      retainedThroughBlock: null,
      nextCheckAtMs: NOW + IDLE_RECHECK_MS,
    });
  });
});
