// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

"use client"

/**
 * The next game, watched from the screens after the last one (/prize-draw and
 * /collectables), where nothing else would say that its waiting room has
 * opened. The player goes home, which takes them in, and the checkpoint keeps
 * their place here (lib/checkpoint).
 */
import { useEffect, useRef } from "react"
import { useRouter } from "next/navigation"
import { nextGameCall } from "./checkpoint"
import { devLog } from "./debug/log-store"
import { getGameSource } from "./game-source"
import { readJoinedGameAt } from "./joined"
import { noteNextGame } from "./next-game-seat"

/** `busy`: the screen is already on its way out, so the call is left to the way out. */
export function useNextGameCall(busy = false): void {
  const router = useRouter()
  const leaving = useRef(busy)
  useEffect(() => {
    leaving.current = busy
  }, [busy])
  useEffect(() => {
    let stop: (() => void) | undefined
    let cancelled = false
    let called = false
    void getGameSource()
      .then((source) => {
        if (cancelled || !source) return
        stop = source.watchStatus((status) => {
          noteNextGame(() => nextGameCall(status, source.nowSeconds(), readJoinedGameAt()) !== null)
          if (called || leaving.current) return
          if (nextGameCall(status, source.nowSeconds(), readJoinedGameAt()) !== "now") return
          called = true
          devLog("post-game", "the next game is calling, home takes the player in", { status: status.kind })
          router.replace("/")
        })
      })
      .catch(() => {})
    return () => {
      cancelled = true
      stop?.()
      noteNextGame(null)
    }
  }, [router])
}
