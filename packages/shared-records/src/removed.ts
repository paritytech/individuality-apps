// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * THE MEMBERSHIP THAT ENDED: Humanity's record that the player's Membership
 * on a network was removed, for Jollity to read.
 *
 * A member who is kicked out or offboards loses the score row and keeps only
 * a suspended key in the Membership ring. Humanity holds that key and sees
 * it; Jollity's chat worker holds no key, and to it the account reads as a
 * new player, or as a candidate once it takes a seat again. So Humanity
 * writes this record under `HUMANITY_REMOVED_KEY` in its own storage when it
 * sees the Membership removed, and Jollity reads it through a storage grant
 * and never writes it.
 *
 * The record is scoped by the People chain's genesis hash and names the game
 * account, so a network that started over, another network, or another
 * account is not held to it. It is no ledger of the chain: the chain stays
 * the authority, and Humanity clears the entry as soon as it sees a score
 * row with a recognition again (`rowClearsRemoved`), which a removed account
 * cannot have.
 *
 * The record is JSON under the key: one entry per genesis hash, null or
 * absent for none.
 */
import type { JSONStorage } from "./game-registration-store"

/** Humanity's record, under this key in Humanity's host storage. */
export const HUMANITY_REMOVED_KEY = "humanity.removed"

/** One network's entry. */
export interface RemovedRecord {
  /** The game account whose Membership was removed, SS58. */
  account: string
  /** When Humanity first saw it, in device-clock milliseconds. */
  at: number
}

/** The network and account an entry is read for. */
export interface RemovedScope {
  /** The People chain's genesis hash. */
  genesis: string
  /** The game account, SS58. */
  account: string
}

/** Every entry, by genesis hash in lower case. */
export type RemovedRecords = Record<string, RemovedRecord>

const GENESIS = /^0x[0-9a-f]+$/i

/** What is stored, with every entry that does not parse left out. */
export function parseRemovedRecords(stored: unknown): RemovedRecords {
  if (stored == null || typeof stored !== "object" || Array.isArray(stored)) return {}
  const records: RemovedRecords = {}
  for (const [genesis, entry] of Object.entries(stored)) {
    if (!GENESIS.test(genesis) || entry == null || typeof entry !== "object") continue
    const { account, at } = entry as Record<string, unknown>
    if (typeof account !== "string" || account === "" || typeof at !== "number" || !Number.isFinite(at)) continue
    records[genesis.toLowerCase()] = { account, at }
  }
  return records
}

/** The entry of `scope` in what is stored, or null: none, another account's, or one that does not parse. */
export function removedRecordFor(stored: unknown, scope: RemovedScope): RemovedRecord | null {
  const record = parseRemovedRecords(stored)[scope.genesis.toLowerCase()]
  return record !== undefined && record.account === scope.account ? record : null
}

/**
 * Whether a `Score.Participants` row with this recognition ends the record:
 * any recognition but `NotRecognized`. A removed account has no row, or a
 * candidate's once it takes a seat again, so a row that is recognised, or
 * suspended with its personal id, says the record is wrong for this chain.
 */
export function rowClearsRemoved(recognition: string | null | undefined): boolean {
  return recognition != null && recognition !== "NotRecognized"
}

export interface RemovedStore {
  /** The entry of `scope`, or null: none, or no storage to read. Rejects when the storage does. */
  read(scope: RemovedScope): Promise<RemovedRecord | null>
  /**
   * Records the Membership of `scope` as removed. An entry already there for
   * the same account keeps its time. A storage that cannot write drops it.
   */
  markRemoved(scope: RemovedScope, atMs: number): Promise<void>
  /** Clears the entry of `scope`'s network, whichever account it names. */
  clear(scope: Pick<RemovedScope, "genesis">): Promise<void>
}

/** A store over whatever `open` hands back: null when the product has no storage right now. */
export function removedStore(open: () => Promise<JSONStorage | null>): RemovedStore {
  let writing: Promise<void> = Promise.resolve()
  const write = (change: (records: RemovedRecords) => RemovedRecords | null): Promise<void> => {
    const next = writing.then(async () => {
      const storage = await open()
      if (storage?.writeJSON == null) return
      const changed = change(parseRemovedRecords(await storage.readJSON(HUMANITY_REMOVED_KEY)))
      if (changed !== null) await storage.writeJSON(HUMANITY_REMOVED_KEY, changed)
    })
    writing = next.catch(() => undefined)
    return next
  }
  return {
    async read(scope) {
      const storage = await open()
      return storage ? removedRecordFor(await storage.readJSON(HUMANITY_REMOVED_KEY), scope) : null
    },
    markRemoved(scope, atMs) {
      return write((records) => {
        const genesis = scope.genesis.toLowerCase()
        if (!GENESIS.test(genesis) || records[genesis]?.account === scope.account) return null
        return { ...records, [genesis]: { account: scope.account, at: atMs } }
      })
    },
    clear(scope) {
      return write((records) => {
        const genesis = scope.genesis.toLowerCase()
        if (records[genesis] === undefined) return null
        return Object.fromEntries(Object.entries(records).filter(([key]) => key !== genesis))
      })
    },
  }
}
