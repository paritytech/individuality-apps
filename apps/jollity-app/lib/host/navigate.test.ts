// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import { afterEach, describe, expect, it, vi } from "vitest"

const host = vi.hoisted(() => ({ inside: true, error: null as Error | null, refusal: null as Error | null, opened: [] as string[] }))

vi.mock("@parity/product-sdk-host", () => ({
  isInsideContainerSync: () => host.inside,
  navigateTo: async (url: string) => {
    host.opened.push(url)
    if (host.error) throw host.error
    return host.refusal ? { ok: false, error: host.refusal } : { ok: true, value: undefined }
  },
}))
vi.mock("../debug/log-store", () => ({ devLog: vi.fn() }))
vi.mock("../telemetry", () => ({ reportNavigateFallback: vi.fn() }))

import { openLink, openNotificationSettings } from "./navigate"
import { reportNavigateFallback } from "../telemetry"

afterEach(() => {
  vi.mocked(reportNavigateFallback).mockClear()
  host.inside = true
  host.error = null
  host.refusal = null
  host.opened = []
  vi.unstubAllGlobals()
})

describe("openLink", () => {
  it("uses the host without a browser fallback when navigation resolves", async () => {
    const location = { href: "" }
    vi.stubGlobal("window", { location })
    await openLink("polkadotapp://pocket/open?product=peopl.paseo&card=humanity")
    expect(host.opened).toEqual(["polkadotapp://pocket/open?product=peopl.paseo&card=humanity"])
    expect(location.href).toBe("")
    expect(reportNavigateFallback).not.toHaveBeenCalled()
  })

  it("swallows a host refusal and falls back to the browser location", async () => {
    const location = { href: "" }
    vi.stubGlobal("window", { location })
    host.error = new Error("navigateTo refused")
    await expect(openLink("https://peopl.paseo")).resolves.toBeUndefined()
    expect(host.opened).toEqual(["https://peopl.paseo"])
    expect(location.href).toBe("https://peopl.paseo")
    expect(reportNavigateFallback).toHaveBeenCalledWith("https://peopl.paseo", host.error)
  })
})

describe("openNotificationSettings", () => {
  it("asks the host for the notification settings of the Polkadot app", async () => {
    // When
    const opened = await openNotificationSettings()

    // Then
    expect(opened).toBe(true)
    expect(host.opened).toEqual(["polkadotapp://settings/notifications"])
  })

  it("answers false and leaves the page where it is when the host does not open the link", async () => {
    // Given
    const location = { href: "" }
    vi.stubGlobal("window", { location })
    host.refusal = new Error("notification settings did not open")

    // When
    const opened = await openNotificationSettings()

    // Then
    expect(opened).toBe(false)
    expect(location.href).toBe("")
  })

  it("answers false when the host call throws", async () => {
    // Given
    host.error = new Error("gone")

    // When
    const opened = await openNotificationSettings()

    // Then
    expect(opened).toBe(false)
  })
})
