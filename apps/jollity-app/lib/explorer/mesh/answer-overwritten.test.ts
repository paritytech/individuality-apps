// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

// quiescence first: it traps the real timers before anything else loads
import "./quiescence"
import { describe, expect, it } from "vitest"
import { readMeshAnchor } from "./anchors"
import { exploreRoom } from "./room"

/**
 * An answer replaced by the answerer's own offer (archive#1798's class,
 * member 2: offers cross after an ICE failure), on real Mesh.
 *
 * From the ice-failed anchor, b's ICE fails too. a rebuilds and offers (a/2).
 * b rebuilds with the right to offer (b/2), applies a's offer and answers it,
 * then its own negotiationneeded makes an offer on the SAME connection b/2.
 * The offer replaces the answer in b's one description slot for a before a
 * reads it (the transport model's single d slot, as statementTransport.ts's
 * bundle has). a still holds its offer, takes b's offer for glare and, as the
 * impolite side, ignores it. Nothing heals until a's own rebuild.
 *
 * This decides the design's H3: the answer and the offer are on one
 * connection, so the guard of row 2 (the polite side holds its statement
 * offer while its answer is unconfirmed) is the fix, not a rebuild rule.
 * Found by a random search from the anchor (37 of 300 fault-free schedules
 * from this prefix ended slow); this is one of them, with b's offer delivered at once.
 */
const PREFIX = [
  // b's ICE fails too; a rebuilds and offers
  "clock:next", "clock:next", "clock:next", "env:ice:b:failed", "clock:next", "clock:next",
  "pc:a/2:negotiationneeded", "clock:next", "clock:next", "clock:next", "clock:next",
  "pc:a/2:sld:resolve", "clock:next", "pc:a/2:gather", "wire:a>b:wire-5:deliver",
]
const OVERWRITE = [
  // b applies a's offer on b/2 and answers; then b's own offer on b/2
  "pc:b/2:srd:resolve", "pc:b/2:sld:resolve", "pc:b/2:negotiationneeded", "pc:b/2:gather",
  "pc:b/2:sld:resolve", "pc:b/2:gather", "wire:b>a:wire-7:deliver",
]

describe("archive#1798 class, member 2: an answer replaced by the answerer's own offer", () => {
  it("the schedule: b answers and then offers on one connection, and a never reads the answer", async () => {
    const anchor = readMeshAnchor("ice-failed")
    const room = await exploreRoom({ scenario: anchor.scenario, phaseOffsetMs: 1000, faults: 2, horizonMs: 10_000_000 })
    try {
      await room.replay([...anchor.warmup, ...PREFIX, ...OVERWRITE])
      const fromB = room.logs().wire.filter((e) => e.channel === "statement" && e.from === "b" && (e.kind === "answer" || e.kind === "offer"))
      const answer = fromB.find((e) => e.kind === "answer" && (e as { xPc?: string }).xPc === "b/2")
      const offer = fromB.find((e) => e.kind === "offer" && (e as { xPc?: string }).xPc === "b/2")
      expect(answer?.fate).toBe("published")
      expect(offer?.fate).toBe("published")
      expect(offer!.step).toBeGreaterThan(answer!.step)
      // the answer was never delivered: its slot holds the offer now
      expect(room.enabled()).not.toContain(`wire:b>a:${answer!.id}:deliver`)
      expect(room.logs().commands.some((c) => c.side === "a" && c.kind === "ignore-offer")).toBe(true)
    } finally {
      room.close()
    }
  })

  // KNOWN SLOW, PARKED (the parked-class issue, archive#1798's class: the
  // answerer's own offer replaces its unread answer). It takes 32.25 s on
  // main (the impolite side's own rebuild ends it) and no real game in the
  // offline store shows this same-connection shape, so no fix is made. This is
  // an it.fails pin: the day a fix turns it green, vitest fails it, and the
  // pin is flipped to a plain `it`. Reopen rule: see the issue.
  it.fails("recovers to a steady link within 5 s of b's offer", async () => {
    const anchor = readMeshAnchor("ice-failed")
    const room = await exploreRoom({ scenario: anchor.scenario, phaseOffsetMs: 1000, faults: 2, horizonMs: 10_000_000 })
    try {
      await room.replay([...anchor.warmup, ...PREFIX, ...OVERWRITE])
      const live = await room.checkLiveness(120_000)
      expect(live.steady).toBe(true)
      expect(live.ms).toBeLessThanOrEqual(5_000)
    } finally {
      room.close()
    }
  })
})
