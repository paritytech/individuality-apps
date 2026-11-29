// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { GameHints } from "@/components/game/hints"

beforeEach(() => {
  // jsdom has no matchMedia; the hint layer reads prefers-reduced-motion
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {} }))
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe("the no-host pill", () => {
  it("tells the player to tap the humans, not to copy the others", () => {
    // Given a turn whose host's feed is missing
    // When the hint layer draws its cue
    render(<GameHints cue="no-host" gestureLabel="Copy gesture" shadow={false} onDismiss={() => {}} />)

    // Then the pill names the task the seal enforces: an untapped co-player is rejected
    const pill = screen.getByText("No host – tap who's human")
    expect(pill.closest("[aria-hidden]")?.getAttribute("aria-hidden")).toBe("false")
    expect(screen.queryByText(/copy other players/i)).toBeNull()
  })

  it("does not show the pill on any other cue", () => {
    for (const cue of [null, "show-gesture", "tap-to-identify", "no-tap-bot"] as const) {
      render(<GameHints cue={cue} gestureLabel="Copy gesture" shadow={false} onDismiss={() => {}} />)
      const pill = screen.getByText("No host – tap who's human")
      expect(pill.closest("[aria-hidden]")?.getAttribute("aria-hidden")).toBe("true")
      cleanup()
    }
  })
})
