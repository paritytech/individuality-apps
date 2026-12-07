// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * How long Bulletin retains a blob, and when its keeper has to read the chain
 * again.
 *
 * `TransactionStorage.TransactionByContentHash` maps a content hash to the
 * block of its newest store or renewal. At block n the pallet drops the
 * transactions of block n - RetentionPeriod - 1, so Bulletin retains a blob
 * stored at block B through block B + RetentionPeriod. The retention of one
 * blob only moves later: a newer store replaces the location, and nothing
 * moves it back.
 *
 * Retention is counted in blocks, and a keeper waits on the device clock.
 * Bulletin makes at most one block per relay chain slot, so a number of blocks
 * takes at least that many slots. The conversion uses that minimum: the time
 * it gives is the earliest moment the due block can arrive, and slower blocks
 * only move the real moment later. The time is a duration added to the device
 * clock at the check, so a device clock that is wrong by a constant amount
 * does not change it.
 */

/** The shortest time between two Bulletin blocks: one relay chain slot. */
export const BULLETIN_MIN_BLOCK_MS = 6_000;

/** Bulletin blocks in a day, at the minimum block time. */
export const BLOCKS_PER_DAY = (24 * 60 * 60 * 1000) / BULLETIN_MIN_BLOCK_MS;

/** The renew window when a caller names none: 5 days. */
export const DEFAULT_RENEW_WINDOW_BLOCKS = 5 * BLOCKS_PER_DAY;

/**
 * The shortest wait between two chain reads. It covers the early wake-ups that
 * slower blocks cause, and the read after a store that Bulletin does not show.
 */
export const MIN_RECHECK_MS = 60 * 60 * 1000;

/** The wait while a blob is due: after a store failed, the time before the next attempt. */
export const DUE_RECHECK_MS = 6 * 60 * 60 * 1000;

/** The wait when there is nothing to store again, such as a blob that Bulletin does not have. Only a new publish changes that. */
export const IDLE_RECHECK_MS = 24 * 60 * 60 * 1000;

/** Bulletin's state at its best block, for one content hash. */
export interface BulletinReading {
  /** The best block number. */
  readonly block: number;
  /** `TransactionStorage.RetentionPeriod`, in blocks. */
  readonly retentionPeriod: number;
  /** The block of the newest store of the content hash. Null when Bulletin does not have it. */
  readonly storedAt: number | null;
}

/**
 * - `retained`: Bulletin retains the blob for longer than the renew window.
 * - `due`: the blob is inside the renew window, where its keeper stores it again.
 * - `missing`: Bulletin does not have the blob.
 */
export const RETENTION_STATES = ["retained", "due", "missing"] as const;
export type RetentionState = (typeof RETENTION_STATES)[number];

export interface Retention {
  readonly state: RetentionState;
  /** The last block that retains the blob. Null when it is not retained. */
  readonly retainedThroughBlock: number | null;
  /** The earliest time on the device clock, in epoch milliseconds, when another chain read is needed. */
  readonly nextCheckAtMs: number;
}

/**
 * The retention of the blob at `reading`, seen at `nowMs` on the device clock.
 * The blob is due when `renewWindowBlocks` of retention or less remain. With a
 * window as long as the retention period or longer, a blob is always due.
 */
export function retentionOf(
  reading: BulletinReading,
  nowMs: number,
  renewWindowBlocks: number = DEFAULT_RENEW_WINDOW_BLOCKS,
): Retention {
  if (reading.storedAt == null) {
    return { state: "missing", retainedThroughBlock: null, nextCheckAtMs: nowMs + IDLE_RECHECK_MS };
  }

  const retainedThroughBlock = reading.storedAt + reading.retentionPeriod;
  const dueBlock = retainedThroughBlock - renewWindowBlocks;
  if (reading.block >= dueBlock) {
    return { state: "due", retainedThroughBlock, nextCheckAtMs: nowMs + DUE_RECHECK_MS };
  }
  const earliestDueInMs = (dueBlock - reading.block) * BULLETIN_MIN_BLOCK_MS;
  return {
    state: "retained",
    retainedThroughBlock,
    nextCheckAtMs: nowMs + Math.max(MIN_RECHECK_MS, earliestDueInMs),
  };
}
