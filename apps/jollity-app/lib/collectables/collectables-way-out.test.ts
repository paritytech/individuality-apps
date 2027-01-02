// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/** Continue on the collectables screen: Humanity, or home with a seat in a game about to start. */
import { beforeEach, describe, expect, it, vi } from "vitest"

const calls = vi.hoisted(() => [] as string[])
vi.mock("@/lib/membership/humanity-target", () => ({ openHumanity: async () => void calls.push("humanity") }))
vi.mock("@/lib/checkpoint-store", () => ({
  leaveCheckpoint: async () => void calls.push("leave"),
  saveCheckpoint: async (game: number, step: string) => void calls.push(`save ${game} ${step}`),
}))
vi.mock("@/lib/worker-bridge", () => ({ markSeen: async () => {}, markPocketed: async () => {} }))

import { noteNextGame } from "@/lib/next-game-seat"
import { browserCollectablesScreenDeps } from "./collectables-screen-deps"

const deps = () => browserCollectablesScreenDeps({ replace: (href) => void calls.push(`home ${href}`) })

describe("the way out of the collectables screen", () => {
  beforeEach(() => {
    calls.length = 0
    noteNextGame(null)
  })
  it("is Humanity", () => {
    deps().leaveForHumanity(() => {})
    expect(calls).toEqual(["leave", "humanity"])
  })
  it("is home with a seat in a game about to start, asked at the press", () => {
    let soon = false
    noteNextGame(() => soon)
    const out = deps()
    soon = true
    out.leaveForHumanity(() => {})
    expect(calls).toEqual(["leave", "home /"])
  })
  it("a seen or pocketed game is done", () => {
    deps().markSeen(7)
    deps().pocketed(7, [])
    expect(calls).toEqual(["save 7 done", "save 7 done"])
  })
})
