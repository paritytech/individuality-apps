// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { GameStatus } from "./game-source"

const h = vi.hoisted(() => ({
  answer: (() => {}) as (value: unknown) => void,
  status: (() => {}) as (status: unknown) => void,
  stopped: 0,
  router: { replace: vi.fn() },
}))
vi.mock("next/navigation", () => ({ useRouter: () => h.router }))
vi.mock("./checkpoint-store", () => ({ readCheckpoint: () => new Promise((resolve) => (h.answer = resolve)) }))
vi.mock("./joined", () => ({ readJoinedGameAt: () => 500 }))
vi.mock("./game-source", () => ({
  getGameSource: async () => ({
    nowSeconds: () => 1000,
    watchStatus: (cb: (status: unknown) => void) => {
      h.status = cb
      return () => void (h.stopped += 1)
    },
  }),
}))
import { nextGameCalls } from "./next-game-seat"
import { CHECKPOINT_WAIT_MS, useCheckpoint } from "./use-checkpoint"
import { useNextGameCall } from "./use-next-game-call"

beforeEach(() => {
  vi.useFakeTimers()
  h.router.replace.mockClear()
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe("the checkpoint read", () => {
  it("a silent storage lets home go, and a late answer still counts", async () => {
    const { result } = renderHook(() => useCheckpoint())
    expect(result.current).toBeUndefined()
    await act(() => vi.advanceTimersByTimeAsync(CHECKPOINT_WAIT_MS))
    expect(result.current).toBeNull()
    const late = { game: 7, step: "draw", at: 1 }
    await act(async () => h.answer(late))
    expect(result.current).toBe(late)
  })
})

describe("the next game's call", () => {
  const waiting: GameStatus = { kind: "waiting", gameAt: 1200 }
  const seat = { kind: "starting", gameAt: 1400, registered: true, withinHour: true } satisfies GameStatus
  const mount = async (busy = false) => {
    const hook = renderHook(({ busy }) => useNextGameCall(busy), { initialProps: { busy } })
    await act(async () => {})
    return hook
  }
  it("takes the player home once when the waiting room opens, and stops with the screen", async () => {
    const { unmount } = await mount()
    h.status(seat)
    expect(h.router.replace).not.toHaveBeenCalled()
    expect(nextGameCalls()).toBe(true)
    h.status(waiting)
    h.status(waiting)
    expect(h.router.replace).toHaveBeenCalledExactlyOnceWith("/")
    const before = h.stopped
    unmount()
    expect(h.stopped).toBe(before + 1)
    expect(nextGameCalls()).toBe(false)
  })
  it("leaves a screen on its way out alone, but tells it where out is", async () => {
    await mount(true)
    h.status(waiting)
    expect(h.router.replace).not.toHaveBeenCalled()
    expect(nextGameCalls()).toBe(true)
  })
})
