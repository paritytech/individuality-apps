// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * The pallet constants the standing uses, kept per chain and runtime: a
 * constant changes only with a runtime upgrade, so one read holds until
 * `spec_version` moves. The policy (`constantsFor`) is pure, and the holder
 * (`constantsCache`) keeps one entry in memory. It reads and writes no
 * storage: a product that wants the entry across a cold start stores
 * `snapshot()` where it keeps its own, and hands it back as `stored`, which
 * is parsed as untrusted.
 *
 * The tier (threshold and grace ratio) is not here: it moves every session
 * and is read with the row, at the row's block.
 */

/** The constants, in the units the chain stores them. */
export interface StandingConstants {
  /** `Game.NonPlayingKickoutTime`, in blocks. */
  kickoutDelayBlocks: number
}

export interface ConstantsEntry {
  /** The genesis hash of the chain the constants were read from. */
  genesis: string
  /** The `spec_version` of the runtime they were read from. */
  specVersion: number
  constants: StandingConstants
}

/** The runtime a caller sees now; `specVersion` null while it is unread. */
export interface RuntimeSeen {
  genesis: string
  specVersion: number | null
}

const count = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= 0

/** A stored entry, or null for none or one that does not parse. */
export function parseConstantsEntry(stored: unknown): ConstantsEntry | null {
  if (typeof stored !== "object" || stored === null) return null
  const { genesis, specVersion, constants } = stored as Record<string, unknown>
  if (typeof genesis !== "string" || genesis === "" || !count(specVersion)) return null
  if (typeof constants !== "object" || constants === null) return null
  const { kickoutDelayBlocks } = constants as Record<string, unknown>
  if (!count(kickoutDelayBlocks)) return null
  return { genesis, specVersion, constants: { kickoutDelayBlocks } }
}

/**
 * The constants of `entry` if they hold for the runtime seen: the same chain,
 * and the same `spec_version`. While the version is unread the entry of the
 * same chain is served, so a cold start draws from it; null for another
 * chain, another runtime, or no entry.
 */
export function constantsFor(entry: ConstantsEntry | null, seen: RuntimeSeen): StandingConstants | null {
  if (entry === null || entry.genesis !== seen.genesis) return null
  if (seen.specVersion !== null && entry.specVersion !== seen.specVersion) return null
  return entry.constants
}

export interface ConstantsCache {
  get(seen: RuntimeSeen): StandingConstants | null
  put(entry: ConstantsEntry): void
  /** The entry held, for a product to store; null for none. */
  snapshot(): ConstantsEntry | null
}

/** One entry in memory, started from what a product stored, if anything. */
export function constantsCache(stored?: unknown): ConstantsCache {
  let entry = parseConstantsEntry(stored)
  return {
    get: (seen) => constantsFor(entry, seen),
    put(next) {
      entry = next
    },
    snapshot: () => entry,
  }
}
