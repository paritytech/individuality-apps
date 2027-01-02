// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

"use client"

import { useEffect, useState } from "react"
import type { Checkpoint } from "./checkpoint"
import { readCheckpoint } from "./checkpoint-store"

/** a silent host storage holds home no longer than this */
export const CHECKPOINT_WAIT_MS = 3_000

/** The checkpoint for home: undefined while it is read, null for none. */
export function useCheckpoint(): Checkpoint | null | undefined {
  const [checkpoint, setCheckpoint] = useState<Checkpoint | null>()
  useEffect(() => {
    let cancelled = false
    const timer = setTimeout(() => setCheckpoint((was) => was ?? null), CHECKPOINT_WAIT_MS)
    void readCheckpoint().then((read) => {
      clearTimeout(timer)
      if (!cancelled) setCheckpoint(read)
    })
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [])
  return checkpoint
}
