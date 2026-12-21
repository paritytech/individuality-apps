// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import { describe, expect, it } from "vitest"
import { blockTimeBetween, blockTimeMeter, MIN_BLOCK_SPAN } from "./block-time"
import { constantsCache, constantsFor, parseConstantsEntry, type ConstantsEntry } from "./constants-cache"

const entry: ConstantsEntry = { genesis: "0xaa", specVersion: 3_007_000, constants: { kickoutDelayBlocks: 3_888_000 } }

describe("the constants kept per chain and runtime", () => {
  it("serves an entry for the same chain and spec_version", () => {
    expect(constantsFor(entry, { genesis: "0xaa", specVersion: 3_007_000 })).toEqual(entry.constants)
  })

  it("serves the chain's entry while the runtime is unread, so a cold start draws from it", () => {
    expect(constantsFor(entry, { genesis: "0xaa", specVersion: null })).toEqual(entry.constants)
  })

  it("serves nothing for another runtime, another chain, or no entry", () => {
    expect(constantsFor(entry, { genesis: "0xaa", specVersion: 3_008_000 })).toBeNull()
    expect(constantsFor(entry, { genesis: "0xbb", specVersion: 3_007_000 })).toBeNull()
    expect(constantsFor(null, { genesis: "0xaa", specVersion: 3_007_000 })).toBeNull()
  })

  it("parses what a product stored, and nothing that is not an entry", () => {
    expect(parseConstantsEntry(JSON.parse(JSON.stringify(entry)))).toEqual(entry)
    for (const stored of [null, undefined, "x", 3, [], {}, { ...entry, genesis: "" }, { ...entry, specVersion: "3007000" }, { ...entry, constants: null }, { ...entry, constants: { kickoutDelayBlocks: -1 } }, { ...entry, constants: { kickoutDelayBlocks: 1.5 } }]) {
      expect(parseConstantsEntry(stored)).toBeNull()
    }
  })

  it("holds one entry in memory, from what was stored or what was put", () => {
    const cache = constantsCache(entry)
    expect(cache.get({ genesis: "0xaa", specVersion: 3_007_000 })).toEqual(entry.constants)
    const upgraded = { ...entry, specVersion: 3_008_000, constants: { kickoutDelayBlocks: 100 } }
    cache.put(upgraded)
    expect(cache.get({ genesis: "0xaa", specVersion: 3_007_000 })).toBeNull()
    expect(cache.snapshot()).toEqual(upgraded)
    expect(constantsCache("garbage").snapshot()).toBeNull()
    expect(constantsCache().get({ genesis: "0xaa", specVersion: null })).toBeNull()
  })
})

describe("the block time, measured between two blocks", () => {
  const a = { number: 1_000, timestampMs: 10_000_000 }

  it("is the time between them over the blocks between them, in either order", () => {
    const b = { number: 1_100, timestampMs: 10_000_000 + 100 * 6_000 }
    expect(blockTimeBetween(a, b)).toBe(6_000)
    expect(blockTimeBetween(b, a)).toBe(6_000)
  })

  it("is nothing for samples too close, or whose clocks disagree with their order", () => {
    expect(blockTimeBetween(a, { number: a.number + MIN_BLOCK_SPAN - 1, timestampMs: a.timestampMs + 60_000 })).toBeNull()
    expect(blockTimeBetween(a, a)).toBeNull()
    expect(blockTimeBetween(a, { number: 2_000, timestampMs: a.timestampMs - 1 })).toBeNull()
    expect(blockTimeBetween(a, a, 0)).toBeNull()
  })

  it("measures from the oldest sample to the newest", () => {
    const meter = blockTimeMeter()
    expect(meter.blockTimeMs()).toBeNull()
    meter.sample(a)
    expect(meter.blockTimeMs()).toBeNull()
    meter.sample({ number: 1_010, timestampMs: a.timestampMs + 10 * 2_000 })
    expect(meter.blockTimeMs()).toBeNull()
    meter.sample({ number: 1_200, timestampMs: a.timestampMs + 200 * 2_000 })
    // an older read arriving late changes nothing
    meter.sample({ number: 1_100, timestampMs: 0 })
    expect(meter.blockTimeMs()).toBe(2_000)
  })

  it("starts again on a chain that started over", () => {
    const meter = blockTimeMeter()
    meter.sample(a)
    meter.sample({ number: 2_000, timestampMs: a.timestampMs + 1_000 * 2_000 })
    meter.sample({ number: 5, timestampMs: a.timestampMs + 3_000_000 })
    expect(meter.blockTimeMs()).toBeNull()
  })
})
