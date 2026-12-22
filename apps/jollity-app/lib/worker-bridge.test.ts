// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Tests how the app reports to the chat worker what the player has seen.
 *
 * The host storage is a map, so the tests read back exactly what the worker
 * would read.
 */
import { beforeEach, describe, expect, it, vi } from "vitest"

const host = vi.hoisted(() => {
  const values = new Map<string, unknown>()
  return {
    values,
    readJSON: vi.fn(async (key: string) => values.get(key) ?? null),
    writeJSON: vi.fn(async (key: string, value: unknown) => {
      values.set(key, value)
    }),
  }
})
vi.mock("@parity/product-sdk-host", () => ({
  getHostLocalStorage: async () => ({ readJSON: host.readJSON, writeJSON: host.writeJSON }),
}))

beforeEach(() => {
  host.values.clear()
})

describe("seen reporting works", () => {
  it("keeps the half another screen already reported", async () => {
    // Given
    const { markSeen } = await import("./worker-bridge")
    await markSeen(7, "draw")

    // When
    await markSeen(7, "chest")

    // Then
    expect(host.values.get("jollity.seen:7")).toEqual({ chest: true, draw: true })
  })

  it("keeps the landed report when the payoff screens report after it", async () => {
    // Given
    const { markSeen } = await import("./worker-bridge")
    await markSeen(7, "report")

    // When
    await markSeen(7, "draw")
    await markSeen(7, "chest")

    // Then
    expect(host.values.get("jollity.seen:7")).toEqual({ chest: true, draw: true, report: true })
  })

  it("joins the pieces of a second close with those of the first, and keeps them when another screen reports in between", async () => {
    // Given
    const { markPocketed, markSeen } = await import("./worker-bridge")

    // When
    await Promise.all([markPocketed(7, ["a", "b"]), markSeen(7, "draw"), markPocketed(7, ["b", "c"]), markSeen(7, "chest")])

    // Then
    expect(host.values.get("jollity.seen:7")).toEqual({ chest: true, draw: true, pocketed: ["a", "b", "c"] })
  })

  it("keeps the pieces of the first close when the second holds fewer", async () => {
    // Given
    const { markPocketed } = await import("./worker-bridge")
    await markPocketed(7, ["a", "b"])

    // When
    await markPocketed(7, ["b"])

    // Then
    expect(host.values.get("jollity.seen:7")).toEqual({ chest: false, draw: false, pocketed: ["a", "b"] })
  })

  it("reads a stored close that lists no pieces as no list", async () => {
    // Given
    const { markPocketed, markSeen } = await import("./worker-bridge")
    host.values.set("jollity.seen:7", { chest: true, draw: false, pocketed: true })

    // When
    await markSeen(7, "draw")

    // Then
    expect(host.values.get("jollity.seen:7")).toEqual({ chest: true, draw: true })

    // When
    host.values.set("jollity.seen:7", { chest: true, draw: false, pocketed: true })
    await markPocketed(7, ["a"])

    // Then
    expect(host.values.get("jollity.seen:7")).toEqual({ chest: true, draw: false, pocketed: ["a"] })
  })

  it("keeps both parts of two reports that overlap", async () => {
    // Given
    const { markSeen } = await import("./worker-bridge")
    const slowRead = async (key: string) => {
      const value = host.values.get(key) ?? null
      await new Promise((resolve) => setTimeout(resolve, 0))
      return value
    }
    host.readJSON.mockImplementationOnce(slowRead).mockImplementationOnce(slowRead)

    // When
    await Promise.all([markSeen(7, "report"), markSeen(7, "draw")])

    // Then
    expect(host.values.get("jollity.seen:7")).toEqual({ chest: false, draw: true, report: true })
  })

  it("keeps each game under its own key", async () => {
    // Given
    const { markSeen } = await import("./worker-bridge")

    // When
    await markSeen(7, "chest")
    await markSeen(8, "draw")

    // Then
    expect(host.values.get("jollity.seen:7")).toEqual({ chest: true, draw: false })
    expect(host.values.get("jollity.seen:8")).toEqual({ chest: false, draw: true })
  })
})
