// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import { describe, expect, it } from "vitest"
import type { DenialReason, PermissionId, PermissionRowState } from "./permissions"
import {
  BROWSER_FAILED_LINE,
  CAMERA_BUSY_LINE,
  CAMERA_OFF_LINE,
  HOST_FAILED_LINE,
  NO_CAMERA_LINE,
  REFUSED_LINE,
  canRetry,
  guidanceFor,
} from "./permission-copy"

const granted: PermissionRowState = { kind: "granted" }

function rows(failed: Partial<Record<PermissionId, DenialReason>>): Record<PermissionId, PermissionRowState> {
  const all: Record<PermissionId, PermissionRowState> = { camera: granted, network: granted, webrtc: granted, statements: granted }
  for (const [id, reason] of Object.entries(failed)) all[id as PermissionId] = { kind: "denied", reason: reason! }
  return all
}

describe("the line under a failed permission pass", () => {
  it.each([
    ["denied", CAMERA_OFF_LINE],
    ["blocked", CAMERA_OFF_LINE],
    ["busy", CAMERA_BUSY_LINE],
    ["no-camera", NO_CAMERA_LINE],
    ["host-error", HOST_FAILED_LINE],
    ["timeout", HOST_FAILED_LINE],
  ] as const)("a camera %s reads its own line inside the app", (reason, line) => {
    expect(guidanceFor(rows({ camera: reason }), true)).toBe(line)
  })

  it.each(["host-error", "timeout"] as const)("a camera %s in a plain browser gets the browser line", (reason) => {
    expect(guidanceFor(rows({ camera: reason }), false)).toBe(BROWSER_FAILED_LINE)
  })

  it("puts the camera first when another row failed too", () => {
    expect(guidanceFor(rows({ camera: "denied", statements: "host-error" }), true)).toBe(CAMERA_OFF_LINE)
  })

  it.each(["host-error", "timeout"] as const)("asks for an update when a host call gave %s inside the app", (reason) => {
    expect(guidanceFor(rows({ statements: reason }), true)).toBe(HOST_FAILED_LINE)
  })

  it("asks for an update over a refusal of another row, inside the app", () => {
    expect(guidanceFor(rows({ network: "denied", webrtc: "host-error" }), true)).toBe(HOST_FAILED_LINE)
  })

  it.each(["host-error", "timeout"] as const)(
    "in a plain browser a host call that gave %s gets a line that fits the host, not an app update",
    (reason) => {
      const line = guidanceFor(rows({ statements: reason }), false)
      expect(line).toBe(BROWSER_FAILED_LINE)
      expect(line.toLowerCase()).not.toContain("update")
      expect(line.toLowerCase()).not.toContain("polkadot app")
    },
  )

  it("in a plain browser a host error beats a refusal of another row", () => {
    expect(guidanceFor(rows({ network: "denied", webrtc: "timeout" }), false)).toBe(BROWSER_FAILED_LINE)
  })

  it("sends a refusal of another row to a reopen", () => {
    expect(guidanceFor(rows({ network: "denied" }), false)).toBe(REFUSED_LINE)
    expect(guidanceFor(rows({ network: "denied" }), true)).toBe(REFUSED_LINE)
  })

  it.each([CAMERA_OFF_LINE, CAMERA_BUSY_LINE, NO_CAMERA_LINE, REFUSED_LINE])(
    "a refusal line never offers a retry: %s",
    (line) => {
      expect(line.toLowerCase()).not.toContain("try again")
    },
  )
})

describe("whether a failed pass can be retried", () => {
  it.each(["host-error", "timeout"] as const)("a %s row can be retried", (reason) => {
    expect(canRetry(rows({ statements: reason }))).toBe(true)
  })

  it.each(["denied", "blocked", "busy", "no-camera"] as const)("a camera %s row cannot", (reason) => {
    expect(canRetry(rows({ camera: reason }))).toBe(false)
  })

  it("a refusal of another row cannot", () => {
    expect(canRetry(rows({ network: "denied" }))).toBe(false)
  })

  it("a fully granted pass cannot", () => {
    expect(canRetry(rows({}))).toBe(false)
  })
})
