// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * #244: what the wire costs a room, on a store that routes by topic as the
 * node does (testRoom.ts). Eleven phones, each linked to the other ten (a
 * game of two 6-player rounds), Chrome's description sizes, a 600 ms store
 * hop. The bytes are the statement data each phone's subscriptions were
 * handed, which is what the RPC node sends it (hex doubles it on the wire).
 *
 * On main before #244 the room's one bundle (rule 7) cost each phone about
 * 860 KB in the first 4 minutes in this room: about 1.7 MB as hex, against
 * the 1.9 MB a player measured at 1,500 players over RPC (game 388).
 */
import { afterEach, describe, expect, it, vi } from "vitest"
import { CHROME, openRoom, quantile, roomClock, type RoomOptions } from "./testRoom"

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

const IDS = Array.from({ length: 11 }, (_, i) => `p${String(i).padStart(2, "0")}`)
const FOUR_MINUTES = 240_000

/** A room on `wire`, run for 4 minutes: set-up times, and per phone the KB and
 *  submits, and the submits after the first minute. */
async function measure(wire: RoomOptions["wire"], submitMs: number, extra: Partial<RoomOptions> = {}) {
  roomClock()
  const room = openRoom({ ids: IDS, wire, profile: { ...CHROME, submitMs, hopMs: 600 }, ...extra })
  await room.run(60_000)
  const up = room.pairUpTimes()
  const firstMinute = new Map([...room.phones].map(([id, p]) => [id, p.submits]))
  await room.run(FOUR_MINUTES - 60_000, 250)
  const phones = [...room.phones.values()]
  const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length
  const result = {
    room,
    p50: quantile(up, 0.5),
    max: Math.max(...up),
    kb: mean(phones.map((p) => p.bytesIn / 1024)),
    submits: mean(phones.map((p) => p.submits)),
    laterSubmits: mean(phones.map((p) => p.submits - (firstMinute.get(p.id) ?? 0))),
  }
  room.close()
  vi.useRealTimers()
  vi.restoreAllMocks()
  return result
}

const ROOM_BUNDLE = { bundle: true, deflateBundles: true } as const
const PER_PEER = { bundle: "per-peer", deflateBundles: true } as const

describe("what the wire costs a room of 11 (#244)", { timeout: 120_000 }, () => {
  it("one statement per co-player: under a tenth of the room bundle's bytes, every link up as fast", async () => {
    const shared = await measure(ROOM_BUNDLE, 300)
    const perPeer = await measure(PER_PEER, 300)
    // measured: ~595 KB a phone on the paced room bundle, ~25 KB per peer
    // (40 KB while an answer was refreshed after its link came up)
    expect(perPeer.kb).toBeLessThan(shared.kb / 10)
    expect(perPeer.kb).toBeLessThan(35)
    // set-up on a store that answers in 300 ms: measured 3.8 s p50, 5.2 s max (room bundle: 4.1 s, 4.6 s)
    expect(perPeer.max).toBeLessThan(Infinity)
    expect(perPeer.p50).toBeLessThanOrEqual(shared.p50 + 500)
    expect(perPeer.max).toBeLessThanOrEqual(shared.max + 1_500)
    // and fewer statements than one per frame
    const perFrame = await measure({ bundle: false }, 300)
    expect(perPeer.submits).toBeLessThan(perFrame.submits)
  })

  it("on a slow store the median link forms about as fast, and the slowest within twice the room bundle's", async () => {
    // 2 s a submit, two at a time: the phone with the lowest id offers to all
    // ten and the highest answers all ten, so their last statement waits
    // behind ten others (measured: 11 s p50 and 16 s max, against 10 s and 10 s)
    const shared = await measure(ROOM_BUNDLE, 2_000)
    const perPeer = await measure(PER_PEER, 2_000)
    expect(perPeer.max).toBeLessThan(Infinity)
    expect(perPeer.p50).toBeLessThanOrEqual(shared.p50 * 1.25)
    expect(perPeer.max).toBeLessThanOrEqual(shared.max * 2)
    expect(perPeer.kb).toBeLessThan(shared.kb / 10)
  })

  it("a player who never comes costs its co-players nothing after the first minute", async () => {
    const full = await measure(PER_PEER, 300)
    const twoMissing = await measure(PER_PEER, 300, { absent: new Set(["p03", "p07"]) })
    // nine phones link with each other; the two who never came get our offer
    // for UNHEARD_KEEP_MS and then nothing: past the first minute a phone
    // submits no more than in the full room
    expect(twoMissing.max).toBeLessThan(Infinity)
    expect(twoMissing.laterSubmits).toBeLessThanOrEqual(full.laterSubmits)
    expect(twoMissing.kb).toBeLessThanOrEqual(full.kb)
  })

  it("a late joiner links with everyone, and so does a phone whose subscription went deaf before it came (rule 10)", async () => {
    // p05's links are up when the node stops serving its subscription (20 s);
    // p10 comes 90 s in, after the others' offers to it have left the store
    const { room } = await measure(PER_PEER, 300, { late: { id: "p10", atMs: 90_000 }, deafFrom: { id: "p05", atMs: 20_000 } })
    for (const id of IDS) if (id !== "p10") expect(room.pairUpAt(id, "p10"), `${id}-p10`).toBeLessThan(FOUR_MINUTES)
    expect(room.phones.get("p05")!.subscribes).toBeGreaterThan(1)
    expect(room.phones.get("p05")!.transport.stats!().silentResubscribes).toBeGreaterThan(0)
  })
})
