// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Persistence of one game's debug log through host storage.
 *
 * The chunk ring itself is lib/debug/log-chunks.ts; this decides WHAT and WHEN.
 *
 * WHAT: only the game window. Nothing is queued until `activate()` (the
 * handover marker, lib/debug/telemetry.ts), so boot and idle noise stay in
 * memory and Sentry; `deactivate()` stops queueing once every remembered
 * game's log went out, and KEEPS what is stored: a transport 2xx is not proof
 * Sentry stored the event, so the lines stay for a rejoin, a
 * human-triggered export and a late upload. They are let go only by
 * `release(before)` at the next game's handover (lib/telemetry/game-log.ts)
 * or by the ring overwriting its oldest chunk. The need is the rejoin and the
 * late game log, not an archive.
 *
 * WHEN: lines are queued synchronously (devLog must never wait) and written as
 * one new chunk by a flush at most FLUSH_INTERVAL_MS after the first queued
 * line, and at once when the page is hidden (`flushNow`). A flush that finds
 * the store unloaded tries the load again, so the interval bounds the retries;
 * nothing is written while the store is unread, so a failed read can never
 * overwrite what the earlier sessions left. Errors are swallowed; the in-memory
 * log stays the source for this session and this store only carries earlier ones.
 */
import { withTimeout } from "../with-timeout"
import { createChunkStore, type ChunkEntry, type ChunkKV } from "./log-chunks"

export const FLUSH_INTERVAL_MS = 10_000
/** a release that cannot scan the ring within this gives up untouched, so a
 *  host read that never answers cannot hold back the flushes queued behind it;
 *  the scan's late answer is then refused by the release's timed-out flag */
export const RELEASE_READ_MS = 5_000
/** lines held while the store is unreadable: the memory log caps the same */
const HOLD_MAX = 5_000

export interface HostPersist<E extends ChunkEntry & { sessionId: string }> {
  /** Loads the store; false when host storage could not be read. */
  start(): Promise<boolean>
  /** Starts queueing lines (the game began). */
  activate(): void
  /** Stops queueing; what is stored stays. */
  deactivate(): void
  readonly active: boolean
  enqueue(entry: E): void
  /** Writes what is queued now. Never rejects. */
  flushNow(): Promise<void>
  /** The persisted entries of sessions other than `session` in the window; null
   *  when the store is unreadable. */
  readEarlier(since: number | undefined, until: number | undefined, session: string): Promise<E[] | null>
  /** Empties the store and the queue and switches queueing off. */
  clear(): Promise<void>
  /** Drops the stored chunks wholly older than `before` and keeps the rest,
   *  the queue and queueing, by advancing the ring's oldest pointer (ONE
   *  index write, no chunk rewrite). Leaves the store untouched when it, or
   *  any chunk of the scanned range, cannot be read: advancing past a gap
   *  would make a passing read failure permanent. Never rejects. */
  release(before: number): Promise<void>
}

export function createHostPersist<E extends ChunkEntry & { sessionId: string }>(kv: ChunkKV): HostPersist<E> {
  const store = createChunkStore<E>(kv)
  let queue: E[] = []
  let timer: ReturnType<typeof setTimeout> | undefined
  let loading: Promise<boolean> | null = null
  let active = false
  /** flushes, releases and clears run one at a time. A release that times out
   *  frees the lane while its scan keeps reading, so later flushes run beside
   *  that scan; the release's `timedOut` flag in the commit guard refuses the
   *  late answer, but an index write already queued on the store's chain may
   *  still land (clamped, so it can never rewind the index). */
  let serial: Promise<void> = Promise.resolve()
  /** bumped by every clear: a release that scanned before it must not advance
   *  the pointer */
  let generation = 0
  const serially = (run: () => Promise<void>): Promise<void> => {
    const next = serial.then(run)
    serial = next.catch(() => {})
    return next
  }

  function load(): Promise<boolean> {
    if (store.ready) return Promise.resolve(true)
    loading ??= store
      .load()
      .catch(() => false)
      .finally(() => {
        loading = null
      })
    return loading
  }

  function flush(): Promise<void> {
    if (timer !== undefined) {
      clearTimeout(timer)
      timer = undefined
    }
    return serially(flushQueued)
  }

  async function flushQueued(): Promise<void> {
    if (!(await load())) {
      if (queue.length > HOLD_MAX) queue = queue.slice(-HOLD_MAX)
      if (queue.length > 0) arm()
      return
    }
    const batch = queue
    queue = []
    await store.append(batch)
  }

  function arm(): void {
    timer ??= setTimeout(() => void flush().catch(() => {}), FLUSH_INTERVAL_MS)
  }

  return {
    start: load,
    activate() {
      active = true
    },
    deactivate() {
      active = false
    },
    get active() {
      return active
    },
    enqueue(entry) {
      if (!active) return
      queue.push(entry)
      arm()
    },
    flushNow() {
      return flush().catch(() => {})
    },
    async readEarlier(since, until, session) {
      if (!(await load())) return null
      const read = await store.read(since, until)
      return read ? read.entries.filter((entry) => entry.sessionId !== session) : null
    },
    clear() {
      active = false
      queue = []
      if (timer !== undefined) {
        clearTimeout(timer)
        timer = undefined
      }
      generation += 1
      // on the same serial lane as flush and release: a release in flight
      // sees the bumped generation and gives up, then this clear runs
      return serially(async () => {
        // a failed load still reaches the store's clear: it repairs a garbled
        // index and writes nothing for a read that merely failed
        await load()
        await store.clear()
      }).catch(() => {})
    },
    release(before) {
      const started = generation
      let timedOut = false
      return serially(async () => {
        if (generation !== started) return
        // the advance is ONE index write — no chunk is rewritten — and the
        // scan's commit guard is checked again before that write lands, so a
        // late answer can never rewind what the flushes behind it wrote
        const done = await withTimeout(
          load().then((ok) => ok && store.advanceOldest(before, () => generation === started && !timedOut)),
          RELEASE_READ_MS,
        )
        if (done === null) timedOut = true
      }).catch(() => {})
    },
  }
}
