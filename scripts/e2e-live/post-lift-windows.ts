// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/** The fields of the sender's per-window log (apps/jollity-app send-adaptation
 * evidence, `windows`) that the uplink-lift proof reads. */
export interface LoggedWindow {
  wallMs: number
  hidden: boolean
  baselineOnly: boolean
  rttMs?: number
  queueMsPerPacket?: number
  targetNearCapShare: number
  pressure: string
  healthyRun: number
}

const median = (values: number[]): number | undefined => {
  if (!values.length) return undefined
  const sorted = [...values].sort((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2
}

const show = (value: number | undefined, unit = ""): string => (value === undefined ? "n/a" : `${Math.round(value * 10) / 10}${unit}`)

/** One line on the windows after the lift, for the proof's reasons when no
 * upward probe came: why a window did or did not read healthy (RTT and queue
 * against their limits, near-cap targets) without opening the result. */
export function postLiftWindowSummary(windows: readonly LoggedWindow[], liftWallMs: number): string {
  const after = windows.filter((entry) => entry.wallMs >= liftWallMs && !entry.hidden && !entry.baselineOnly)
  if (!after.length) return "post-lift windows: none logged"
  const counts = new Map<string, number>()
  for (const entry of after) counts.set(entry.pressure, (counts.get(entry.pressure) ?? 0) + 1)
  const byPressure = [...counts].sort(([, a], [, b]) => b - a).map(([pressure, count]) => `${pressure} ${count}`).join(", ")
  const defined = (pick: (entry: LoggedWindow) => number | undefined) => after.map(pick).filter((value): value is number => value !== undefined)
  const longestHealthy = Math.max(0, ...after.map((entry) => entry.healthyRun))
  return `post-lift windows: ${after.length} (${byPressure}); rtt p50 ${show(median(defined((entry) => entry.rttMs)), " ms")}; queue p50 ${show(median(defined((entry) => entry.queueMsPerPacket)), " ms")}; near-cap share p50 ${show(median(after.map((entry) => entry.targetNearCapShare)))}; longest healthy run ${longestHealthy}`
}
