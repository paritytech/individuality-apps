// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * How long a block takes, measured between two blocks whose timestamps were
 * read. The kickout delay is counted in blocks, so the removal date is this
 * times the blocks left: an estimate, worded "around". No block time is
 * assumed: until two samples are far enough apart there is none, and no date
 * is shown.
 */
export interface BlockSample {
  number: number
  timestampMs: number
}

/** Samples closer than this say too little: one late block would move the date by days. */
export const MIN_BLOCK_SPAN = 50

/** Milliseconds per block between the two samples, in either order; null when they are too close or disagree. */
export function blockTimeBetween(a: BlockSample, b: BlockSample, minBlockSpan = MIN_BLOCK_SPAN): number | null {
  const blocks = Math.abs(b.number - a.number)
  const elapsed = (b.timestampMs - a.timestampMs) * Math.sign(b.number - a.number)
  if (blocks < Math.max(minBlockSpan, 1) || !Number.isFinite(elapsed) || elapsed <= 0) return null
  return elapsed / blocks
}

export interface BlockTimeMeter {
  /** Takes the block of a read: every standing read is a sample. */
  sample(block: BlockSample): void
  /** Null until two samples are far enough apart. */
  blockTimeMs(): number | null
}

/**
 * Keeps the oldest and the newest sample of one chain in memory, and measures
 * between them. A sample older than the oldest (a chain that started over)
 * starts the measure again.
 */
export function blockTimeMeter(minBlockSpan = MIN_BLOCK_SPAN): BlockTimeMeter {
  let oldest: BlockSample | null = null
  let newest: BlockSample | null = null
  return {
    sample(block) {
      if (oldest === null || newest === null || block.number < oldest.number) {
        oldest = block
        newest = block
      } else if (block.number > newest.number) {
        newest = block
      }
    },
    blockTimeMs() {
      return oldest === null || newest === null ? null : blockTimeBetween(oldest, newest, minBlockSpan)
    },
  }
}
