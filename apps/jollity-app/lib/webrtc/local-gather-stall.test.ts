// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import { describe, expect, it } from "vitest"
import { LOCAL_GATHER_STALL_MS, LocalGatherStall } from "./local-gather-stall"

const input = { peers: 3, gatheringSince: 1_000, relayOnly: false, iceServers: 9, turnServers: 8 }

describe("the zero-candidate stall (#1029)", () => {
  it("raises once a link has gathered for the window with no sign of life", () => {
    const stall = new LocalGatherStall(0)
    expect(stall.check(input, 1_000 + LOCAL_GATHER_STALL_MS - 1)).toBeNull()
    expect(stall.stalled).toBe(false)
    expect(stall.check(input, 1_000 + LOCAL_GATHER_STALL_MS + 2_400)).toEqual({ peers: 3, gatheringS: 17, iceServers: 9, turnServers: 8 })
    expect(stall.stalled).toBe(true)
    // raised once: the next tick reports nothing new
    expect(stall.check(input, 60_000)).toBeNull()
    expect(stall.stalled).toBe(true)
  })

  it("never raises after a sign of life while the page stays in front", () => {
    const stall = new LocalGatherStall(0)
    stall.alive()
    expect(stall.check(input, 60_000)).toBeNull()
    expect(stall.stalled).toBe(false)
  })

  it("clears a raised flag on the first sign of life", () => {
    const stall = new LocalGatherStall(0)
    stall.check(input, 60_000)
    expect(stall.alive()).toBe(true)
    expect(stall.stalled).toBe(false)
    expect(stall.check(input, 120_000)).toBeNull()
    expect(stall.alive()).toBe(false)
  })

  it("forgets the life it saw once the page comes back from the background (the #1029 case)", () => {
    const stall = new LocalGatherStall(0)
    stall.alive() // candidates before the long background
    stall.hidden()
    stall.visible(100_000)
    const rebuilt = { ...input, gatheringSince: 100_500 }
    expect(stall.check(rebuilt, 100_500 + LOCAL_GATHER_STALL_MS - 1)).toBeNull()
    expect(stall.check(rebuilt, 100_500 + LOCAL_GATHER_STALL_MS)).not.toBeNull()
  })

  it("never counts time hidden: an app switch is not a stall", () => {
    const stall = new LocalGatherStall(0)
    stall.hidden()
    expect(stall.check(input, 31_000)).toBeNull() // hidden: nothing is judged
    stall.visible(31_000)
    // gathering since 1 000, but in front only since 31 000
    expect(stall.check(input, 31_000)).toBeNull()
    expect(stall.check(input, 31_000 + LOCAL_GATHER_STALL_MS - 1)).toBeNull()
    expect(stall.stalled).toBe(false)
  })

  it("skips relay-only links: no candidate there is a TURN problem", () => {
    const stall = new LocalGatherStall(0)
    expect(stall.check({ ...input, relayOnly: true }, 60_000)).toBeNull()
    expect(stall.stalled).toBe(false)
  })

  it("needs peers and a link in gathering, but no ICE server", () => {
    const stall = new LocalGatherStall(0)
    expect(stall.check({ ...input, peers: 0 }, 60_000)).toBeNull()
    expect(stall.check({ ...input, gatheringSince: null }, 60_000)).toBeNull()
    expect(stall.stalled).toBe(false)
    expect(stall.check({ ...input, iceServers: 0, turnServers: 0 }, 60_000)).toMatchObject({ iceServers: 0, turnServers: 0 })
  })
})
