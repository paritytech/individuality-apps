// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Mesh's wiring of the long-return candidate probe (#175): the window opens
 * at an answerer's own local description, not at its creation, and a
 * connection closed inside the window drops the sample.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("../telemetry/metrics", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../telemetry/metrics")>()),
  recordCount: vi.fn(),
  recordDistribution: vi.fn(),
}))

import { FakePC, sdp } from "./test-pc"

const NAME = "rtc.return_local_candidates"

async function arm() {
  vi.resetModules()
  FakePC.last = []
  vi.stubGlobal("RTCPeerConnection", FakePC)
  const reload = await import("../resume-reload")
  const metrics = await import("../telemetry/metrics")
  const { Mesh } = await import("./mesh")
  reload.resetResumeReloadForTests()
  vi.mocked(metrics.recordDistribution).mockClear()
  const context = { screen: "waiting", stage: "none", playStarted: false } as const
  reload.observeForegroundReturn({ awayMs: reload.LONG_RETURN_OBSERVE_MS, left: context, returned: context, suspended: false, source: "other" })
  // "b" > "a": the Mesh of "b" is the answerer and creates no offer of its own
  const mesh = new Mesh("b", { getVideoTracks: () => [], getTracks: () => [] } as unknown as MediaStream, {}, () => {}, () => {}, () => {}, () => {}, {})
  mesh.addPeer("a", false)
  return { reload, mesh, pc: FakePC.last[0], record: vi.mocked(metrics.recordDistribution) }
}

describe("the long-return candidate probe in Mesh", () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(1_000_000)
    vi.stubGlobal("sessionStorage", (() => {
      const values = new Map<string, string>()
      return {
        getItem: (key: string) => values.get(key) ?? null,
        setItem: (key: string, value: string) => values.set(key, value),
        removeItem: (key: string) => values.delete(key),
      }
    })())
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it("opens an answerer's window at its answer, and counts from there", async () => {
    const { reload, mesh, pc, record } = await arm()
    pc.emitCandidate({ type: "host", candidate: "x", toJSON: () => ({}) }) // before any description: not counted
    vi.advanceTimersByTime(reload.RETURN_CANDIDATE_WINDOW_MS * 2) // waiting for an offer reads nothing
    expect(record).not.toHaveBeenCalledWith(NAME, expect.anything(), expect.anything(), expect.anything())

    pc.remoteDescription = { type: "offer", sdp: sdp("1") }
    pc.signalingState = "have-remote-offer"
    pc.localDescription = { type: "answer", sdp: sdp("2") }
    pc.signalingState = "stable"
    pc.onsignalingstatechange!() // the answer is set
    pc.emitCandidate({ type: "host", candidate: "y", toJSON: () => ({}) })
    vi.advanceTimersByTime(reload.RETURN_CANDIDATE_WINDOW_MS)
    expect(record).toHaveBeenCalledWith(NAME, 1, "none", expect.anything())
    mesh.close()
  })

  it("does not open the window while there is no local description or the connection is closed", async () => {
    const { reload, mesh, pc, record } = await arm()
    pc.localDescription = null
    pc.signalingState = "have-remote-offer"
    pc.onsignalingstatechange!()
    pc.localDescription = { type: "answer", sdp: sdp("2") }
    pc.signalingState = "closed"
    pc.onsignalingstatechange!()
    vi.advanceTimersByTime(reload.RETURN_CANDIDATE_WINDOW_MS * 3)
    expect(record).not.toHaveBeenCalledWith(NAME, expect.anything(), expect.anything(), expect.anything())
    mesh.close()
  })

  it("drops the sample of a connection closed inside its window", async () => {
    const { reload, mesh, pc, record } = await arm()
    pc.localDescription = { type: "answer", sdp: sdp("2") }
    pc.signalingState = "stable"
    pc.onsignalingstatechange!()
    vi.advanceTimersByTime(1000)
    pc.signalingState = "closed" // rebuildPeer closed it
    vi.advanceTimersByTime(reload.RETURN_CANDIDATE_WINDOW_MS)
    expect(record).not.toHaveBeenCalledWith(NAME, expect.anything(), expect.anything(), expect.anything())
    mesh.close()
  })
})
