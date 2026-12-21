// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Whether a member's next recorded miss suspends them, on the SDK's own count
 * of the misses a window holds (`missesInWindow`).
 *
 * The pallet records the miss first and judges after: it shifts the history
 * left by one game, the new game absent, and suspends when the window then
 * holds more misses than the tier allows. The score is no part of it.
 *
 * RE-CHECK ON AN SDK OR RUNTIME BUMP. The one line here that is the runtime's
 * and not the SDK's is the shift: `store_attendance(false)` then
 * `window == 0 || misses > allowed_misses`, individuality-community at
 * 9a964d1a3d, pallets/score/src/lib.rs 1296-1315 and
 * pallets/score/src/types.rs 47-60. The SDK holds the same projection inside
 * `derivePersonhoodState` and does not export it; ./misses.test.ts holds this
 * one to the SDK's Caution wherever a window is set.
 */
import { missesInWindow, type AbsenceGracePolicy } from "@parity/product-sdk-individuality"

/** The history is one byte, bit 0 the newest game. */
const HISTORY_MASK = 0xff

/**
 * True when one more recorded miss leaves the window with more misses than
 * the tier allows. Null when the tier is unread or holds no window: a stored
 * ratio of (0, 0) is one no session has set yet, since every session sets it
 * from the schedule before it records a miss.
 */
export function nextMissSuspends(attendanceHistory: number, absence: AbsenceGracePolicy | null): boolean | null {
  if (absence === null || absence.window <= 0) return null
  return missesInWindow((attendanceHistory << 1) & HISTORY_MASK, absence.window) > absence.allowedMisses
}
