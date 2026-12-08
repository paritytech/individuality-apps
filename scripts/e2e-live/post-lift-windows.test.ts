// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import { describe, expect, it } from "vitest"
import { postLiftWindowSummary, type LoggedWindow } from "./post-lift-windows"

// Synthetic windows only: never copied from a run.
const window = (wallMs: number, over: Partial<LoggedWindow> = {}): LoggedWindow => ({
  wallMs,
  hidden: false,
  baselineOnly: false,
  rttMs: 280,
  queueMsPerPacket: 1,
  targetNearCapShare: 1,
  pressure: "unknown",
  healthyRun: 0,
  ...over,
})

describe("postLiftWindowSummary", () => {
  it("counts the windows after the lift by pressure, with medians and the longest healthy run", () => {
    const windows = [
      window(1_000, { pressure: "bandwidth", rttMs: 4_000 }),
      window(10_000, { pressure: "unknown", rttMs: 260, queueMsPerPacket: 2 }),
      window(13_000, { pressure: "unknown", rttMs: 280, queueMsPerPacket: 0 }),
      window(16_000, { pressure: "healthy", rttMs: 240, healthyRun: 1 }),
      window(19_000, { pressure: "healthy", rttMs: 240, healthyRun: 2 }),
      window(22_000, { pressure: "unknown", rttMs: 300, targetNearCapShare: 0.75 }),
    ]
    expect(postLiftWindowSummary(windows, 5_000)).toBe(
      "post-lift windows: 5 (unknown 3, healthy 2); rtt p50 260 ms; queue p50 1 ms; near-cap share p50 1; longest healthy run 2",
    )
  })

  it("leaves out hidden and baseline-only windows and says so when none remain", () => {
    const windows = [window(10_000, { hidden: true }), window(13_000, { baselineOnly: true })]
    expect(postLiftWindowSummary(windows, 5_000)).toBe("post-lift windows: none logged")
    expect(postLiftWindowSummary([], 5_000)).toBe("post-lift windows: none logged")
  })

  it("reads a missing RTT or queue as n/a", () => {
    expect(postLiftWindowSummary([window(10_000, { rttMs: undefined, queueMsPerPacket: undefined })], 5_000)).toBe(
      "post-lift windows: 1 (unknown 1); rtt p50 n/a; queue p50 n/a; near-cap share p50 1; longest healthy run 0",
    )
  })
})
