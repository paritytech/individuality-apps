// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import { beforeEach, describe, expect, it, vi } from "vitest"
import { SendAdaptationEvidenceRecorder } from "./send-adaptation-evidence"
import { captureMeasurementTransaction, MAX_MEASUREMENTS } from "../telemetry/measurements"
import type { SendTransition } from "./send-adaptation"
import type { SendWindowSummary } from "./send-adaptation-classifier"

vi.mock("../telemetry/measurements", () => ({ captureMeasurementTransaction: vi.fn(() => "sent"), MAX_MEASUREMENTS: 10 }))

const summary = (atMs: number, pressure: SendWindowSummary["pressure"] = "healthy"): SendWindowSummary => ({
  atMs,
  durationMs: 3_000,
  hidden: false,
  effects: { windowMs: 3_000, frameP95Ms: 18, slowFrameShare: 0.1 },
  activeSenders: 2,
  validSenders: 2,
  targetBitrateCoverage: 1,
  targetNearCapShare: 1,
  bandwidthLowTargetShare: pressure === "bandwidth" ? 1 : 0,
  actualKbps: 250,
  transportBytes: 110_000,
  transportAllowanceBytes: 12_000,
  transportCoveredPayloadBytes: 90_000,
  transportCoveredHeaderBytes: 8_000,
  transportCoveredSenderSeconds: 6,
  transportExpectedSenderSeconds: 6,
  availableKbps: 300,
  queueMsPerPacket: 12,
  rttMs: 90,
  bandwidthShare: pressure === "bandwidth" ? 1 : 0,
  cpuShare: pressure === "cpu" ? 1 : 0,
  noneShare: pressure === "healthy" ? 1 : 0,
  stalledShare: 0,
  encodeMsPerFrame: 8,
  encodeShare: 0.3,
  encoderImplementations: ["VideoToolbox"],
  powerEfficientEncoder: true,
  route: "direct",
  pressure,
  severe: false,
})

const transition = (id: string, atMs: number): SendTransition => ({
  id,
  atMs,
  direction: "down",
  cause: "bandwidth",
  from: 0,
  to: 2,
  probe: "none",
  before: summary(atMs, "bandwidth"),
})

describe("SendAdaptationEvidenceRecorder", () => {
  beforeEach(() => vi.clearAllMocks())

  it("pairs a transition with the next completed window and counts apply outcomes", () => {
    const evidence = new SendAdaptationEvidenceRecorder(0)
    evidence.startRound(0)
    evidence.transition(transition("a", 3_000))
    evidence.apply({
      requested: 2,
      uniform: false,
      senders: [
        { id: "a", status: "applied", appliedFields: ["maxBitrate"], refusedFields: [] },
        { id: "b", status: "refused", appliedFields: [], refusedFields: ["maxFramerate"] },
      ],
    })
    evidence.observe(summary(6_000))
    expect(evidence.snapshot().transitions[0]).toMatchObject({ applied: 1, refused: 1, after: { atMs: 6_000 } })
  })

  it("captures after only from the next valid window after an applied rung", () => {
    const evidence = new SendAdaptationEvidenceRecorder(0)
    evidence.startRound(0)
    evidence.transition(transition("a", 3_000))
    evidence.observe(summary(4_000))
    expect(evidence.snapshot().transitions[0].after).toBeUndefined()
    evidence.apply({
      requested: 2,
      uniform: true,
      senders: [{ id: "a", status: "applied", appliedFields: ["maxBitrate"], refusedFields: [] }],
    })
    evidence.observe({ ...summary(5_000), baselineOnly: true })
    evidence.observe({ ...summary(6_000), hidden: true })
    expect(evidence.snapshot().transitions[0].after).toBeUndefined()
    evidence.observe(summary(7_000))
    expect(evidence.snapshot().transitions[0].after?.atMs).toBe(7_000)
  })

  it("keeps only 64 transitions and accounts seconds by rung", () => {
    const evidence = new SendAdaptationEvidenceRecorder(0)
    evidence.startRound(1)
    for (let index = 0; index < 70; index++) evidence.transition(transition(String(index), index * 3_000))
    evidence.observe({ ...summary(297_000), transportBytes: undefined })
    evidence.observe(summary(300_000))
    const snapshot = evidence.snapshot()
    expect(snapshot.transitions).toHaveLength(64)
    expect(snapshot.transitions[0].id).toBe("6")
    expect(snapshot.roundSecondsByRung.low).toBe(6)
    expect(snapshot.roundTransportBytesByRung.low).toBe(110_000)
    expect(snapshot.roundTransportAllowanceBytesByRung.low).toBe(12_000)
    expect(snapshot.roundTransportSecondsByRung.low).toBe(3)
    expect(snapshot.roundTransportCoveredPayloadBytesByRung.low).toBe(90_000)
    expect(snapshot.roundTransportCoveredHeaderBytesByRung.low).toBe(8_000)
    expect(snapshot.roundTransportCoveredSenderSecondsByRung.low).toBe(6)
    expect(snapshot.roundTransportExpectedSenderSecondsByRung.low).toBe(12)
  })

  it("retains partial per-link transport coverage without counting uncovered RTP", () => {
    const evidence = new SendAdaptationEvidenceRecorder(4)
    evidence.observe({
      ...summary(3_000),
      payloadBytes: 150_000,
      headerBytes: 15_000,
      transportBytes: 100_000,
      transportAllowanceBytes: 10_000,
      transportCoveredPayloadBytes: 80_000,
      transportCoveredHeaderBytes: 8_000,
      transportCoveredSenderSeconds: 3,
      transportExpectedSenderSeconds: 6,
    })
    expect(evidence.snapshot()).toMatchObject({
      roundPayloadBytesByRung: { survival: 150_000 },
      roundTransportBytesByRung: { survival: 100_000 },
      roundTransportCoveredPayloadBytesByRung: { survival: 80_000 },
      roundTransportCoveredHeaderBytesByRung: { survival: 8_000 },
      roundTransportCoveredSenderSecondsByRung: { survival: 3 },
      roundTransportExpectedSenderSecondsByRung: { survival: 6 },
      roundTransportSecondsByRung: { survival: 0 },
    })
  })

  it("resets every game to Full without retaining a prior capacity seed", () => {
    const evidence = new SendAdaptationEvidenceRecorder(0)
    evidence.transition(transition("old", 3_000))
    evidence.reset(0)
    expect(evidence.snapshot()).toMatchObject({ currentRung: 0, transitions: [], round: null })
  })

  it("emits both exact capped round sets even without a rung transition", () => {
    const evidence = new SendAdaptationEvidenceRecorder(0)
    evidence.startRound(0)
    evidence.observe(summary(3_000, "cpu"))
    evidence.startRound(1)
    const calls = vi.mocked(captureMeasurementTransaction).mock.calls.filter(([name]) => name === "rtc.send_adaptation.round")
    expect(calls).toHaveLength(2)
    expect(Object.keys(calls[0][2])).toEqual([
      "rtc.send.rung_full_s",
      "rtc.send.rung_lean_s",
      "rtc.send.rung_low_s",
      "rtc.send.rung_minimum_s",
      "rtc.send.rung_survival_s",
      "rtc.send.bandwidth_limited_s",
      "rtc.send.healthy_s",
      "rtc.send.step_up_count",
      "rtc.send.failed_probe_count",
      "rtc.send.dropped_change_transitions",
    ])
    expect(Object.keys(calls[1][2])).toEqual([
      "rtc.send.cpu_limited_s",
      "rtc.send.encode_share_p50",
      "rtc.send.encode_share_p95",
      "rtc.send.encode_ms_p95",
      "rtc.send.effects_frame_p95_ms",
      "rtc.send.effects_slow_share",
      "rtc.send.effects_loaf_p95_ms",
      "rtc.send.effects_loaf_max_ms",
    ])
    expect(calls[1][1]).toMatchObject({ opening_rung: "0", closing_rung: "0", encoder: "VideoToolbox", encoder_kind: "hardware" })
  })

  it("keeps the last 64 windows with the pressure fields and no ids", () => {
    const evidence = new SendAdaptationEvidenceRecorder(0)
    evidence.startRound(0)
    for (let index = 0; index < 70; index++) evidence.observe({ ...summary(3_000 * (index + 1)), baselineRttMs: 100, route: "relay" })
    const windows = evidence.snapshot().windows
    expect(windows).toHaveLength(64)
    expect(windows[0].atMs).toBe(3_000 * 7)
    expect(Object.keys(windows[0]).sort()).toEqual(
      [
        "activeSenders", "atMs", "baselineOnly", "baselineRttMs", "bandwidthShare", "healthyRun", "hidden", "noneShare", "pressure", "queueMsPerPacket",
        "relativeRttCeilingMs", "route", "rttMs", "rttWaived", "rung", "targetBitrateCoverage", "targetNearCapShare", "validSenders", "wallMs",
      ].sort(),
    )
    expect(windows[0]).toMatchObject({ rung: 0, route: "relay", rttMs: 90, baselineRttMs: 100, relativeRttCeilingMs: 200, queueMsPerPacket: 12, pressure: "healthy" })
  })

  it("records the controller's healthy run on the window just observed and clears the log per game", () => {
    const evidence = new SendAdaptationEvidenceRecorder(0)
    evidence.observe(summary(3_000))
    evidence.noteHealthyWindows(3)
    evidence.observe(summary(6_000, "bandwidth"))
    evidence.noteHealthyWindows(0)
    expect(evidence.snapshot().windows.map((window) => window.healthyRun)).toEqual([3, 0])
    evidence.reset(0)
    expect(evidence.snapshot().windows).toEqual([])
  })

  it("logs hidden and baseline-only windows too, flagged", () => {
    const evidence = new SendAdaptationEvidenceRecorder(0)
    evidence.observe({ ...summary(3_000), hidden: true })
    evidence.observe({ ...summary(6_000), baselineOnly: true })
    expect(evidence.snapshot().windows.map((window) => [window.hidden, window.baselineOnly])).toEqual([[true, false], [false, true]])
  })

  it("tags both round sets with the dominant route", () => {
    const evidence = new SendAdaptationEvidenceRecorder(0)
    evidence.startRound(0)
    evidence.observe({ ...summary(3_000), route: "relay" })
    evidence.observe({ ...summary(6_000), route: "relay" })
    evidence.observe({ ...summary(9_000), route: "direct" })
    evidence.startRound(1)
    const calls = vi.mocked(captureMeasurementTransaction).mock.calls.filter(([name]) => name === "rtc.send_adaptation.round")
    expect(calls).toHaveLength(2)
    expect(calls[0][1]).toMatchObject({ route: "relay" })
    expect(calls[1][1]).toMatchObject({ route: "relay" })
  })

  // The real transport refuses a transaction with more than MAX_MEASUREMENTS
  // defined values and the mock above never says so. Every transaction this
  // recorder can send must fit with every optional field defined, or its
  // evidence silently never reaches Sentry.
  it("keeps every transaction within the measurement cap with every field defined", () => {
    const evidence = new SendAdaptationEvidenceRecorder(0)
    evidence.startRound(0)
    evidence.transition(transition("a", 3_000))
    evidence.apply({ requested: 2, uniform: true, senders: [{ id: "a", status: "applied", appliedFields: ["maxBitrate"], refusedFields: [] }] })
    evidence.observe({ ...summary(6_000), effects: { windowMs: 3_000, frameP95Ms: 18, slowFrameShare: 0.1, loafP95Ms: 40, loafMaxMs: 90 } })
    evidence.startRound(1)
    const calls = vi.mocked(captureMeasurementTransaction).mock.calls
    expect(calls.map(([name, tags]) => `${name}:${tags.measurement_set}`).sort()).toEqual([
      "rtc.send_adaptation.change:cpu-effects",
      "rtc.send_adaptation.change:cpu-effects",
      "rtc.send_adaptation.change:network",
      "rtc.send_adaptation.change:network",
      "rtc.send_adaptation.round:cpu-effects",
      "rtc.send_adaptation.round:rungs-network",
    ])
    for (const [name, tags, measurements] of calls) {
      const defined = Object.values(measurements).filter((value) => value !== undefined).length
      expect(defined, `${name} ${tags.measurement_set}`).toBeLessThanOrEqual(MAX_MEASUREMENTS)
    }
  })

  it("carries the apply outcome of a change as tags so the network set stays whole", () => {
    const evidence = new SendAdaptationEvidenceRecorder(0)
    evidence.startRound(0)
    evidence.transition(transition("a", 3_000))
    evidence.apply({
      requested: 2,
      uniform: false,
      senders: [
        { id: "a", status: "applied", appliedFields: ["maxBitrate"], refusedFields: [] },
        { id: "b", status: "refused", appliedFields: [], refusedFields: ["maxFramerate"] },
      ],
    })
    evidence.observe(summary(6_000))
    const network = vi.mocked(captureMeasurementTransaction).mock.calls.filter(([, tags]) => tags.measurement_set === "network")
    expect(network).toHaveLength(2)
    for (const [, tags, measurements] of network) {
      expect(tags).toMatchObject({ applied_senders: "1", refused_senders: "1" })
      expect(Object.keys(measurements).some((key) => key.endsWith("applied_senders") || key.endsWith("refused_senders"))).toBe(false)
      expect(Object.keys(measurements).filter((key) => key.endsWith("rtt_ms") || key.endsWith("queue_ms") || key.endsWith("available_kbps") || key.endsWith("actual_kbps"))).toHaveLength(4)
    }
  })
})
