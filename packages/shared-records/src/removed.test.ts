// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import { describe, expect, it, vi } from "vitest"
import type { JSONStorage } from "./game-registration-store"
import { HUMANITY_REMOVED_KEY, parseRemovedRecords, removedRecordFor, removedStore, rowClearsRemoved } from "./removed"

const NOW = 1_800_000_000_000
const PREVIEW = { genesis: "0xAb01", account: "5Fgame" }
const PASEO = { genesis: "0xcd02", account: "5Fgame" }

function fakeStorage(initial?: unknown): JSONStorage & { values: Map<string, unknown> } {
  const values = new Map<string, unknown>(initial === undefined ? [] : [[HUMANITY_REMOVED_KEY, initial]])
  return {
    values,
    readJSON: vi.fn(async (key: string) => values.get(key) ?? null),
    writeJSON: vi.fn(async (key: string, value: unknown) => void values.set(key, value)),
  }
}

describe("the removed record", () => {
  it("is read for one network and one account", () => {
    const stored = { "0xab01": { account: "5Fgame", at: NOW } }
    expect(removedRecordFor(stored, PREVIEW)).toEqual({ account: "5Fgame", at: NOW })
    // another network, a network that started over, another account
    expect(removedRecordFor(stored, PASEO)).toBeNull()
    expect(removedRecordFor(stored, { ...PREVIEW, genesis: "0xab02" })).toBeNull()
    expect(removedRecordFor(stored, { ...PREVIEW, account: "5Fother" })).toBeNull()
  })

  it("reads nothing from what is not a record, and leaves out an entry that does not parse", () => {
    for (const stored of [null, undefined, "removed", 3, [], true]) expect(parseRemovedRecords(stored)).toEqual({})
    expect(
      parseRemovedRecords({
        "0xAB01": { account: "5Fgame", at: NOW },
        preview: { account: "5Fgame", at: NOW },
        "0x02": { account: "", at: NOW },
        "0x03": { account: "5Fgame", at: "yesterday" },
        "0x04": { account: "5Fgame", at: Number.NaN },
        "0x05": null,
        "0x06": true,
      }),
    ).toEqual({ "0xab01": { account: "5Fgame", at: NOW } })
  })

  it("is ended by a row with any recognition but NotRecognized", () => {
    expect(rowClearsRemoved("Recognized")).toBe(true)
    expect(rowClearsRemoved("ExternallyRecognized")).toBe(true)
    expect(rowClearsRemoved("Suspended")).toBe(true)
    // a removed account that took a seat again is a candidate, and stays removed
    expect(rowClearsRemoved("NotRecognized")).toBe(false)
    expect(rowClearsRemoved(null)).toBe(false)
    expect(rowClearsRemoved(undefined)).toBe(false)
  })
})

describe("removedStore", () => {
  it("writes an entry per network, and reads each for its own scope", async () => {
    const storage = fakeStorage()
    const store = removedStore(async () => storage)
    await expect(store.read(PREVIEW)).resolves.toBeNull()
    await store.markRemoved(PREVIEW, NOW)
    await store.markRemoved(PASEO, NOW + 5)
    expect(storage.values.get(HUMANITY_REMOVED_KEY)).toEqual({ "0xab01": { account: "5Fgame", at: NOW }, "0xcd02": { account: "5Fgame", at: NOW + 5 } })
    await expect(store.read(PREVIEW)).resolves.toEqual({ account: "5Fgame", at: NOW })
    await expect(store.read({ ...PREVIEW, account: "5Fother" })).resolves.toBeNull()
  })

  it("keeps the time an entry was first written, and replaces another account's", async () => {
    const storage = fakeStorage()
    const store = removedStore(async () => storage)
    await store.markRemoved(PREVIEW, NOW)
    await store.markRemoved(PREVIEW, NOW + 60_000)
    expect(storage.writeJSON).toHaveBeenCalledTimes(1)
    await expect(store.read(PREVIEW)).resolves.toEqual({ account: "5Fgame", at: NOW })
    await store.markRemoved({ ...PREVIEW, account: "5Fother" }, NOW + 1)
    await expect(store.read({ ...PREVIEW, account: "5Fother" })).resolves.toEqual({ account: "5Fother", at: NOW + 1 })
  })

  it("clears one network's entry and keeps the others", async () => {
    const storage = fakeStorage({ "0xab01": { account: "5Fgame", at: NOW }, "0xcd02": { account: "5Fgame", at: NOW } })
    const store = removedStore(async () => storage)
    await store.clear({ genesis: "0xAB01" })
    expect(storage.values.get(HUMANITY_REMOVED_KEY)).toEqual({ "0xcd02": { account: "5Fgame", at: NOW } })
    // nothing to clear writes nothing
    await store.clear(PREVIEW)
    expect(storage.writeJSON).toHaveBeenCalledTimes(1)
  })

  it("writes nothing under a genesis that is not a hash", async () => {
    const storage = fakeStorage()
    await removedStore(async () => storage).markRemoved({ genesis: "previewnet", account: "5Fgame" }, NOW)
    expect(storage.writeJSON).not.toHaveBeenCalled()
  })

  it("reads through a storage that cannot write, as the other product's is, and drops a write to it", async () => {
    const granted: JSONStorage = { readJSON: async () => ({ "0xab01": { account: "5Fgame", at: NOW } }) }
    const store = removedStore(async () => granted)
    await expect(store.read(PREVIEW)).resolves.toEqual({ account: "5Fgame", at: NOW })
    await expect(store.markRemoved(PASEO, NOW)).resolves.toBeUndefined()
    await expect(store.clear(PREVIEW)).resolves.toBeUndefined()
  })

  it("reads null with no storage, and rejects a read the storage rejects", async () => {
    await expect(removedStore(async () => null).read(PREVIEW)).resolves.toBeNull()
    const storage = fakeStorage()
    vi.mocked(storage.readJSON).mockRejectedValueOnce(new Error("bridge closed"))
    await expect(removedStore(async () => storage).read(PREVIEW)).rejects.toThrow("bridge closed")
  })

  it("makes its writes one after the other, and a failed one never holds the next", async () => {
    const storage = fakeStorage()
    vi.mocked(storage.writeJSON!).mockRejectedValueOnce(new Error("quota"))
    const store = removedStore(async () => storage)
    const first = store.markRemoved(PREVIEW, NOW)
    const second = store.markRemoved(PASEO, NOW + 1)
    await expect(first).rejects.toThrow("quota")
    await second
    expect(storage.values.get(HUMANITY_REMOVED_KEY)).toEqual({ "0xcd02": { account: "5Fgame", at: NOW + 1 } })
  })
})
