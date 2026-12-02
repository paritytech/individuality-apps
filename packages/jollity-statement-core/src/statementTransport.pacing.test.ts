// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * #244: one statement per co-player (rule 7b), driven on the real transport
 * over a fake store.
 */
import { createHash } from "node:crypto"
import { afterEach, describe, expect, it, vi } from "vitest"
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
