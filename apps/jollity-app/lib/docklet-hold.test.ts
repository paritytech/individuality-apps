// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { NO_CLICK_MS, watchDockletHold } from "./docklet-hold"

const root = document.documentElement
const hostInset = document.head.appendChild(document.createElement("style"))
const setHostInset = (px: number) => {
  hostInset.textContent = `:root { --docklet-inset: ${px}px; }`
}
const inset = () => getComputedStyle(root).getPropertyValue("--docklet-inset").trim()
const fire = (type: string, on = "span") => document.querySelector(on)!.dispatchEvent(new Event(type, { bubbles: true }))

let stop: () => void
beforeEach(() => {
  vi.useFakeTimers()
  document.body.innerHTML = "<main></main><button><span></span></button>"
  setHostInset(89)
  stop = watchDockletHold()
})
afterEach(() => {
  stop()
  vi.useRealTimers()
})

describe("the docklet hold", () => {
  it("keeps the inset of the press when the docklet tucks, until the click", () => {
    fire("pointerdown")
    setHostInset(34)
    expect(inset()).toBe("89px")
    fire("pointerup")
    vi.advanceTimersByTime(NO_CLICK_MS - 1)
    expect(inset()).toBe("89px")
    fire("click")
    expect(inset()).toBe("34px")
  })

  it("lets go after a press that ends with no click", () => {
    fire("pointerdown")
    setHostInset(34)
    fire("pointerup")
    vi.advanceTimersByTime(NO_CLICK_MS)
    expect(inset()).toBe("34px")
  })

  it("lets go when the press is cancelled", () => {
    fire("pointerdown")
    setHostInset(34)
    fire("pointercancel")
    expect(inset()).toBe("34px")
  })

  it("keeps the first inset through a second press, past the end of the first", () => {
    fire("pointerdown")
    setHostInset(34)
    fire("pointerup")
    vi.advanceTimersByTime(NO_CLICK_MS - 1)
    fire("pointerdown")
    vi.advanceTimersByTime(NO_CLICK_MS)
    expect(inset()).toBe("89px")
  })

  it("keeps the inset of a third press, past the end of two fingers lifted before it", () => {
    fire("pointerdown")
    fire("pointerdown")
    setHostInset(34)
    fire("pointerup")
    fire("pointerup")
    vi.advanceTimersByTime(NO_CLICK_MS - 1)
    fire("pointerdown")
    vi.advanceTimersByTime(NO_CLICK_MS)
    expect(inset()).toBe("89px")
  })

  it("lets go at the click of a button that stops it", () => {
    document.querySelector("button")!.addEventListener("click", (event) => event.stopPropagation())
    fire("pointerdown")
    setHostInset(34)
    fire("pointerup")
    fire("click")
    expect(inset()).toBe("34px")
  })

  it.each(["a", "input", "select", "textarea", "label", "[role=slider]"])("keeps the inset of a press on %s", (control) => {
    document.body.innerHTML = "<a></a><input><select></select><textarea></textarea><label></label><div role=slider></div>"
    fire("pointerdown", control)
    setHostInset(34)
    expect(inset()).toBe("89px")
  })

  it("follows the docklet when the press is not on a control", () => {
    fire("pointerdown", "main")
    setHostInset(34)
    expect(inset()).toBe("34px")
  })

  it("lets go when it stops", () => {
    fire("pointerdown")
    setHostInset(34)
    stop()
    expect(inset()).toBe("34px")
    fire("pointerdown")
    setHostInset(89)
    expect(inset()).toBe("89px")
  })
})
