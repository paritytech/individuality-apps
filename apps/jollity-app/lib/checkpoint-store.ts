// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * The checkpoint's storage (lib/checkpoint holds its rules): one key in host
 * storage, which the host keeps per product and wallet, over a closed app.
 *
 * Changes queue up, each on the record the one before it left. Nothing here
 * throws or is waited for by a screen: a lost write costs the way back, never
 * the game.
 */
import { advance, leave, parseCheckpoint, type Checkpoint, type CheckpointStep } from "./checkpoint"
import { devLog } from "./debug/log-store"
import { tryReadStoredString, writeStoredString } from "./host/storage"

const KEY = "jollity.checkpoint"

/** this page load's record, ahead of the storage; undefined until it is known */
let latest: Checkpoint | null | undefined
let queue: Promise<unknown> = Promise.resolve()

async function load(): Promise<Checkpoint | null> {
  if (latest !== undefined) return latest
  const read = await tryReadStoredString(KEY)
  // a failed read is not remembered as "none"
  if (!read.ok) return null
  latest = parseCheckpoint(read.value)
  return latest
}

function change(step: (previous: Checkpoint | null) => Checkpoint | null): Promise<void> {
  const run = async () => {
    const previous = await load()
    const next = step(previous)
    if (!next || next === previous) return
    latest = next
    devLog("post-game", "checkpoint", { game: next.game, step: next.step, ...(next.left ? { left: true } : {}) })
    await writeStoredString(KEY, JSON.stringify(next))
  }
  const queued = queue.then(run).catch(() => {})
  queue = queued
  return queued
}

/** The record, after every change asked for so far. Null when there is none or it could not be read. */
export function readCheckpoint(): Promise<Checkpoint | null> {
  return queue.then(load).catch(() => null)
}

/** The player reached `step` of `game`. */
export function saveCheckpoint(game: number | null | undefined, step: CheckpointStep, gameAt?: number | null): Promise<void> {
  if (game == null || !Number.isInteger(game) || game < 0) return Promise.resolve()
  const at = Math.floor(Date.now() / 1000)
  return change((previous) => advance(previous, { game, step, at, ...(gameAt == null ? {} : { gameAt }) }))
}

/** The player went on from `game` (the record's own, when the page never knew it) with its collectables still open. */
export function leaveCheckpoint(game: number | null | undefined): Promise<void> {
  return change((previous) => leave(previous, game ?? previous?.game ?? -1))
}

/** Tests: a fresh page load over the same storage. */
export function resetCheckpointForTest(): void {
  latest = undefined
  queue = Promise.resolve()
}
