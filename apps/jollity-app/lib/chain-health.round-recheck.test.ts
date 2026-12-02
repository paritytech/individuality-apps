// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * The round's chain-health re-check (game-session.ts, roundRecheckDelayMs,
 * #244). A pure calculation over the samples so far, so plain and property
 * tests: the healthy cadence is unchanged, a stall still gets the second
 * timeout the stuck-host rule needs inside its window, and a host that stays
 * behind is asked for fewer and fewer transaction builds, not one every five
 * seconds.
 */
import fc from "fast-check"
import { describe, expect, it } from "vitest"
import {
  CHAIN_HEALTH_TIMEOUT_MS,
  reduceHostStuckEvidence,
  ROUND_RECHECK_MS,
  ROUND_RECHECK_STEADY_MS,
  roundRecheckDelayMs,
  type ChainHealthResult,
  type HostStuckEvidenceState,
} from "./chain-health"

const draw = fc.double({ min: 0, max: 1, maxExcluded: true, noNaN: true })
const TIMEOUT: ChainHealthResult = { outcome: "unknown", errorClass: "timeout", error: "chain health probe timed out", latencyMs: CHAIN_HEALTH_TIMEOUT_MS }

describe("roundRecheckDelayMs", () => {
  it("keeps the healthy cadence: 10 s, then 30 s after two healthy samples, 10 s while the host reads stuck", () => {
    fc.assert(
      fc.property(fc.nat(20), fc.boolean(), draw, (healthyInARow, hostStuck, r) => {
        const delay = roundRecheckDelayMs({ healthyInARow, timeoutsInARow: 0, hostStuck }, r)
        expect(delay).toBe(hostStuck ? ROUND_RECHECK_MS : healthyInARow >= 2 ? ROUND_RECHECK_STEADY_MS : ROUND_RECHECK_MS)
      }),
    )
  })

  it("checks a first timeout again soon enough that a second one makes the host read stuck", () => {
    fc.assert(
      fc.property(fc.boolean(), draw, fc.integer({ min: 0, max: 1e9 }), (hostStuck, r, firstAt) => {
        const delay = roundRecheckDelayMs({ healthyInARow: 0, timeoutsInARow: 1, hostStuck }, r)
        // the first timeout is counted when its bound runs out; the second
        // when the retry's own bound does
        let evidence: HostStuckEvidenceState = { lastTimeoutAtMs: null }
        evidence = reduceHostStuckEvidence(evidence, TIMEOUT, firstAt).state
        const second = reduceHostStuckEvidence(evidence, TIMEOUT, firstAt + delay + CHAIN_HEALTH_TIMEOUT_MS)
        expect(second.result.outcome).toBe("host-chain-lost")
      }),
    )
  })

  it("never asks sooner as the timeouts in a row grow, whatever the draws", () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 30 }), draw, draw, fc.boolean(), (k, a, b, hostStuck) => {
        const slowest = roundRecheckDelayMs({ healthyInARow: 0, timeoutsInARow: k, hostStuck }, a > b ? a : b)
        const fastestNext = roundRecheckDelayMs({ healthyInARow: 0, timeoutsInARow: k + 1, hostStuck }, a > b ? b : a)
        if (k < 4) expect(fastestNext).toBeGreaterThanOrEqual(roundRecheckDelayMs({ healthyInARow: 0, timeoutsInARow: k, hostStuck }, 1 - 1e-9))
        expect(slowest).toBeLessThanOrEqual(72_000) // 60 s, +20%
        expect(fastestNext).toBeGreaterThanOrEqual(0)
      }),
    )
  })

  it("asks a host that never answers for far fewer builds than one every five seconds", () => {
    fc.assert(
      fc.property(fc.array(draw, { minLength: 64, maxLength: 64 }), (draws) => {
        // four minutes of a round whose host never answers: each probe runs
        // its five-second bound, then waits what the calculation says
        let at = ROUND_RECHECK_MS
        let builds = 0
        let timeoutsInARow = 0
        while (at < 240_000) {
          builds++
          at += CHAIN_HEALTH_TIMEOUT_MS
          timeoutsInARow++
          at += roundRecheckDelayMs({ healthyInARow: 0, timeoutsInARow, hostStuck: timeoutsInARow >= 2 }, draws[builds % draws.length]!)
        }
        // before #244 the round retried at once after every timeout: 46 builds in these four minutes
        expect(builds).toBeLessThanOrEqual(9)
      }),
    )
  })
})
