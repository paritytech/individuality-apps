// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import { afterEach, describe, expect, it, vi } from "vitest"
import { hostPortParked, inPolkadotApp } from "./container"

afterEach(() => {
  vi.unstubAllGlobals()
})

describe("the synchronous container guess", () => {
  it("is true when the host's bridge has parked its port on the window", () => {
    vi.stubGlobal("window", { __HOST_API_PORT__: {} })
    expect(hostPortParked()).toBe(true)
  })

  it("is false on a plain page", () => {
    vi.stubGlobal("window", {})
    expect(hostPortParked()).toBe(false)
  })

  it("is false with no window at all", () => {
    vi.stubGlobal("window", undefined)
    expect(hostPortParked()).toBe(false)
  })
})

describe("whether the page runs in the Polkadot app itself", () => {
  it("is true when the bridge has parked its port (a native webview)", () => {
    vi.stubGlobal("window", { __HOST_API_PORT__: {} })
    expect(inPolkadotApp()).toBe(true)
  })

  it("is true when the webview is marked", () => {
    vi.stubGlobal("window", { __HOST_WEBVIEW_MARK__: true })
    expect(inPolkadotApp()).toBe(true)
  })

  it("is false in an iframe host such as dot.li, which parks no port and carries no webview mark", () => {
    vi.stubGlobal("window", {})
    expect(inPolkadotApp()).toBe(false)
  })

  it("is false with no window at all", () => {
    vi.stubGlobal("window", undefined)
    expect(inPolkadotApp()).toBe(false)
  })
})
