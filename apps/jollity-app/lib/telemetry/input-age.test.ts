// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { inputAgeMs, inputSeen, noteInput, resetInputAgeForTests, watchInput } from "./input-age"

let mono = 1_000

beforeEach(() => {
  mono = 1_000
  vi.stubGlobal("performance", { now: () => mono })
  resetInputAgeForTests()
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe("the last-input age", () => {
  it("counts from the page start until the first input and says no input was seen", () => {
    mono = 8_000
    expect(inputSeen()).toBe(false)
    expect(inputAgeMs()).toBe(8_000)
  })

  it("counts from the last input, never from an earlier one", () => {
    mono = 2_000
    noteInput()
    mono = 4_000
    noteInput()
    mono = 9_500
    expect(inputSeen()).toBe(true)
    expect(inputAgeMs()).toBe(5_500)
  })

  it("watches pointerdown and keydown on the document and keeps no target or position", () => {
    const handlers = new Map<string, EventListener>()
    const target = {
      addEventListener: (name: string, fn: EventListener) => handlers.set(name, fn),
      removeEventListener: (name: string) => handlers.delete(name),
    }
    const stop = watchInput(target as unknown as Document)
    expect([...handlers.keys()].sort()).toEqual(["keydown", "pointerdown"])
    mono = 3_000
    handlers.get("pointerdown")?.(Object.assign(new Event("pointerdown"), { clientX: 10, clientY: 20 }))
    mono = 3_400
    expect(inputAgeMs()).toBe(400)
    stop()
    expect(handlers.size).toBe(0)
  })
})
