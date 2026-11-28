// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import type { PermissionId, PermissionRowState } from "./permissions"

/** Canonical copy for terminal camera failures on the one-time permission gate. */
export const CAMERA_PERMISSION_COPY = {
  denied: { row: "Denied" },
  blocked: { row: "Blocked" },
  "no-camera": { row: "No camera found" },
} as const

/** The camera line for a refusal and for a block alike.
 *
 * The host stores a refusal of its own prompt for the product (record_decision
 * in the permissions.rs of truapi) and iOS keeps its own answer for the
 * Polkadot app, so after a refusal every later ask answers no without a
 * prompt, and only Settings turns the camera back on. */
export const CAMERA_OFF_LINE = "Turn on the camera for the Polkadot app in Settings, then come back."
export const CAMERA_BUSY_LINE = "Another app is using the camera. Close it and come back."
export const NO_CAMERA_LINE = "No camera was found on this device. The game is played on camera, so it needs one to run."
/** The wording of the hosts themselves, whose failure lines open with
 * "Something went wrong." and whose old-version line is "Please update the app." */
export const HOST_FAILED_LINE = "Something went wrong. Please update the Polkadot app."
/** Same failure in a plain browser (dot.li), where there is no app to update:
 * the host call itself failed or its modal never answered, and neither is the
 * player's answer — so the line says what actually happened and what to do. */
export const BROWSER_FAILED_LINE = "Something went wrong on our side. Try again."
export const REFUSED_LINE = "Jollity can't run without it. Turn it on in Settings, then come back."

/** Whether any row failed in a way a re-ask can fix. A host call that threw or
 * timed out means nobody was asked (and the host recorded no answer), so the
 * pass can run again; a refusal — camera or host — is the player's answer the
 * host remembers, and re-asking would answer no without a prompt. */
export function canRetry(states: Record<PermissionId, PermissionRowState>): boolean {
  return Object.values(states).some(
    (state) => state.kind === "denied" && (state.reason === "host-error" || state.reason === "timeout"),
  )
}

/** What stands between the player and the game, phrased as what to do.
 * `insideContainer` says whether this page runs in the Polkadot app (or another
 * host), where an old host really is the usual cause; in a plain browser the
 * update advice is wrong, so the line fits the browser instead. */
export function guidanceFor(states: Record<PermissionId, PermissionRowState>, insideContainer: boolean): string {
  const camera = states.camera
  if (camera.kind === "denied") {
    if (camera.reason === "denied" || camera.reason === "blocked") return CAMERA_OFF_LINE
    if (camera.reason === "busy") return CAMERA_BUSY_LINE
    if (camera.reason === "no-camera") return NO_CAMERA_LINE
  }
  if (canRetry(states)) return insideContainer ? HOST_FAILED_LINE : BROWSER_FAILED_LINE
  return REFUSED_LINE
}
