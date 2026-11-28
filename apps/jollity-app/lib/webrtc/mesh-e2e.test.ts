// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const configFromEnvironment = vi.hoisted(() => vi.fn((): { testTag: string } | null => null))
vi.mock("../telemetry/init", () => ({ configFromEnvironment }))
import { decodeChannelMessage, encodeChannelMessage, encodePeerConnectionSignal, USE_CASE_RENEGOTIATION } from "@jollity/statement-core"
import { E2E_RENEGOTIATION_USE_CASE, MeshE2E, meshFaultsEnabled } from "./mesh-e2e"
import { FakeChannel, FakePC, sdp, setupMesh } from "./test-pc"

type SetupArgs = Parameters<typeof setupMesh>

/** A mesh with the fault personas' seams attached, as useMesh attaches them
 *  on a test-tagged previewnet page. */
async function setupSeams(myId: string, peerId: string, opts: SetupArgs[2] = {}, local?: SetupArgs[3], onStream?: SetupArgs[4]) {
  const e2e = new MeshE2E()
  const setup = await setupMesh(myId, peerId, { ...opts, e2e }, local, onStream)
  return { ...setup, e2e }
}

const open = (pc: FakePC) => {
  pc.connectionState = "connected"
  if (!pc.channels[0]) {
    const channel = new FakeChannel()
    pc.channels.push(channel)
    ;(pc.ondatachannel as (event: { channel: FakeChannel }) => void)({ channel })
  }
  pc.channels[0]!.readyState = "open"
}

const answer = async (pc: FakePC) => {
  const frame = encodeChannelMessage({
    id: USE_CASE_RENEGOTIATION,
    data: encodePeerConnectionSignal({ tag: "Answer", value: "v=0" }),
  })
  ;(pc.channels[0]!.onmessage as (event: { data: unknown }) => void)({ data: new Uint8Array(frame).buffer })
  await Promise.resolve()
  await Promise.resolve()
}

describe("test-tagged forced lane renegotiation", () => {
  const logs: string[] = []

  beforeEach(() => {
    logs.length = 0
    vi.stubEnv("NEXT_PUBLIC_E2E_HARNESS", "1")
    vi.spyOn(console, "log").mockImplementation((...parts) => logs.push(parts.join(" ")))
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
  })

  it("requests all five eligible peers exactly once while only a canonical local initiator offers", async () => {
    const { mesh, e2e } = await setupSeams("m", "a", {
      decisionRoom: "g7",
      decisionRoomEpoch: 3,
    })
    for (const peer of ["b", "c", "d", "z"]) mesh.addPeer(peer)
    for (const pc of FakePC.last) open(pc)

    const first = await e2e.forceLaneRenegotiationOnce("game259-round-1-burst", 5)
    const sent = FakePC.last.map((pc) => pc.channels[0]!.send.mock.calls.map(([bytes]) => decodeChannelMessage(bytes as Uint8Array).id))
    expect(first).toMatchObject({ requestedPeers: ["a", "b", "c", "d", "z"], rejectedPeers: [], duplicate: false })
    expect(sent.flat().filter((id) => id === USE_CASE_RENEGOTIATION)).toHaveLength(1)
    expect(sent.flat().filter((id) => id !== USE_CASE_RENEGOTIATION)).toHaveLength(4)
    expect(logs.filter((line) => line.includes("e2e-renegotiation stage=requested"))).toHaveLength(5)

    await expect(e2e.forceLaneRenegotiationOnce("game259-round-1-burst", 5)).resolves.toMatchObject({ duplicate: true })
    expect(FakePC.last.map((pc) => pc.channels[0]!.send.mock.calls.length)).toEqual(sent.map((calls) => calls.length))
    mesh.close()
  })

  it("mints two sequential statement generations on one connected peer instead of waiting for media heal 3", async () => {
    const { mesh, e2e, pc, signals } = await setupSeams("a", "b", {})
    open(pc)
    pc.onconnectionstatechange!()
    vi.useFakeTimers()

    const pending = e2e.forceStatementGenerationsOnce("late-signal-two-generations", "b")
    await vi.advanceTimersByTimeAsync(0)
    expect(FakePC.last).toHaveLength(2)

    const connectReplacement = async (replacement: FakePC) => {
      await replacement.fireDataChannelNegotiationNeeded()
      await replacement.setRemoteDescription({ type: "answer", sdp: "v=0" })
      open(replacement)
      replacement.onconnectionstatechange!()
      await vi.advanceTimersByTimeAsync(100)
    }
    await connectReplacement(FakePC.last[1]!)
    expect(FakePC.last).toHaveLength(3)
    await connectReplacement(FakePC.last[2]!)

    await expect(pending).resolves.toMatchObject({ peerId: "b", replacements: 2, rejectedReason: null, duplicate: false })
    expect(signals).toHaveLength(2)
    await expect(e2e.forceStatementGenerationsOnce("late-signal-two-generations", "b")).resolves.toMatchObject({ duplicate: true })
    expect(FakePC.last).toHaveLength(3)
    mesh.close()
  })

  it("mints both generations when the tagged bot is the deterministic answerer", async () => {
    const { mesh, e2e, pc, signals } = await setupSeams("b", "a", {})
    open(pc)
    pc.onconnectionstatechange!()
    vi.useFakeTimers()

    const pending = e2e.forceStatementGenerationsOnce("late-signal-answerer-generations", "a")
    await vi.advanceTimersByTimeAsync(0)
    expect(FakePC.last).toHaveLength(2)

    const connectReplacement = async (replacement: FakePC) => {
      expect(await replacement.fireDataChannelNegotiationNeeded()).toBe(true)
      await replacement.setRemoteDescription({ type: "answer", sdp: "v=0" })
      open(replacement)
      replacement.onconnectionstatechange!()
      await vi.advanceTimersByTimeAsync(100)
    }
    await connectReplacement(FakePC.last[1]!)
    expect(FakePC.last).toHaveLength(3)
    await connectReplacement(FakePC.last[2]!)

    await expect(pending).resolves.toMatchObject({ peerId: "a", replacements: 2, rejectedReason: null })
    expect(signals).toHaveLength(2)
    mesh.close()
  })

  it("does not cache temporary generation ineligibility", async () => {
    const { mesh, e2e, pc } = await setupSeams("a", "b", {})
    open(pc)
    pc.signalingState = "have-local-offer"
    vi.useFakeTimers()

    const first = e2e.forceStatementGenerationsOnce("late-signal-retry", "b")
    await vi.advanceTimersByTimeAsync(20_000)
    await expect(first).resolves.toMatchObject({ rejectedReason: "requested peer not eligible", duplicate: false })

    pc.signalingState = "stable"
    const retry = e2e.forceStatementGenerationsOnce("late-signal-retry", "b")
    await vi.advanceTimersByTimeAsync(0)
    expect(FakePC.last).toHaveLength(2)
    mesh.setRound(1)
    await vi.advanceTimersByTimeAsync(100)
    await expect(retry).resolves.toMatchObject({ rejectedReason: "mesh closed or round changed", duplicate: false })
    mesh.close()
  })

  it("replaces a dropped-answer link twice and connects the second same-stream PC", async () => {
    const streams: MediaStream[] = []
    const { mesh, e2e, pc, signals } = await setupSeams(
      "b",
      "a",
      {},
      undefined,
      (_peer, stream) => streams.push(stream),
    )
    open(pc)
    const tagged = pc as FakePC & { __jollityE2EPeerId?: string; __jollityE2EPolite?: boolean }
    expect(tagged.__jollityE2EPeerId).toBe("a")
    expect(tagged.__jollityE2EPolite).toBe(true)

    await expect(e2e.forcePeerRebuildOnce("dropped-answer-first", "a")).resolves.toMatchObject({
      peerId: "a", rebuilt: true, rejectedReason: null, duplicate: false,
    })
    expect(FakePC.last).toHaveLength(2)
    expect(pc.close).toHaveBeenCalledOnce()

    const stream = { id: "peer-stream" } as MediaStream
    const track = { kind: "video", addEventListener: () => {} }
    const firstReplacement = FakePC.last[1]!
    firstReplacement.ontrack!({ track, streams: [stream] })
    await mesh.onRtc("a", { rtc: { desc: { type: "offer", sdp: sdp("remote-first") } } })
    expect(firstReplacement.localDescription?.type).toBe("answer")
    expect(signals).toHaveLength(1)
    const [droppedAnswer] = signals.splice(0)
    expect(droppedAnswer).toMatchObject({ rtc: { desc: { type: "answer" } } })
    await expect(e2e.forcePeerRebuildOnce("dropped-answer-first", "a")).resolves.toMatchObject({ duplicate: true })
    expect(FakePC.last).toHaveLength(2)

    await expect(e2e.forcePeerRebuildOnce("dropped-answer-second", "a")).resolves.toMatchObject({
      peerId: "a", rebuilt: true, rejectedReason: null, duplicate: false,
    })
    expect(FakePC.last).toHaveLength(3)
    expect(firstReplacement.close).toHaveBeenCalledOnce()

    const secondReplacement = FakePC.last[2]!
    expect(secondReplacement).not.toBe(firstReplacement)
    secondReplacement.ontrack!({ track, streams: [stream] })
    await mesh.onRtc("a", { rtc: { desc: { type: "offer", sdp: sdp("remote-second") } } })
    expect(secondReplacement.localDescription?.type).toBe("answer")
    expect(signals).toHaveLength(1)
    open(secondReplacement)
    secondReplacement.onconnectionstatechange!()

    expect(streams).toEqual([stream, stream])
    expect(mesh.health().get("a")).toMatchObject({ conn: "connected", everConnected: true })
    mesh.close()
  })

  it("fails all-or-nothing with zero requests when one lane is not eligible", async () => {
    const { mesh, e2e } = await setupSeams("a", "b", {})
    mesh.addPeer("c")
    for (const pc of FakePC.last) open(pc)
    FakePC.last[1]!.signalingState = "have-local-offer"

    vi.useFakeTimers()
    const pending = e2e.forceLaneRenegotiationOnce("game259-round-1-burst", 2)
    await vi.advanceTimersByTimeAsync(3_000)
    await expect(pending).resolves.toMatchObject({
      requestedPeers: [], rejectedPeers: [{ peerId: "c", reason: "signaling have-local-offer" }],
    })
    expect(FakePC.last.every((pc) => pc.channels[0]!.send.mock.calls.length === 0)).toBe(true)
    mesh.close()
  })

  it("waits briefly for every lane to become eligible before firing once", async () => {
    const { mesh, e2e, pc } = await setupSeams("a", "b", {})
    open(pc)
    pc.signalingState = "have-local-offer"

    vi.useFakeTimers()
    const pending = e2e.forceLaneRenegotiationOnce("game259-round-1-burst", 1)
    await vi.advanceTimersByTimeAsync(200)
    expect(pc.channels[0]!.send).not.toHaveBeenCalled()
    pc.signalingState = "stable"
    await vi.advanceTimersByTimeAsync(100)
    await expect(pending).resolves.toMatchObject({ requestedPeers: ["b"], rejectedPeers: [] })
    expect(pc.channels[0]!.send).toHaveBeenCalledTimes(1)
    mesh.close()
  })

  it("rejects a stale request without touching a lane when the round changes during eligibility polling", async () => {
    const { mesh, e2e, pc } = await setupSeams("a", "b", {})
    open(pc)
    pc.signalingState = "have-local-offer"

    vi.useFakeTimers()
    const pending = e2e.forceLaneRenegotiationOnce("game259-round-1-burst", 1)
    mesh.setRound(1)
    await vi.advanceTimersByTimeAsync(100)
    await expect(pending).resolves.toMatchObject({
      requestedPeers: [], rejectedPeers: [{ peerId: "*", reason: "mesh closed or round changed while waiting" }],
    })
    expect(pc.channels[0]!.send).not.toHaveBeenCalled()
    mesh.close()
  })

  it("lets only the remote canonical initiator honor an answerer's request, once", async () => {
    const answerer = await setupSeams("m", "a", {})
    open(answerer.pc)
    await answerer.e2e.forceLaneRenegotiationOnce("game259-round-1-burst", 1)
    const requestFrame = answerer.pc.channels[0]!.send.mock.calls[0]![0] as Uint8Array

    const initiator = await setupSeams("a", "m", {})
    open(initiator.pc)
    const receive = () => (initiator.pc.channels[0]!.onmessage as (event: { data: unknown }) => void)({ data: requestFrame.buffer })
    receive()
    receive()
    await Promise.resolve()
    await Promise.resolve()
    const laneOffers = initiator.pc.channels[0]!.send.mock.calls.filter(([bytes]) => decodeChannelMessage(bytes as Uint8Array).id === USE_CASE_RENEGOTIATION)
    expect(laneOffers).toHaveLength(1)
    initiator.mesh.close()
  })

  it("does not emit a remotely requested forced offer after its round changes during setLocalDescription", async () => {
    const answerer = await setupSeams("m", "a", {})
    open(answerer.pc)
    await answerer.e2e.forceLaneRenegotiationOnce("game259-round-1-burst", 1)
    const requestFrame = answerer.pc.channels[0]!.send.mock.calls[0]![0] as Uint8Array
    answerer.mesh.close()

    const initiator = await setupSeams("a", "m", {})
    open(initiator.pc)
    const original = initiator.pc.setLocalDescription.bind(initiator.pc)
    let release!: () => void
    const held = new Promise<void>((resolve) => { release = resolve })
    initiator.pc.setLocalDescription = vi.fn(async (...args: Parameters<typeof original>) => {
      await held
      return original(...args)
    })
    ;(initiator.pc.channels[0]!.onmessage as (event: { data: unknown }) => void)({ data: requestFrame.buffer })
    await vi.waitFor(() => expect(initiator.pc.setLocalDescription).toHaveBeenCalled())
    initiator.mesh.setRound(1)
    release()
    await vi.waitFor(() => expect(initiator.pc.signalingState).toBe("stable"))
    expect(initiator.pc.channels[0]!.send.mock.calls.filter(([bytes]) => decodeChannelMessage(bytes as Uint8Array).id === USE_CASE_RENEGOTIATION)).toHaveLength(0)
    initiator.mesh.close()
  })

  it("arms fresh-video only after the forced answer and records the first later frame once", async () => {
    const { mesh, e2e, pc } = await setupSeams("a", "z", {})
    open(pc)
    await e2e.forceLaneRenegotiationOnce("game259-round-1-burst", 1)
    ;(mesh as unknown as { sawFrames(peer: string, conn: unknown, frames: number, now: number): void }).sawFrames("z", (mesh as unknown as { conns: Map<string, unknown> }).conns.get("z"), 10, 1)
    expect(logs.some((line) => line.includes("stage=fresh-video"))).toBe(false)

    pc.signalingState = "have-local-offer"
    await answer(pc)
    const conn = (mesh as unknown as { conns: Map<string, unknown> }).conns.get("z")
    ;(mesh as unknown as { sawFrames(peer: string, conn: unknown, frames: number, now: number): void }).sawFrames("z", conn, 11, 2)
    ;(mesh as unknown as { sawFrames(peer: string, conn: unknown, frames: number, now: number): void }).sawFrames("z", conn, 12, 3)
    expect(logs.filter((line) => line.includes("stage=answer-received"))).toHaveLength(1)
    expect(logs.filter((line) => line.includes("stage=fresh-video"))).toHaveLength(1)
    mesh.close()
  })

  it("uses the first post-answer stats observation only as the fresh-video baseline", async () => {
    const { mesh, e2e, pc } = await setupSeams("a", "z", {})
    open(pc)
    await e2e.forceLaneRenegotiationOnce("game259-round-1-burst", 1)
    pc.signalingState = "have-local-offer"
    await answer(pc)

    const conn = (mesh as unknown as { conns: Map<string, unknown> }).conns.get("z")
    ;(mesh as unknown as { sawFrames(peer: string, conn: unknown, frames: number, now: number): void }).sawFrames("z", conn, 10, 1)
    expect(logs.some((line) => line.includes("stage=fresh-video"))).toBe(false)
    ;(mesh as unknown as { sawFrames(peer: string, conn: unknown, frames: number, now: number): void }).sawFrames("z", conn, 11, 2)
    expect(logs.filter((line) => line.includes("stage=fresh-video"))).toHaveLength(1)
    mesh.close()
  })

  it("does not mis-tag a later ordinary offer and answer as the forced proof", async () => {
    const { mesh, e2e, pc } = await setupSeams("a", "z", {})
    open(pc)
    await e2e.forceLaneRenegotiationOnce("game259-round-1-burst", 1)
    pc.signalingState = "have-local-offer"
    await answer(pc)

    await (mesh as unknown as { offerOnLane(peerId: string, conn: unknown): Promise<void> }).offerOnLane(
      "z",
      (mesh as unknown as { conns: Map<string, unknown> }).conns.get("z"),
    )
    await answer(pc)
    expect(logs.filter((line) => line.includes("stage=offer-sent"))).toHaveLength(1)
    expect(logs.filter((line) => line.includes("stage=answer-received"))).toHaveLength(1)
    mesh.close()
  })

  it("logs a dropped remote request instead of letting another offer satisfy it", async () => {
    const answerer = await setupSeams("m", "a", {})
    open(answerer.pc)
    await answerer.e2e.forceLaneRenegotiationOnce("game259-round-1-burst", 1)
    const requestFrame = answerer.pc.channels[0]!.send.mock.calls[0]![0] as Uint8Array
    const answererConn = (answerer.mesh as unknown as { conns: Map<string, unknown> }).conns.get("a")

    const initiator = await setupSeams("a", "m", {})
    open(initiator.pc)
    initiator.pc.signalingState = "have-local-offer"
    ;(initiator.pc.channels[0]!.onmessage as (event: { data: unknown }) => void)({ data: requestFrame.buffer })
    await vi.waitFor(() => expect(logs.some((line) => line.includes("stage=request-dropped"))).toBe(true))
    expect(initiator.pc.channels[0]!.send).toHaveBeenCalledTimes(1)
    const droppedFrame = initiator.pc.channels[0]!.send.mock.calls[0]![0] as Uint8Array
    const dropped = decodeChannelMessage(droppedFrame)
    await answerer.e2e.controlFrame("a", answererConn as Parameters<MeshE2E["controlFrame"]>[1], dropped.data)
    await vi.waitFor(() => expect(logs.filter((line) => line.includes("stage=request-dropped"))).toHaveLength(2))
    answerer.mesh.close()
    initiator.mesh.close()
  })

  it("does not emit a forced offer after the round changes during setLocalDescription", async () => {
    const { mesh, e2e, pc } = await setupSeams("a", "z", {})
    open(pc)
    const original = pc.setLocalDescription.bind(pc)
    let release!: () => void
    const held = new Promise<void>((resolve) => { release = resolve })
    pc.setLocalDescription = vi.fn(async (...args: Parameters<typeof original>) => {
      await held
      return original(...args)
    })

    const pending = e2e.forceLaneRenegotiationOnce("game259-round-1-burst", 1)
    await vi.waitFor(() => expect(pc.setLocalDescription).toHaveBeenCalled())
    mesh.setRound(1)
    release()
    await pending
    expect(pc.channels[0]!.send).not.toHaveBeenCalled()
    expect(pc.signalingState).toBe("stable")
    mesh.close()
  })

  it("seams never attached to a mesh do nothing", async () => {
    const e2e = new MeshE2E()
    await expect(e2e.forceLaneRenegotiationOnce("game259-round-1-burst", 1)).resolves.toMatchObject({ requestedPeers: [], rejectedPeers: [{ reason: "test hook disabled" }] })
    await expect(e2e.forceStatementGenerationsOnce("late-signal-two-generations", "a")).resolves.toMatchObject({ replacements: 0, rejectedReason: "test hook disabled" })
    await expect(e2e.forcePeerRebuildOnce("dropped-answer-first", "a")).resolves.toMatchObject({ rebuilt: false, rejectedReason: "test hook disabled" })
  })

  it("leaves a mesh without seams as it was: no PC tags, the same log lines, and a bot's control frame swallowed", async () => {
    const delivered: Uint8Array[] = []
    vi.resetModules()
    FakePC.last = []
    vi.stubGlobal("RTCPeerConnection", FakePC)
    const { Mesh } = await import("./mesh")
    const mesh = new Mesh("m", { getVideoTracks: () => [], getTracks: () => [] } as unknown as MediaStream, {}, () => {}, () => {}, () => {}, (_peer, bytes) => delivered.push(bytes))
    mesh.addPeer("a")
    const pc = FakePC.last[0]!
    open(pc)
    expect("__jollityE2EPeerId" in pc).toBe(false)
    expect("__jollityE2EPolite" in pc).toBe(false)
    ;(pc.channels[0] as FakeChannel & { __e2eDataChannelFaultId?: string }).__e2eDataChannelFaultId = "offer-1"
    const conn = (mesh as unknown as { conns: Map<string, unknown> }).conns.get("a")
    ;(mesh as unknown as { beginNoVideoRebuild(peer: string, conn: unknown, now: number): void }).beginNoVideoRebuild("a", conn, 1)
    mesh.setRound(0)
    ;(mesh as unknown as { sawFrames(peer: string, conn: unknown, frames: number, now: number): void }).sawFrames("a", conn, 10, 2)
    expect(logs.filter((line) => line.includes("no-video-rebuild"))).toEqual([
      expect.stringMatching(/^\[jollity-rtc\] media-stall: no-video-rebuild peer=a signalingState=stable round=/),
    ])
    expect(logs.filter((line) => line.includes("round-link"))).toEqual([
      "[jollity-rtc] round-link stage=channel-open round=1 peer=a",
      "[jollity-rtc] round-link stage=first-video round=1 peer=a",
    ])

    const control = new Uint8Array(encodeChannelMessage({ id: E2E_RENEGOTIATION_USE_CASE, data: new TextEncoder().encode('{"kind":"request","requestId":"x","round":0}') }))
    ;(pc.channels[0]!.onmessage as (event: { data: unknown }) => void)({ data: control.buffer })
    await Promise.resolve()
    expect(delivered).toHaveLength(0)
    expect(pc.channels[0]!.send).not.toHaveBeenCalled()
    mesh.close()
  })

  it("tags the round-link line only while the injected fault is armed for that round", async () => {
    const { mesh, pc } = await setupSeams("m", "a")
    open(pc)
    mesh.setRound(0)
    ;(pc.channels[0] as FakeChannel & { __e2eDataChannelFaultId?: string }).__e2eDataChannelFaultId = "offer-1"
    const conns = (mesh as unknown as { conns: Map<string, unknown> }).conns
    ;(mesh as unknown as { beginNoVideoRebuild(peer: string, conn: unknown, now: number): void }).beginNoVideoRebuild("a", conns.get("a"), 1)
    ;(mesh as unknown as { sawFrames(peer: string, conn: unknown, frames: number, now: number): void }).sawFrames("a", conns.get("a"), 10, 2)
    mesh.setRound(1)
    ;(mesh as unknown as { sawFrames(peer: string, conn: unknown, frames: number, now: number): void }).sawFrames("a", conns.get("a"), 20, 3)
    expect(logs.filter((line) => line.includes("no-video-rebuild"))).toEqual([
      expect.stringMatching(/^\[jollity-rtc\] media-stall: no-video-rebuild peer=a fault=offer-1 signalingState=/),
    ])
    expect(logs.filter((line) => line.includes("stage=first-video"))).toEqual([
      "[jollity-rtc] round-link stage=first-video round=1 fault=offer-1 peer=a",
      "[jollity-rtc] round-link stage=first-video round=2 peer=a",
    ])
    mesh.close()
  })

  it("keeps the fault through a rebuild, whichever end won the race", async () => {
    const { mesh, pc, e2e } = await setupSeams("m", "a")
    open(pc)
    mesh.setRound(0)
    ;(pc.channels[0] as FakeChannel & { __e2eDataChannelFaultId?: string }).__e2eDataChannelFaultId = "offer-1"
    await e2e.forcePeerRebuildOnce("rebuild-1", "a")
    const replacement = FakePC.last[1]!
    open(replacement)
    const conn = (mesh as unknown as { conns: Map<string, unknown> }).conns.get("a")
    ;(mesh as unknown as { sawFrames(peer: string, conn: unknown, frames: number, now: number): void }).sawFrames("a", conn, 5, 2)
    expect(logs).toContain("[jollity-rtc] round-link stage=first-video round=1 fault=offer-1 peer=a")
    mesh.close()
  })
})

describe("which pages' meshes get the seams (useMesh, in a flagged build)", () => {
  it("a page with an empty test tag, or no telemetry config, does not: a real previewnet player gets none", () => {
    configFromEnvironment.mockReturnValueOnce({ testTag: "" })
    expect(meshFaultsEnabled()).toBe(false)
    configFromEnvironment.mockReturnValueOnce(null)
    expect(meshFaultsEnabled()).toBe(false)
  })
  it("a page whose test tag is set does, read without turning telemetry on", () => {
    configFromEnvironment.mockReturnValueOnce({ testTag: "e2e-run" })
    expect(meshFaultsEnabled()).toBe(true)
    expect(configFromEnvironment).toHaveBeenLastCalledWith({ allowHarnessOnly: true })
  })
})
