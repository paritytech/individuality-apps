// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * #244: what the transport sends, and when (rules 7b, 9 and 10). The pacing
 * functions have their own properties (signalPacing.test.ts); these drive the
 * real transport over a fake store.
 */
import { createHash } from "node:crypto"
import { afterEach, describe, expect, it, vi } from "vitest"
import { HEARTBEAT_MS, SILENT_SUBSCRIPTION_MS, UNHEARD_KEEP_MS } from "./signalPacing"
import { sha256 } from "./statementCommon"
import { JOLLITY_WIRE, statementTransport, type StatementTransportOptions } from "./statementTransport"
import { fromHex, toHex, type StatementStoreLike, type WireStatement } from "./store"
import type { SignalHandlers, SignalTransport } from "./transport"

const enc = new TextEncoder()
const dec = new TextDecoder()
type AnyFrame = Record<string, unknown>
const NS = "test.ns"
const ROOM = "g9"
const PREFIX = "rtc"
const topic = async (what: string) => toHex(await sha256(`${NS}|${PREFIX}:${ROOM}:${what}`))

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

/** Fake time, with sha256 settled at once (as the other fake-time suites do). */
function fakeClock() {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"], now: 1_800_000_000_000 })
  vi.spyOn(crypto.subtle, "digest").mockImplementation(async (_algorithm, data) => {
    const bytes = createHash("sha256").update(Buffer.from(data as ArrayBuffer)).digest()
    return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer
  })
}
const tick = () => new Promise<void>((r) => setImmediate(r))
const settle = async () => {
  for (let i = 0; i < 20; i++) await tick()
}
/** fake time forward in 100 ms steps, the async work behind each settling */
const run = async (ms: number) => {
  for (let t = 0; t < ms; t += 100) {
    await vi.advanceTimersByTimeAsync(100)
    await settle()
  }
}

/** In-memory store: submits recorded (and optionally held), every subscription kept. */
function fakeStore() {
  const submitted: WireStatement[] = []
  const subs: Array<{ matchAny: string[]; cb: (page: { statements: Array<{ data?: string }> }) => void; live: boolean }> = []
  let hold: (() => Promise<void>) | null = null
  const store: StatementStoreLike = {
    createProofAuthorized: () => Promise.resolve("fake-proof"),
    submit: async (wire) => {
      if (hold) await hold()
      submitted.push(wire)
    },
    subscribe: (filter, cb) => {
      const sub = { matchAny: filter.matchAny, cb, live: true }
      subs.push(sub)
      return { unsubscribe: () => void (sub.live = false) }
    },
  }
  const decode = (w: WireStatement) => {
    const bytes = fromHex(w.data)
    return JSON.parse(dec.decode(bytes)) as AnyFrame
  }
  return {
    store,
    submitted,
    subs,
    frames: () => submitted.map(decode),
    decode,
    /** submits from now on wait for `gate` */
    holdWith: (gate: (() => Promise<void>) | null) => void (hold = gate),
    push: (...frames: AnyFrame[]) => {
      const page = { statements: frames.map((f) => ({ data: toHex(enc.encode(JSON.stringify(f))) })) }
      for (const s of subs.filter((x) => x.live)) s.cb(page)
    },
  }
}

function spies() {
  return {
    onPeerSession: vi.fn<(id: string, sid: string) => void>(),
    onPeerJoined: vi.fn<(id: string, name: string, seen?: boolean) => void>(),
    onPeerLeft: vi.fn<(id: string) => void>(),
    onSignal: vi.fn<(from: string, data: unknown) => void>(),
    onOpen: vi.fn<() => void>(),
  } satisfies SignalHandlers
}

async function open(
  fake: ReturnType<typeof fakeStore>,
  opts: Partial<StatementTransportOptions> & { peers?: string[] } = {},
): Promise<{ transport: SignalTransport; handlers: ReturnType<typeof spies> }> {
  const handlers = spies()
  const { peers, ...options } = opts
  const transport = statementTransport({ resolveStore: async () => fake.store, namespace: NS, log: () => {}, ...options })({
    base: "",
    room: ROOM,
    id: "me",
    name: "me",
    handlers,
    peers,
  })
  for (let i = 0; i < 50 && handlers.onOpen.mock.calls.length === 0; i++) await run(100)
  expect(handlers.onOpen).toHaveBeenCalled()
  return { transport, handlers }
}

const SID_A = "1800000000000-aaaa"
const SID_B = "1800000005000-bbbb" // the peer's reload
const hello = (from: string, sid = SID_A) => ({ t: "hello", from, sid, name: from })
const pairBundle = (from: string, to: string, sid: string, gen: string, sdp: string) => ({
  t: "b",
  from,
  sid,
  to,
  f: { p: { t: "hello", from, sid, name: from }, [`d:${to}`]: { t: "d", from, sid, name: from, gen, desc: { type: "offer", sdp } } },
})

describe("the app's wire (JOLLITY_WIRE)", () => {
  it("is v6, one statement per co-player, deflated", () => {
    expect(JOLLITY_WIRE).toEqual({ labelPrefix: "jollity:rtc-v6", bundle: "per-peer", deflateBundles: true })
  })
})

describe("one statement per co-player (rule 7b)", () => {
  it("puts our hello, then the desc and candidates for one peer, under that peer's inbox alone", async () => {
    fakeClock()
    const fake = fakeStore()
    const { transport } = await open(fake, { bundle: "per-peer", peers: ["p1", "p2"] })
    transport.setView?.("view-1")
    transport.send("p1", { rtc: { desc: { type: "offer", sdp: "o-p1" } } })
    transport.send("p1", { rtc: { cand: { candidate: "c1" } } })
    transport.send("p2", { rtc: { desc: { type: "offer", sdp: "o-p2" } } })
    await run(500)

    const pairs = fake.submitted.filter((w) => fake.decode(w).to !== undefined)
    const toP1 = pairs.filter((w) => fake.decode(w).to === "p1")
    expect(toP1).toHaveLength(1) // the desc and its candidates in one statement
    expect(toP1[0]!.topics).toEqual([await topic("inbox:p1")])
    const frame = fake.decode(toP1[0]!)
    expect(Object.keys(frame.f as AnyFrame)).toEqual(["p", "d:p1", "c:p1"]) // the hello first
    expect((frame.f as Record<string, AnyFrame>).p).toEqual({ t: "hello", from: "me", sid: frame.sid, name: "me" }) // no view
    expect(pairs.filter((w) => fake.decode(w).to === "p2")[0]!.topics).toEqual([await topic("inbox:p2")])
    // the presence hello, with the view, under our own topic
    const presence = fake.submitted.filter((w) => fake.decode(w).t === "hello")
    expect(presence.length).toBeGreaterThan(0)
    for (const w of presence) expect(w.topics).toEqual([await topic("from:me")])
    // and we listen to the roster and our inbox
    expect(fake.subs[0]!.matchAny).toEqual([await topic("inbox:me"), await topic("from:p1"), await topic("from:p2")])
    transport.close()
  })

  it("reads a per-peer bundle addressed to it, and drops one addressed to anyone else", async () => {
    fakeClock()
    const fake = fakeStore()
    const { transport, handlers } = await open(fake, { bundle: "per-peer", peers: ["p1"] })
    fake.push(pairBundle("p1", "someone-else", SID_A, `${SID_A}.1`, "not-ours"))
    await run(100)
    expect(handlers.onSignal).not.toHaveBeenCalled()
    expect(handlers.onPeerJoined).not.toHaveBeenCalledWith("p1", "p1", true)
    expect(transport.stats!().framesRecv).toBe(0)
    fake.push(pairBundle("p1", "me", SID_A, `${SID_A}.1`, "ours"))
    await run(100)
    expect(handlers.onPeerJoined).toHaveBeenCalledWith("p1", "p1", true)
    expect(handlers.onSignal.mock.calls.map(([, d]) => (d as { rtc: { desc: { sdp: string } } }).rtc.desc.sdp)).toEqual(["ours"])
    transport.close()
  })

  it("switches to a reload's session from its per-peer bundle before reading the desc in it", async () => {
    fakeClock()
    const fake = fakeStore()
    const { transport, handlers } = await open(fake, { bundle: "per-peer", peers: ["p1"] })
    fake.push(hello("p1", SID_A))
    await run(100)
    // the reload's first statement to us: its hello and its offer, in one
    fake.push(pairBundle("p1", "me", SID_B, `${SID_B}.1`, "after-reload"))
    await run(100)
    expect(handlers.onPeerSession.mock.calls).toEqual([["p1", SID_B]])
    expect(handlers.onSignal.mock.calls.map(([, d]) => (d as { rtc: { desc: { sdp: string } } }).rtc.desc.sdp)).toEqual(["after-reload"])
    transport.close()
  })

  it("never lets an old boot's per-peer bundle take the peer back, however long the live boot is silent", async () => {
    fakeClock()
    const fake = fakeStore()
    const { transport, handlers } = await open(fake, { bundle: "per-peer", peers: ["p1"] })
    fake.push(hello("p1", SID_A))
    await run(100)
    fake.push(hello("p1", SID_B)) // the reload, by its presence hello
    await run(100)
    expect(handlers.onPeerSession.mock.calls).toEqual([["p1", SID_B]])
    // the live boot goes quiet past SESSION_SILENT_MS; the old boot's pair
    // channel, which nothing overwrote, comes back on a resubscribe
    await run(45_000)
    fake.push(pairBundle("p1", "me", SID_A, `${SID_A}.7`, "stale"))
    await run(100)
    expect(handlers.onPeerSession.mock.calls).toEqual([["p1", SID_B]])
    expect(handlers.onSignal).not.toHaveBeenCalled()
    transport.close()
  })
})

describe("nothing twice that the store holds (rule 9)", () => {
  it("keeps a no-show's offer in the store for UNHEARD_KEEP_MS, then sends nothing more until it is heard", async () => {
    fakeClock()
    const fake = fakeStore()
    const { transport } = await open(fake, { bundle: "per-peer", peers: ["p1"] })
    transport.send("p1", { rtc: { desc: { type: "offer", sdp: "o1" } } })
    const toP1 = () => fake.frames().filter((f) => f.to === "p1").length
    await run(UNHEARD_KEEP_MS)
    // sent, then refreshed every 16 s while it is young
    expect(toP1()).toBe(4)
    await run(120_000)
    expect(toP1()).toBe(4) // a player who never came costs nothing more
    // it comes after all: its hello brings our offer at once
    fake.push(hello("p1"))
    await run(200)
    expect(toP1()).toBe(5)
    transport.close()
  })

  it("does not let a no-show hold the hello at every beat", async () => {
    fakeClock()
    const fake = fakeStore()
    const { transport } = await open(fake, { bundle: "per-peer", peers: ["p1", "p2"] })
    fake.push(hello("p2"))
    transport.send("p1", { rtc: { desc: { type: "offer", sdp: "o1" } } }) // p1 never comes
    transport.setLinked?.("p2", true)
    await run(60_000)
    const hellos = () => fake.frames().filter((f) => f.t === "hello").length
    const before = hellos()
    await run(64_000)
    expect(hellos() - before).toBe(4) // every 16 s, not every 8 s
    transport.close()
  })

  it("drops the offer a peer answered from the room's one bundle, and does not re-announce it on its hellos", async () => {
    fakeClock()
    const fake = fakeStore()
    const { transport } = await open(fake, { bundle: true, peers: ["p1"] })
    fake.push(hello("p1"))
    transport.send("p1", { rtc: { desc: { type: "offer", sdp: "o1" } } })
    transport.send("p1", { rtc: { cand: { candidate: "c1" } } })
    await run(1_000)
    const gen = fake.frames().map((f) => (f.f as Record<string, AnyFrame> | undefined)?.["d:p1"]).find(Boolean)!.gen as string
    fake.push({ t: "d", from: "p1", sid: SID_A, name: "p1", gen, desc: { type: "answer", sdp: "a1" } })
    await run(100)
    const carriesOffer = () => fake.frames().filter((f) => (f.f as AnyFrame | undefined)?.["d:p1"]).length
    const before = carriesOffer()
    // the link forms slowly: the peer's hellos keep coming, our candidates are still wanted
    for (let i = 0; i < 6; i++) {
      fake.push(hello("p1"))
      await run(8_000)
    }
    expect(carriesOffer()).toBe(before)
    const last = fake.frames().filter((f) => f.t === "b").at(-1)!
    expect(Object.keys(last.f as AnyFrame)).toEqual(["p", "c:p1"])
    transport.close()
  })

  it("slows the heartbeat while submits time out, and comes back after one lands", async () => {
    fakeClock()
    const fake = fakeStore()
    const { transport } = await open(fake, { bundle: "per-peer", peers: ["p1"], random: () => 0.5 })
    fake.push(hello("p1"))
    await run(1_000)
    // the store stops answering: every submit hangs, and times out after 12 s
    let release: () => void = () => {}
    const hung = new Promise<void>((r) => (release = r))
    fake.holdWith(() => hung)
    const attempts = () => transport.stats!().submitsFailed
    await run(180_000)
    // at the plain 8 s beat, 180 s holds ~22 hello attempts; backed off to
    // 16 then 32 s (the 0.5 draw is the middle of the spread), far fewer
    expect(attempts()).toBeGreaterThan(3)
    expect(attempts()).toBeLessThanOrEqual(8)
    // it answers again: the next submit that lands brings the beat back to 8 s
    fake.holdWith(null)
    release()
    await run(40_000)
    const ok = transport.stats!().submitsOk
    fake.push(hello("p1"))
    transport.setView?.("changed") // a hello with something new each refresh
    await run(32_000)
    expect(transport.stats!().submitsOk - ok).toBeGreaterThanOrEqual(2) // refreshes every 16 s again
    transport.close()
  })

  it("lets a frame the store does not hold take a free submit slot before a refresh", async () => {
    fakeClock()
    const fake = fakeStore()
    const { transport } = await open(fake, { bundle: "per-peer", peers: ["p1", "p2", "p3", "p4"] })
    for (const p of ["p1", "p2", "p3", "p4"]) fake.push(hello(p))
    transport.send("p1", { rtc: { desc: { type: "offer", sdp: "o1" } } })
    await run(9_000) // our offer to p1 is in the store, 8 s old
    // the store is slow now: two submits hold both slots
    const gates: Array<() => void> = []
    fake.holdWith(() => new Promise<void>((r) => gates.push(r)))
    transport.send("p2", { rtc: { desc: { type: "offer", sdp: "o2" } } })
    transport.send("p3", { rtc: { desc: { type: "offer", sdp: "o3" } } })
    await run(200)
    expect(gates).toHaveLength(2)
    // p1's hello asks for our offer again (a refresh of what the store holds), then a new offer to p4
    fake.push(hello("p1"))
    await run(200)
    transport.send("p4", { rtc: { desc: { type: "offer", sdp: "o4" } } })
    await run(200)
    fake.holdWith(null)
    gates.shift()!()
    await run(200)
    const order = fake.frames().map((f) => f.to).filter((to) => to === "p1" || to === "p4")
    expect(order.slice(-2)).toEqual(["p4", "p1"]) // the new offer went first
    for (const go of gates) go()
    transport.close()
  })
})

describe("a link that came up on our desc needs it from the store no more (rule 6)", () => {
  const descsTo = (fake: ReturnType<typeof fakeStore>, to: string) =>
    fake.frames().filter((f) => f.to === to && (f.f as AnyFrame)[`d:${to}`]).length
  /** the peer's hello every 8 s for `ms`, as a live co-player's */
  const heard = async (fake: ReturnType<typeof fakeStore>, ms: number) => {
    for (let t = 0; t < ms; t += 8_000) {
      fake.push(hello("p1"))
      await run(8_000)
    }
  }
  /** p1 offers to us */
  async function offered(fake: ReturnType<typeof fakeStore>) {
    const opened = await open(fake, { bundle: "per-peer", peers: ["p1"] })
    fake.push(pairBundle("p1", "me", SID_A, `${SID_A}.1`, "o1"))
    await run(100)
    return opened
  }
  const answer = (transport: SignalTransport) => {
    transport.send("p1", { rtc: { desc: { type: "answer", sdp: "a1" } } })
    transport.send("p1", { rtc: { cand: { candidate: "c1" } } })
  }

  it("does not refresh our answer once the link comes up on it, and sends it again if the link drops", async () => {
    fakeClock()
    const fake = fakeStore()
    const { transport } = await offered(fake)
    answer(transport)
    await run(500)
    expect(descsTo(fake, "p1")).toBe(1)
    transport.setLinked?.("p1", true)
    await heard(fake, 64_000)
    expect(descsTo(fake, "p1")).toBe(1) // it went out three times: refreshed at 16 and 32 s
    transport.setLinked?.("p1", false)
    await heard(fake, 16_000)
    expect(descsTo(fake, "p1")).toBeGreaterThan(1)
    transport.close()
  })

  it("still sends our answer when the link reads up before the store has taken it", async () => {
    fakeClock()
    const fake = fakeStore()
    const { transport } = await offered(fake)
    let release!: () => void
    const gate = new Promise<void>((r) => (release = r))
    fake.holdWith(() => gate)
    answer(transport)
    await run(500)
    transport.setLinked?.("p1", true)
    expect(descsTo(fake, "p1")).toBe(0) // still on its way
    fake.holdWith(null)
    release()
    await heard(fake, 64_000)
    expect(descsTo(fake, "p1")).toBe(1)
    transport.close()
  })

  it("still refreshes a desc sent while the link was already up: an ICE restart over the store", async () => {
    fakeClock()
    const fake = fakeStore()
    const { transport } = await open(fake, { bundle: "per-peer", peers: ["p1"] })
    fake.push(hello("p1"))
    await run(100)
    transport.setLinked?.("p1", true)
    transport.send("p1", { rtc: { desc: { type: "offer", sdp: "restart" } } })
    await heard(fake, 24_000)
    expect(descsTo(fake, "p1")).toBe(2) // sent, then refreshed before its TTL
    await heard(fake, 16_000) // its FRESH_DESC_MS runs out
    const after = descsTo(fake, "p1")
    await heard(fake, 40_000)
    expect(descsTo(fake, "p1")).toBe(after) // then quiet
    transport.close()
  })
})

describe("a subscription that falls silent is opened again (rule 10)", () => {
  it("subscribes again when no co-player is heard for the window, the wait doubling while it stays silent", async () => {
    fakeClock()
    const fake = fakeStore()
    const { transport } = await open(fake, { bundle: "per-peer", peers: ["p1"] })
    expect(fake.subs).toHaveLength(1)
    await run(SILENT_SUBSCRIPTION_MS + HEARTBEAT_MS)
    expect(fake.subs).toHaveLength(2)
    expect(fake.subs.filter((s) => s.live)).toHaveLength(1) // the old one is let go
    await run(SILENT_SUBSCRIPTION_MS * 2 + HEARTBEAT_MS)
    expect(fake.subs).toHaveLength(3)
    expect(transport.stats!().silentResubscribes).toBe(2)
    // a co-player is heard on the new one: the window starts over
    fake.push(hello("p1"))
    await run(SILENT_SUBSCRIPTION_MS + HEARTBEAT_MS)
    expect(fake.subs).toHaveLength(4)
    transport.close()
  })

  it("never subscribes again while the co-players' hellos keep coming", async () => {
    fakeClock()
    const fake = fakeStore()
    const { transport } = await open(fake, { bundle: "per-peer", peers: ["p1"] })
    for (let i = 0; i < 12; i++) {
      fake.push(hello("p1"))
      await run(16_000)
    }
    expect(fake.subs).toHaveLength(1)
    expect(transport.stats!().silentResubscribes).toBe(0)
    transport.close()
  })

  it("has nobody to listen for in an empty roster, so it never subscribes again", async () => {
    fakeClock()
    const fake = fakeStore()
    const { transport } = await open(fake, { bundle: "per-peer", peers: [] })
    await run(SILENT_SUBSCRIPTION_MS * 3)
    expect(fake.subs).toHaveLength(1) // its inbox, once
    expect(transport.stats!().silentResubscribes).toBe(0)
    transport.close()
  })
})
