// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import { describe, expect, it } from "vitest"
import { GlareTracker, glareExitOfRebuild, type GlareExit, type GlareIgnoredEvent } from "./glare-ignored"

function tracker() {
  const events: Array<[string, GlareIgnoredEvent]> = []
  return { events, glare: new GlareTracker((peerId, event) => events.push([peerId, event])) }
}

describe("GlareTracker: one record per ignored statement glare, by how the wait ended", () => {
  const EXITS: GlareExit[] = ["answer_received", "connect_by", "answer_timeout", "rebuild", "peer_left"]
  for (const exit of EXITS) {
    it(`${exit}: one event with the time from the ignore`, () => {
      const { events, glare } = tracker()
      glare.ignored("p", 1000)
      glare.ended("p", exit, 3500)
      expect(events).toEqual([["p", { exit, ms: 2500 }]])
    })
  }

  it("mesh_closed: closeAll ends every open episode, once each", () => {
    const { events, glare } = tracker()
    glare.ignored("p", 0)
    glare.ignored("q", 4000)
    glare.closeAll(10_000)
    glare.closeAll(11_000)
    expect(events).toEqual([
      ["p", { exit: "mesh_closed", ms: 10_000 }],
      ["q", { exit: "mesh_closed", ms: 6000 }],
    ])
  })

  it("a second ignore in an open episode counts once, from the first (the shape of a link ignored twice before it healed)", () => {
    const { events, glare } = tracker()
    glare.ignored("p", 0)
    glare.ignored("p", 19_000)
    glare.ended("p", "connect_by", 30_500)
    expect(events).toEqual([["p", { exit: "connect_by", ms: 30_500 }]])
  })

  it("an end with no episode open is nothing, and a second end after the first is nothing", () => {
    const { events, glare } = tracker()
    glare.ended("p", "rebuild", 100)
    glare.ignored("p", 200)
    glare.ended("p", "answer_received", 300)
    glare.ended("p", "connect_by", 400)
    expect(events).toEqual([["p", { exit: "answer_received", ms: 100 }]])
  })

  it("episodes are per peer", () => {
    const { events, glare } = tracker()
    glare.ignored("p", 0)
    glare.ignored("q", 0)
    glare.ended("q", "answer_received", 1500)
    glare.ended("p", "connect_by", 29_000)
    expect(events).toEqual([
      ["q", { exit: "answer_received", ms: 1500 }],
      ["p", { exit: "connect_by", ms: 29_000 }],
    ])
  })

  it("the slow shapes the offline store shows: a slow answer, a connect-by and another rebuild each count under their own exit", () => {
    const { events, glare } = tracker()
    for (const [peer, exit, at] of [["a", "answer_received", 12_000], ["b", "connect_by", 25_000], ["c", "rebuild", 33_000]] as const) {
      glare.ignored(peer, 0)
      glare.ended(peer, exit, at)
    }
    expect(events.map(([, e]) => [e.exit, e.ms])).toEqual([["answer_received", 12_000], ["connect_by", 25_000], ["rebuild", 33_000]])
  })

  it("a time that runs backwards reads 0, never negative", () => {
    const { events, glare } = tracker()
    glare.ignored("p", 500)
    glare.ended("p", "rebuild", 400)
    expect(events[0]?.[1].ms).toBe(0)
  })

  it("a rebuild's cause picks the exit: connect-by, the answer-wait yield, and every other cause", () => {
    expect(glareExitOfRebuild("connect-by-deadline")).toBe("connect_by")
    expect(glareExitOfRebuild("answer-timeout-yield")).toBe("answer_timeout")
    for (const cause of ["failed", "soft-disconnect", "offer-refused-rejoin", "network-change", "stranded-yield-unanswered", "media-stall"]) {
      expect(glareExitOfRebuild(cause)).toBe("rebuild")
    }
  })
})
