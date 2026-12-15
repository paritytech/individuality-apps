// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import { beforeEach, describe, expect, it, vi } from "vitest"
import type { CollectablesChoice, CollectablesItem } from "./scarcity"

const host = vi.hoisted(() => {
  const values = new Map<string, unknown>()
  return {
    values,
    available: true,
    getHostLocalStorage: vi.fn(),
    readJSON: vi.fn(async (key: string) => values.get(key) ?? null),
    writeJSON: vi.fn(async (key: string, value: unknown) => {
      values.set(key, JSON.parse(JSON.stringify(value)))
    }),
  }
})
vi.mock("@parity/product-sdk-host", () => ({
  getHostLocalStorage: host.getHostLocalStorage,
}))
vi.mock("./debug/log-store", () => ({ devLog: () => {} }))

type CollectablesPicksModule = typeof import("./collectables-picks")
let readCollectablesPicks: CollectablesPicksModule["readCollectablesPicks"]
let saveCollectablesPick: CollectablesPicksModule["saveCollectablesPick"]
let unsavedPicks: CollectablesPicksModule["unsavedPicks"]
let withPicks: CollectablesPicksModule["withPicks"]
let canChangePick: CollectablesPicksModule["canChangePick"]

const HARE = `0x${"1".padStart(64, "0")}`
const PIZZA = `0x${"2".padStart(64, "0")}`
const manyHashes = () => Array.from({ length: 500 }, (_, i) => `0x${(i + 0x1000).toString(16).padStart(64, "0")}`)
const lateWrite = async (key: string, value: unknown) => {
  const written = JSON.parse(JSON.stringify(value))
  await new Promise((resolve) => setTimeout(resolve, 5))
  host.values.set(key, written)
}
const writeInFlight = () => new Promise((resolve) => setTimeout(resolve, 0))

const choice = (collectionId: number, name: string, rarity: CollectablesChoice["rarity"] = "common"): CollectablesChoice => ({
  collectionId,
  collection: `Collection ${collectionId}`,
  name,
  rarity,
  image: `blob:${name}`,
})

function dealt(hash: string, choices: CollectablesChoice[]): CollectablesItem {
  const shown = choices[0]!
  return {
    hash,
    proof: null,
    state: "claimable",
    name: shown.name,
    rarity: shown.rarity,
    image: shown.image,
    collection: shown.collection,
    choices,
  }
}

// a fresh module per test, since the picks last read and the queued saves are module state
beforeEach(async () => {
  host.values.clear()
  host.available = true
  host.readJSON.mockImplementation(async (key: string) => host.values.get(key) ?? null)
  host.writeJSON.mockImplementation(async (key: string, value: unknown) => {
    host.values.set(key, JSON.parse(JSON.stringify(value)))
  })
  host.getHostLocalStorage.mockImplementation(async () =>
    host.available ? { readJSON: host.readJSON, writeJSON: host.writeJSON } : null,
  )
  vi.clearAllMocks()
  vi.resetModules()
  ;({ canChangePick, readCollectablesPicks, saveCollectablesPick, unsavedPicks, withPicks } = await import("./collectables-picks"))
})

describe("collectables pick saving works", () => {
  it("reads a saved pick back on the next visit", async () => {
    // Given
    await readCollectablesPicks()
    await saveCollectablesPick(HARE, 3)

    // When
    const picks = await readCollectablesPicks()

    // Then
    expect(picks).toEqual(new Map([[HARE.slice(2), 3]]))
    expect(host.values.get("jollity.chest")).toEqual({ [HARE]: { collectionId: 3 } })
  })

  it("keeps both picks when the first write lands after the second pick", async () => {
    // Given
    await readCollectablesPicks()
    host.writeJSON.mockImplementationOnce(lateWrite)
    const first = saveCollectablesPick(HARE, 1)
    await writeInFlight()

    // When
    await Promise.all([first, saveCollectablesPick(PIZZA, 2)])

    // Then
    expect(host.values.get("jollity.chest")).toEqual({ [HARE]: { collectionId: 1 }, [PIZZA]: { collectionId: 2 } })
  })

  it("replaces the earlier pick for the same claim", async () => {
    // Given
    await readCollectablesPicks()
    await saveCollectablesPick(HARE, 1)

    // When
    await saveCollectablesPick(HARE, 2)

    // Then
    expect(await readCollectablesPicks()).toEqual(new Map([[HARE.slice(2), 2]]))
  })

  it("adds a pick to the ones read when the collectables screen opened, without reading again", async () => {
    // Given
    host.values.set("jollity.chest", { [PIZZA]: { collectionId: 2 } })
    await readCollectablesPicks()
    host.readJSON.mockClear()

    // When
    await saveCollectablesPick(HARE, 1)

    // Then
    expect(host.values.get("jollity.chest")).toEqual({ [PIZZA]: { collectionId: 2 }, [HARE]: { collectionId: 1 } })
    expect(host.readJSON).not.toHaveBeenCalled()
  })

  it("drops the oldest picks once five hundred are kept", async () => {
    // Given
    const hashes = manyHashes()
    host.values.set("jollity.chest", Object.fromEntries(hashes.map((hash) => [hash, { collectionId: 0 }])))
    await readCollectablesPicks()

    // When
    await saveCollectablesPick(HARE, 4)

    // Then
    const picks = await readCollectablesPicks()
    expect(picks.size).toBe(500)
    expect(picks.get(hashes[0]!.slice(2))).toBeUndefined()
    expect(picks.get(HARE.slice(2))).toBe(4)
  })

  it("keeps a claim picked again when a new pick trims the oldest", async () => {
    // Given
    const hashes = manyHashes()
    host.values.set("jollity.chest", Object.fromEntries(hashes.map((hash) => [hash, { collectionId: 0 }])))
    await readCollectablesPicks()
    await saveCollectablesPick(hashes[0]!, 1)

    // When
    await saveCollectablesPick(HARE, 4)

    // Then
    const picks = await readCollectablesPicks()
    expect(picks.get(hashes[0]!.slice(2))).toBe(1)
    expect(picks.get(hashes[1]!.slice(2))).toBeUndefined()
  })

  it("writes over a value that is not JSON", async () => {
    // Given
    host.values.set("jollity.chest", "not picks")
    host.readJSON.mockRejectedValueOnce(new SyntaxError("Unexpected token"))
    await readCollectablesPicks()

    // When
    await saveCollectablesPick(HARE, 1)

    // Then
    expect(host.values.get("jollity.chest")).toEqual({ [HARE]: { collectionId: 1 } })
  })

  it("names none unsaved once the save in flight has landed", async () => {
    // Given
    await readCollectablesPicks()
    host.writeJSON.mockImplementationOnce(lateWrite)
    void saveCollectablesPick(HARE, 1)
    await writeInFlight()
    expect(host.values.has("jollity.chest")).toBe(false)

    // When
    const unsaved = await unsavedPicks()

    // Then
    expect(unsaved).toEqual(new Set())
    expect(host.values.get("jollity.chest")).toEqual({ [HARE]: { collectionId: 1 } })
  })

  it("names a pick the host refused as unsaved until a later save stores it", async () => {
    // Given
    await readCollectablesPicks()
    host.writeJSON.mockRejectedValueOnce(new Error("AccessNotGranted"))
    void saveCollectablesPick(HARE, 1)

    // Then
    expect(await unsavedPicks()).toEqual(new Set([HARE.slice(2)]))

    // When
    await saveCollectablesPick(PIZZA, 2)

    // Then
    expect(await unsavedPicks()).toEqual(new Set())
    expect(host.values.get("jollity.chest")).toEqual({ [HARE]: { collectionId: 1 }, [PIZZA]: { collectionId: 2 } })
  })

  it("names a claim picked again as unsaved when only its first pick was stored", async () => {
    // Given
    await readCollectablesPicks()
    await saveCollectablesPick(HARE, 1)
    host.writeJSON.mockRejectedValueOnce(new Error("AccessNotGranted"))

    // When
    await saveCollectablesPick(HARE, 2)

    // Then
    expect(await unsavedPicks()).toEqual(new Set([HARE.slice(2)]))
    expect(host.values.get("jollity.chest")).toEqual({ [HARE]: { collectionId: 1 } })
  })

  it("reads the picks only after a save in flight has landed", async () => {
    // Given
    await readCollectablesPicks()
    host.writeJSON.mockImplementationOnce(lateWrite)
    const first = saveCollectablesPick(HARE, 1)
    await writeInFlight()

    // When
    const picks = await readCollectablesPicks()
    await first
    await saveCollectablesPick(PIZZA, 2)

    // Then
    expect(picks).toEqual(new Map([[HARE.slice(2), 1]]))
    expect(host.values.get("jollity.chest")).toEqual({ [HARE]: { collectionId: 1 }, [PIZZA]: { collectionId: 2 } })
  })
})

describe("collectables pick saving fails", () => {
  it("writes nothing when the collectables screen could not read the saved picks, so they survive", async () => {
    // Given
    host.values.set("jollity.chest", { [PIZZA]: { collectionId: 2 } })
    host.readJSON.mockRejectedValueOnce(new Error("Unknown"))
    await readCollectablesPicks()

    // When
    await saveCollectablesPick(HARE, 1)

    // Then
    expect(host.writeJSON).not.toHaveBeenCalled()
    expect(host.values.get("jollity.chest")).toEqual({ [PIZZA]: { collectionId: 2 } })
    expect(await unsavedPicks()).toEqual(new Set([HARE.slice(2)]))
  })

  it("reads no picks and writes nothing when the host offers no storage", async () => {
    // Given
    host.available = false

    // When
    const picks = await readCollectablesPicks()
    await saveCollectablesPick(HARE, 1)

    // Then
    expect(picks).toEqual(new Map())
    expect(host.writeJSON).not.toHaveBeenCalled()
    expect(await unsavedPicks()).toEqual(new Set([HARE.slice(2)]))
  })
})

describe("collectables pick reading fails", () => {
  it("bounds host acquisition and reading before it lets the collectables screen continue", async () => {
    vi.useFakeTimers()
    host.getHostLocalStorage.mockImplementation(() => new Promise(() => {}))
    const acquisition = readCollectablesPicks({ timeoutMs: 25 })
    await vi.advanceTimersByTimeAsync(25)
    await expect(acquisition).resolves.toEqual(new Map())

    host.getHostLocalStorage.mockImplementation(async () => ({ readJSON: host.readJSON, writeJSON: host.writeJSON }))
    host.readJSON.mockImplementation(() => new Promise(() => {}))
    const read = readCollectablesPicks({ timeoutMs: 25 })
    await vi.advanceTimersByTimeAsync(25)
    await expect(read).resolves.toEqual(new Map())
    vi.useRealTimers()
  })

  it("keeps only the well-formed entries of a malformed value", async () => {
    // Given
    host.values.set("jollity.chest", { [HARE]: { collectionId: "1" }, [PIZZA]: { collectionId: 2 }, "0x3": null })

    // When
    const picks = await readCollectablesPicks()

    // Then
    expect(picks).toEqual(new Map([[PIZZA.slice(2), 2]]))
  })

  it("reads no picks when storage refuses the first read", async () => {
    // Given
    host.readJSON.mockRejectedValueOnce(new Error("AccessNotGranted"))

    // When
    const picks = await readCollectablesPicks()

    // Then
    expect(picks).toEqual(new Map())
  })

  it("keeps the picks of the last read when a later read is refused", async () => {
    // Given
    host.values.set("jollity.chest", { [PIZZA]: { collectionId: 2 } })
    await readCollectablesPicks()
    host.readJSON.mockRejectedValueOnce(new Error("AccessNotGranted"))

    // When
    const picks = await readCollectablesPicks()

    // Then
    expect(picks).toEqual(new Map([[PIZZA.slice(2), 2]]))
  })
})

describe("dealing a picked collection works", () => {
  it("deals the item of the picked collection and offers it first", () => {
    // Given
    const item = dealt(HARE, [choice(0, "Hare"), choice(1, "Pizza"), choice(2, "Acropolis", "rare")])

    // When
    const [picked] = withPicks([item], new Map([[HARE.slice(2), 2]]))

    // Then
    expect(picked).toMatchObject({ name: "Acropolis", rarity: "rare", image: "blob:Acropolis", collection: "Collection 2" })
    expect(picked!.choices.map((c) => c.collectionId)).toEqual([2, 0, 1])
    expect(picked!.selectionSource).toBe("jollity")
  })

  it("deals the item as it came when the picked collection is not on offer", () => {
    // Given
    const item = dealt(HARE, [choice(0, "Hare"), choice(1, "Pizza")])

    // When
    const [picked] = withPicks(
      [item],
      new Map([
        [HARE.slice(2), 7],
        [PIZZA.slice(2), 1],
      ]),
    )

    // Then
    expect(picked).toBe(item)
  })

  it("keeps a valid Scarcity pick authoritative over Jollity", () => {
    const item = dealt(HARE, [choice(0, "Hare"), choice(1, "Pizza"), choice(2, "Acropolis", "rare")])

    const [picked] = withPicks(
      [item],
      new Map([[HARE.slice(2), 1]]),
      new Map([[HARE.slice(2), 2]]),
    )

    expect(picked).toMatchObject({ name: "Acropolis", selectionSource: "stash" })
    expect(picked!.choices.map((c) => c.collectionId)).toEqual([2, 0, 1])
  })

  it("preserves Scarcity provenance when a later render pass only has local picks", () => {
    const item = dealt(HARE, [choice(0, "Hare"), choice(1, "Pizza"), choice(2, "Acropolis", "rare")])
    const [loaded] = withPicks(
      [item],
      new Map([[HARE.slice(2), 1]]),
      new Map([[HARE.slice(2), 2]]),
    )

    const [rerendered] = withPicks([loaded!], new Map([[HARE.slice(2), 1]]))

    expect(rerendered).toMatchObject({ name: "Acropolis", selectionSource: "stash" })
  })

  it("falls through a stale Scarcity pick to Jollity", () => {
    const item = dealt(HARE, [choice(0, "Hare"), choice(1, "Pizza")])

    const [picked] = withPicks(
      [item],
      new Map([[HARE.slice(2), 1]]),
      new Map([[HARE.slice(2), 99]]),
    )

    expect(picked).toMatchObject({ name: "Pizza", selectionSource: "jollity" })
  })

  it("makes a valid Scarcity-owned selection read-only", () => {
    const item = dealt(HARE, [choice(0, "Hare"), choice(1, "Pizza")])
    const [locked] = withPicks([item], new Map(), new Map([[HARE.slice(2), 1]]))

    expect(canChangePick(locked!)).toBe(false)
    expect(canChangePick(item)).toBe(true)
  })

  it("deals a minted claim in the collection picked for it, and lets nobody change it", () => {
    // Given
    const minted: CollectablesItem = { ...dealt(HARE, [choice(0, "Hare"), choice(1, "Pizza")]), state: "claimed" }

    // When
    const [picked] = withPicks([minted], new Map([[HARE.slice(2), 1]]))

    // Then
    expect(picked).toMatchObject({ name: "Pizza", collection: "Collection 1", state: "claimed" })
    expect(canChangePick(picked!)).toBe(false)
    expect(canChangePick(minted)).toBe(false)
  })
})
