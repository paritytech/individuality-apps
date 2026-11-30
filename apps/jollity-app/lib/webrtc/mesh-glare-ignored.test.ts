// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * The ignored statement glare on real Mesh (glare-ignored.ts is the tracker):
 * the impolite side `a` holds its own offer and takes the peer's offers for
 * glare, and the record says how the wait ended. Telemetry only: each test
 * reads the events and changes nothing in what Mesh does. The answer_timeout
 * exit is covered by the tracker test only: no Mesh schedule that ends an open
 * ignore in the yield (and not in the connect-by rebuild) was found, and the
 * cause mapping is one line in replaceForActor.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { GlareIgnoredEvent } from "./glare-ignored"
import { FakePC, sdp, setupMesh } from "./test-pc"

const offer = (body: string) => ({ rtc: { desc: { type: "offer", sdp: body } } }) as never
const answer = (body: string) => ({ rtc: { desc: { type: "answer", sdp: body } } }) as never

async function impolite() {
  const create = FakePC.prototype.createDataChannel
  vi.spyOn(FakePC.prototype, "createDataChannel").mockImplementation(function (this: FakePC, label: string, options?: RTCDataChannelInit) {
    const channel = create.call(this, label, options)
    if (this.channels.length === 1) queueMicrotask(() => void this.onnegotiationneeded?.())
    return channel
  })
  const glares: GlareIgnoredEvent[] = []
  const made = await setupMesh("a", "b", { onRtcEvent: (_peer, event) => event.kind === "glare_ignored" && glares.push({ exit: event.exit, ms: event.ms }) })
  await vi.advanceTimersByTimeAsync(0) // a's offer is out: a is the impolite side
  return { ...made, glares }
}

/** the parts of Mesh the commands below reach */
interface Inside {
  conns: Map<string, { decisionConnectionEpoch: number; pc: FakePC }>
  lastWire: Map<string, "statement" | "lane">
  glare: { ignored(peerId: string, now: number): void }
  executePeerCommand(peerId: string, command: unknown): unknown
  applyLaneAnswer(peerId: string, conn: unknown, sdp: string, generation: number): Promise<unknown>
}
const inside = (mesh: unknown) => mesh as Inside
/** the actor's ignore-offer, as the runner hands it to Mesh */
const ignoreOffer = (mesh: unknown, lane: boolean) =>
  inside(mesh).executePeerCommand("b", { kind: "ignore-offer", lane, connectionEpoch: inside(mesh).conns.get("b")!.decisionConnectionEpoch })

describe("the ignored statement glare, by how its wait ended", () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.advanceTimersByTime(60_000)
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it("answer_received: the peer's answer to our offer ends it, and two ignores before it count once", async () => {
    const { mesh, glares } = await impolite()
    await mesh.onRtc("b", offer(sdp("111")))
    await vi.advanceTimersByTimeAsync(400)
    await mesh.onRtc("b", offer(sdp("112")))
    await vi.advanceTimersByTimeAsync(600)
    expect(glares).toEqual([])
    await mesh.onRtc("b", answer(sdp("113")))
    expect(glares).toEqual([{ exit: "answer_received", ms: 1000 }])
    mesh.close()
    expect(glares).toHaveLength(1)
  })

  it("connect_by: the peer never answers, and the connect-by rebuild ends it (the shape of the slow ones)", async () => {
    const { mesh, glares } = await impolite()
    await mesh.onRtc("b", offer(sdp("111")))
    expect(glares).toEqual([])
    for (let i = 0; i < 12; i++) await vi.advanceTimersByTimeAsync(3000)
    expect(glares).toEqual([{ exit: "connect_by", ms: 30_000 }])
    mesh.close()
    expect(glares).toHaveLength(1)
  })

  it("rebuild: any other rebuild of the link ends it, under its own exit (the link's ICE fails)", async () => {
    const { mesh, pc, glares } = await impolite()
    await mesh.onRtc("b", answer(sdp("110")))
    pc.connectionState = "connected"
    pc.onconnectionstatechange!()
    pc.connectionState = "failed"
    pc.onconnectionstatechange!()
    await vi.advanceTimersByTimeAsync(3100) // a rebuilds and offers on a fresh connection
    expect(FakePC.last).toHaveLength(2)
    await mesh.onRtc("b", offer(sdp("111")))
    expect(glares).toEqual([])
    FakePC.last[1]!.connectionState = "failed"
    FakePC.last[1]!.onconnectionstatechange!()
    for (let i = 0; i < 4; i++) await vi.advanceTimersByTimeAsync(3000)
    expect(FakePC.last.length).toBe(3)
    expect(glares).toEqual([{ exit: "rebuild", ms: expect.any(Number) }])
    expect(glares[0]!.ms).toBeGreaterThan(0)
    mesh.close()
    expect(glares).toHaveLength(1)
  })

  it("rebuild: a rebuild Mesh makes outside the actor (rebuildAll) ends it too, so no wait is hidden by one", async () => {
    const { mesh, glares } = await impolite()
    await mesh.onRtc("b", offer(sdp("111")))
    await vi.advanceTimersByTimeAsync(1200)
    mesh.rebuildAll()
    expect(glares).toEqual([{ exit: "rebuild", ms: 1200 }])
    mesh.close()
    expect(glares).toHaveLength(1)
  })

  it("mesh_closed: closing the mesh ends an open one", async () => {
    const { mesh, glares } = await impolite()
    await mesh.onRtc("b", offer(sdp("111")))
    await vi.advanceTimersByTimeAsync(2500)
    mesh.close()
    expect(glares).toEqual([{ exit: "mesh_closed", ms: 2500 }])
  })

  it("peer_left: removing the peer ends an open one", async () => {
    const { mesh, glares } = await impolite()
    await mesh.onRtc("b", offer(sdp("111")))
    await vi.advanceTimersByTimeAsync(1500)
    mesh.removePeer("b")
    expect(glares).toEqual([{ exit: "peer_left", ms: 1500 }])
    mesh.close()
    expect(glares).toHaveLength(1)
  })

  it("no ignore, no record: a peer's offer on a link with no offer of ours is answered, not ignored", async () => {
    const glares: GlareIgnoredEvent[] = []
    const { mesh } = await setupMesh("b", "a", { onRtcEvent: (_peer, event) => event.kind === "glare_ignored" && glares.push({ exit: event.exit, ms: event.ms }) })
    await mesh.onRtc("a", offer(sdp("111")))
    await vi.advanceTimersByTimeAsync(5000)
    mesh.close()
    expect(glares).toEqual([])
  })

  it("answer_received: the answer to a lane-sent offer ends it too, so it is never left open to a later rebuild", async () => {
    const { mesh, glares } = await impolite()
    inside(mesh).glare.ignored("b", performance.now())
    await vi.advanceTimersByTimeAsync(2000)
    const conn = inside(mesh).conns.get("b")!
    await inside(mesh).applyLaneAnswer("b", conn, sdp("113"), 1)
    expect(glares).toEqual([{ exit: "answer_received", ms: expect.any(Number) }])
    expect(glares[0]!.ms).toBeGreaterThanOrEqual(2000) // the test stamps the start with performance.now, Mesh with monoNow
    expect(glares[0]!.ms).toBeLessThan(2100)
    mesh.close()
    expect(glares).toHaveLength(1)
  })

  it("an ignore while this side holds no offer of its own (have-remote-offer, mid-answer) opens no episode", async () => {
    const { mesh, glares } = await impolite()
    inside(mesh).conns.get("b")!.pc.signalingState = "have-remote-offer"
    ignoreOffer(mesh, false)
    await vi.advanceTimersByTimeAsync(3000)
    mesh.close()
    expect(glares).toEqual([])
  })

  it("an ignore while this side holds its offer (have-local-offer) opens one", async () => {
    const { mesh, glares } = await impolite()
    expect(inside(mesh).conns.get("b")!.pc.signalingState).toBe("have-local-offer")
    ignoreOffer(mesh, false)
    await vi.advanceTimersByTimeAsync(3000)
    mesh.close()
    expect(glares).toEqual([{ exit: "mesh_closed", ms: 3000 }])
  })

  it("the wire is the command's, not whichever wire spoke last: a statement glare counts after a lane description, a lane glare never does", async () => {
    const { mesh, glares } = await impolite()
    inside(mesh).lastWire.set("b", "lane") // the lane spoke last
    ignoreOffer(mesh, false) // but the glare the actor ignored was a statement one
    await vi.advanceTimersByTimeAsync(1000)
    mesh.close()
    expect(glares).toEqual([{ exit: "mesh_closed", ms: 1000 }])

    glares.length = 0
    const second = await impolite()
    second.glares.length = 0
    inside(second.mesh).lastWire.set("b", "statement") // the statement wire spoke last
    ignoreOffer(second.mesh, true) // but the glare was a lane one
    await vi.advanceTimersByTimeAsync(1000)
    second.mesh.close()
    expect(second.glares).toEqual([])
  })
})
