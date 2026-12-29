// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * THE RESTORE ON ITS WAY: Humanity's mark that it is sending, or has just
 * sent, the restore of the player's suspended Membership
 * (`Score.register(None)`), for Jollity's chat worker to read.
 *
 * The restore and the worker's automatic sign-up are signed by the same game
 * account on the same fee-free participant origin, whose allowance takes one
 * transaction at a time (`ACCOUNT_PARTICIPANT_RECOVERY` with no headroom,
 * `OperationAllowedOneTimeExcess` in individuality-community's
 * runtimes/next-people-paseo/src/lib.rs) and recovers over a few blocks. A
 * sign-up that meets a spent allowance is refused with `Payment`, which the
 * sign-up's retry policy reads as refused for good, and the worker tries a
 * game only a few times, minutes apart. So the two never overlap: Humanity
 * writes this mark before it signs the restore, and the worker holds its
 * automatic sign-up while the mark is open, and for a few blocks after the
 * restore went out (`RESTORE_SENT_TTL_MS`); Humanity, for its part, sends the
 * restore only while no sign-up of any surface is on its way (the game
 * registration record), which it reads after writing the mark, so whichever
 * of the two checks last sees the other.
 *
 * The mark is scoped by the People chain's genesis hash and names the game
 * account, like the removed record (./removed.ts). It bridges the seconds of
 * one send and is no ledger: each phase counts only for its lifetime, so a
 * Humanity stopped in the middle of a send holds the sign-ups for minutes at
 * most, never for the game.
 *
 *     (no mark) -> sending -> sent -> (lapses)
 *                         \-> (cleared: nothing went out)
 *
 * The record is JSON under the key: one entry per genesis hash, null or
 * absent for none.
 */
import type { JSONStorage } from "./game-registration-store"
import { MAX_CLOCK_SKEW_MS } from "./game-registration"

/** Humanity's mark, under this key in Humanity's host storage. */
export const HUMANITY_RESTORE_KEY = "humanity.restore"

/**
 * How long a `sending` mark counts after it was written: the signer prompt
 * (a minute at most in Humanity) and the watch up to the block (two minutes
 * at most), with room.
 */
export const RESTORE_SENDING_TTL_MS = 4 * 60_000

/**
 * How long a `sent` mark counts after the restore went out: its way into a
 * block, and a few blocks after it for the account's fee-free allowance to
 * recover before the worker signs a sign-up with it.
 */
export const RESTORE_SENT_TTL_MS = 2 * 60_000

export type RestorePhase = "sending" | "sent"

/** One network's mark. */
export interface RestoreMark {
  /** The game account that signs the restore, SS58. */
  account: string
  phase: RestorePhase
  /** When the mark entered the phase, in device-clock milliseconds. */
  at: number
}

/** The network and account a mark is read for. `genesis` absent reads the account's mark on any network. */
export interface RestoreScope {
  /** The People chain's genesis hash. */
  genesis?: string
  /** The game account, SS58. */
  account: string
}

/** Every mark, by genesis hash in lower case. */
export type RestoreMarks = Record<string, RestoreMark>

const GENESIS = /^0x[0-9a-f]+$/i

/** What is stored, with every entry that does not parse left out. */
export function parseRestoreMarks(stored: unknown): RestoreMarks {
  if (stored == null || typeof stored !== "object" || Array.isArray(stored)) return {}
  const marks: RestoreMarks = {}
  for (const [genesis, entry] of Object.entries(stored)) {
    if (!GENESIS.test(genesis) || entry == null || typeof entry !== "object") continue
    const { account, phase, at } = entry as Record<string, unknown>
    if (typeof account !== "string" || account === "" || (phase !== "sending" && phase !== "sent")) continue
    if (typeof at !== "number" || !Number.isFinite(at)) continue
    marks[genesis.toLowerCase()] = { account, phase, at }
  }
  return marks
}

/** Whether `mark` still counts at `nowMs`: within its phase's lifetime, and not from too far ahead of this clock. */
export function restoreMarkLive(mark: RestoreMark, nowMs: number): boolean {
  const lifetime = mark.phase === "sending" ? RESTORE_SENDING_TTL_MS : RESTORE_SENT_TTL_MS
  return nowMs - mark.at <= lifetime && mark.at - nowMs <= MAX_CLOCK_SKEW_MS
}

/**
 * The live mark of `scope` in what is stored, or null: none, another
 * account's, lapsed, or one that does not parse. Without a genesis, the
 * account's live mark on any network: a reader that cannot name its network
 * holds rather than signs.
 */
export function liveRestoreMark(stored: unknown, scope: RestoreScope, nowMs: number): RestoreMark | null {
  const marks = parseRestoreMarks(stored)
  const candidates = scope.genesis === undefined ? Object.values(marks) : [marks[scope.genesis.toLowerCase()]]
  return candidates.find((mark) => mark !== undefined && mark.account === scope.account && restoreMarkLive(mark, nowMs)) ?? null
}

export interface RestoreMarkStore {
  /** The live mark of `scope`, or null: none, lapsed, or no storage to read. Rejects when the storage does. */
  read(scope: RestoreScope, nowMs?: number): Promise<RestoreMark | null>
  /** Marks the restore of `scope` as `phase` from `atMs`. A storage that cannot write drops it. */
  mark(scope: Required<RestoreScope>, phase: RestorePhase, atMs: number): Promise<void>
  /** Clears the mark of `scope`'s network. */
  clear(scope: Pick<Required<RestoreScope>, "genesis">): Promise<void>
}

/** A store over whatever `open` hands back: null when the product has no storage right now. */
export function restoreMarkStore(open: () => Promise<JSONStorage | null>): RestoreMarkStore {
  let writing: Promise<void> = Promise.resolve()
  const write = (change: (marks: RestoreMarks) => RestoreMarks | null): Promise<void> => {
    const next = writing.then(async () => {
      const storage = await open()
      if (storage?.writeJSON == null) return
      const changed = change(parseRestoreMarks(await storage.readJSON(HUMANITY_RESTORE_KEY)))
      if (changed !== null) await storage.writeJSON(HUMANITY_RESTORE_KEY, changed)
    })
    writing = next.catch(() => undefined)
    return next
  }
  return {
    async read(scope, nowMs = Date.now()) {
      const storage = await open()
      return storage ? liveRestoreMark(await storage.readJSON(HUMANITY_RESTORE_KEY), scope, nowMs) : null
    },
    mark(scope, phase, atMs) {
      return write((marks) => {
        const genesis = scope.genesis.toLowerCase()
        if (!GENESIS.test(genesis)) return null
        return { ...marks, [genesis]: { account: scope.account, phase, at: atMs } }
      })
    },
    clear(scope) {
      return write((marks) => {
        const genesis = scope.genesis.toLowerCase()
        if (marks[genesis] === undefined) return null
        return Object.fromEntries(Object.entries(marks).filter(([key]) => key !== genesis))
      })
    },
  }
}
