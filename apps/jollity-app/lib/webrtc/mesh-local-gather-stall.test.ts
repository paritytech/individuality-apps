// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * The zero-candidate stall (#1029) through the Mesh's own hooks: gathering
 * state, candidates and the supervisor tick, on the fake RTCPeerConnection.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { FakePC } from "./test-pc"
import type { LocalGatherStallEvidence } from "./local-gather-stall"

const ICE: RTCIceServer[] = [{ urls: "stun:stun.example.org" }, { urls: "turn:turn.example.org", username: "u", credential: "c" }]

async function setup(iceServers: RTCIceServer[] = ICE, iceTransportPolicy: RTCIceTransportPolicy = "all") {
  vi.resetModules()
  FakePC.last = []
  vi.stubGlobal("RTCPeerConnection", FakePC)
  const { Mesh } = await import("./mesh")
  const calls: Array<[boolean, LocalGatherStallEvidence | undefined]> = []
  const mesh = new Mesh(
    "a",
    { getVideoTracks: () => [], getTracks: () => [] } as unknown as MediaStream,
    { iceServers, iceTransportPolicy },
    () => {},
    () => {},
    () => {},
    () => {},
    { onLocalGatherStall: (stalled, evidence) => calls.push([stalled, evidence]) },
  )
  mesh.addPeer("b")
  mesh.addPeer("c")
  const [pcB, pcC] = FakePC.last
  return { mesh, pcB, pcC, calls }
}

function startGathering(pc: FakePC) {
  pc.iceGatheringState = "gathering"
  pc.onicegatheringstatechange!()
}

const candidate = { candidate: { type: "host", candidate: "candidate:1 1 udp 1 192.0.2.1 5000 typ host", toJSON: () => ({}) } }

describe("Mesh: no local candidate on any link", () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it("raises after 15 s of gathering with nothing, then clears on a late candidate", async () => {
    const { mesh, pcB, pcC, calls } = await setup()
    startGathering(pcB)
    startGathering(pcC)
    vi.advanceTimersByTime(12_000)
    expect(calls).toEqual([])
    vi.advanceTimersByTime(6_000)
    expect(calls).toHaveLength(1)
    expect(calls[0][0]).toBe(true)
    expect(calls[0][1]).toMatchObject({ peers: 2, iceServers: 2, turnServers: 1 })
    expect(calls[0][1]!.gatheringS).toBeGreaterThanOrEqual(15)
    pcB.onicecandidate!(candidate)
    expect(calls[1]).toEqual([false, undefined])
    vi.advanceTimersByTime(30_000)
    expect(calls).toHaveLength(2)
    mesh.close()
  })

  it("never raises once a candidate was seen while in front", async () => {
    const { mesh, pcB, pcC, calls } = await setup()
    startGathering(pcB)
    pcB.onicecandidate!(candidate)
    startGathering(pcC)
    vi.advanceTimersByTime(30_000)
    expect(calls).toEqual([])
    mesh.close()
  })

  it("an end marker or a candidate error is a sign of life too", async () => {
    const { mesh, pcB, calls } = await setup()
    startGathering(pcB)
    pcB.onicecandidateerror!({ errorCode: 701, url: "turn:turn.example.org" } as unknown as Event)
    vi.advanceTimersByTime(30_000)
    expect(calls).toEqual([])
    mesh.close()
  })

  it("does not count a link that never reached gathering", async () => {
    const { mesh, calls } = await setup()
    vi.advanceTimersByTime(30_000) // fake PCs start `complete`, never `gathering`
    expect(calls).toEqual([])
    mesh.close()
  })

  it("counts a phone with no ICE servers: host candidates need none", async () => {
    const { mesh, pcB, calls } = await setup([])
    startGathering(pcB)
    vi.advanceTimersByTime(18_000)
    expect(calls[0]?.[0]).toBe(true)
    mesh.close()
  })

  it("skips relay-only links", async () => {
    const { mesh, pcB, calls } = await setup(ICE, "relay")
    startGathering(pcB)
    vi.advanceTimersByTime(30_000)
    expect(calls).toEqual([])
    mesh.close()
  })

  it("an app switch is not a stall: hidden 30 s, then back in front", async () => {
    const { mesh, pcB, pcC, calls } = await setup()
    startGathering(pcB)
    startGathering(pcC)
    const page = { visibilityState: "hidden" }
    vi.stubGlobal("document", page)
    mesh.setSelfAway(true)
    vi.advanceTimersByTime(30_000)
    page.visibilityState = "visible"
    mesh.setSelfAway(false, 30_000)
    vi.advanceTimersByTime(6_000)
    expect(calls).toEqual([])
    mesh.close()
  })

  it("candidates from before a long background do not hide a stall after it (the #1029 case)", async () => {
    const { mesh, pcB, calls } = await setup()
    startGathering(pcB)
    pcB.onicecandidate!(candidate)
    const page = { visibilityState: "hidden" }
    vi.stubGlobal("document", page)
    mesh.setSelfAway(true)
    vi.advanceTimersByTime(60_000)
    page.visibilityState = "visible"
    mesh.setSelfAway(false, 60_000)
    startGathering(pcB) // the rebuilt gathering yields nothing
    vi.advanceTimersByTime(12_000)
    expect(calls).toEqual([])
    vi.advanceTimersByTime(6_000)
    expect(calls[0]?.[0]).toBe(true)
    mesh.close()
  })
})
