// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import { describe, expect, it, vi } from "vitest"

import { readLiveGenesis, servedGenesis, type Genesis } from "./served-genesis"

const hash = (byte: string) => `0x${byte.repeat(32)}` as Genesis
const OLD = hash("7f")
const BUILT = hash("ab")
const CURRENT = hash("ec")

/** A host that serves exactly `served`, and records what it was asked. */
function host(served: readonly Genesis[]) {
  const asked: Genesis[] = []
  const serves = vi.fn(async (genesis: Genesis) => {
    asked.push(genesis)
    return served.includes(genesis)
  })
  return { serves, asked }
}

describe("servedGenesis", () => {
  it("takes the first candidate the host serves, without asking the network", async () => {
    const { serves, asked } = host([CURRENT])
    const live = vi.fn(async () => CURRENT)
    expect(await servedGenesis({ candidates: [CURRENT, BUILT], serves, live })).toEqual({
      genesis: CURRENT,
      via: "served",
      index: 0,
    })
    expect(asked).toEqual([CURRENT])
    expect(live).not.toHaveBeenCalled()
  })

  it("passes over a stale answer from the host's discovery to a candidate it serves", async () => {
    const { serves } = host([BUILT])
    expect(await servedGenesis({ candidates: [OLD, BUILT], serves })).toEqual({ genesis: BUILT, via: "served", index: 1 })
  })

  it("asks the network when the host serves none of the candidates, and keeps its answer only if the host serves it", async () => {
    const served = host([CURRENT])
    expect(await servedGenesis({ candidates: [OLD, BUILT], serves: served.serves, live: async () => CURRENT })).toEqual({
      genesis: CURRENT,
      via: "live",
      index: -1,
    })
    expect(served.asked).toEqual([OLD, BUILT, CURRENT])

    const lying = host([CURRENT])
    expect(await servedGenesis({ candidates: [OLD], serves: lying.serves, live: async () => hash("99") })).toEqual({
      genesis: OLD,
      via: "none",
      index: 0,
    })
  })

  it("connects as before when the host cannot say, to the best candidate it did not refuse", async () => {
    expect(await servedGenesis({ candidates: [OLD, BUILT], serves: async () => null })).toEqual({
      genesis: OLD,
      via: "unconfirmed",
      index: 0,
    })
    const serves = vi.fn(async (genesis: Genesis) => (genesis === OLD ? false : null))
    expect(await servedGenesis({ candidates: [OLD, BUILT], serves })).toEqual({ genesis: BUILT, via: "unconfirmed", index: 1 })
    const throws = async () => {
      throw new Error("bridge closed")
    }
    expect((await servedGenesis({ candidates: [OLD], serves: throws })).via).toBe("unconfirmed")
  })

  it("skips missing, malformed and repeated candidates, and matches hashes in any case", async () => {
    const { serves, asked } = host([BUILT])
    const upper = BUILT.toUpperCase().replace("0X", "0x") as Genesis
    expect(
      await servedGenesis({ candidates: [null, undefined, "0x1234" as Genesis, upper, BUILT], serves }),
    ).toEqual({ genesis: BUILT, via: "served", index: 0 })
    expect(asked).toEqual([BUILT])
  })

  it("names no genesis when there is no candidate and the network does not answer", async () => {
    const live = vi.fn(async () => {
      throw new Error("offline")
    })
    expect(await servedGenesis({ candidates: [], serves: async () => false, live })).toEqual({
      genesis: null,
      via: "none",
      index: -1,
    })
  })
})

/** A fake socket: `reply` is what the node sends once asked, or undefined for silence. */
function socket(reply: string | undefined | "error") {
  const sent: string[] = []
  const fake = {
    onopen: null as (() => void) | null,
    onmessage: null as ((event: { data: unknown }) => void) | null,
    onerror: null as (() => void) | null,
    onclose: null as (() => void) | null,
    send: (data: string) => {
      sent.push(data)
      if (reply === "error") fake.onerror?.()
      else if (reply !== undefined) fake.onmessage?.({ data: reply })
    },
    close: vi.fn(),
  }
  queueMicrotask(() => fake.onopen?.())
  return { fake, sent, open: () => fake as unknown as WebSocket }
}

describe("readLiveGenesis", () => {
  it("asks for block zero's hash and returns it lowercased", async () => {
    const { open, sent, fake } = socket(JSON.stringify({ jsonrpc: "2.0", id: 1, result: CURRENT.toUpperCase().replace("0X", "0x") }))
    expect(await readLiveGenesis("wss://node", 1_000, open)).toBe(CURRENT)
    expect(JSON.parse(sent[0]!)).toMatchObject({ method: "chain_getBlockHash", params: [0] })
    expect(fake.close).toHaveBeenCalled()
  })

  it("returns null for an error, a reply that is not a hash, or silence past the timeout", async () => {
    expect(await readLiveGenesis("wss://node", 1_000, socket("error").open)).toBeNull()
    expect(await readLiveGenesis("wss://node", 1_000, socket(JSON.stringify({ id: 1, result: "0x12" })).open)).toBeNull()
    expect(await readLiveGenesis("wss://node", 1_000, socket("not json").open)).toBeNull()
    vi.useFakeTimers()
    const silent = readLiveGenesis("wss://node", 1_000, socket(undefined).open)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(await silent).toBeNull()
    vi.useRealTimers()
  })

  it("returns null when the socket cannot be opened", async () => {
    const refuse = () => {
      throw new Error("blocked")
    }
    expect(await readLiveGenesis("wss://node", 1_000, refuse)).toBeNull()
  })
})
