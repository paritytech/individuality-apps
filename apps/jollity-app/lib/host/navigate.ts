// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

"use client"

import { NOTIFICATION_SETTINGS_URL } from "@individuality/sign-up"
import { devLog } from "../debug/log-store"
import { describeError } from "./error-detail"
import { reportNavigateFallback } from "../telemetry"

/**
 * LEAVING — the one place that asks the host to open something else.
 *
 * The host owns navigation between products (`navigateTo`), and outside a
 * container there is only the browser. Callers pass a link and stay ignorant
 * of both: `humanity-target.ts` computes WHERE, this decides HOW to get there.
 */

/** A link the host resolves: a product's page, or a target the host itself
 *  serves, such as a Pocket card (`polkadotapp://pocket/open?product=<id>&card=<id>`).
 *  When `navigateTo` throws (the host refused or failed), this falls back to
 *  navigating the page itself, inside a container too; callers pass only links
 *  the app builds, never one from outside. */
export async function openLink(url: string): Promise<void> {
  try {
    const sdk = await import("@parity/product-sdk-host")
    if (sdk.isInsideContainerSync()) {
      await sdk.navigateTo(url)
      return
    }
  } catch (error) {
    devLog("navigate", `host navigateTo ${url} failed`, { detail: describeError(error) }, "warn")
    reportNavigateFallback(url, error)
  }
  if (typeof window !== "undefined") window.location.href = url
}

/**
 * Asks the host to open the notification settings the phone keeps for the Polkadot app, and answers whether it did.
 *
 * No browser fallback: only the host can open them.
 */
export async function openNotificationSettings(): Promise<boolean> {
  try {
    const sdk = await import("@parity/product-sdk-host")
    const result = await sdk.navigateTo(NOTIFICATION_SETTINGS_URL)
    if (result.ok) return true
    devLog("navigate", "the host did not open the notification settings", { detail: describeError(result.error) }, "warn")
  } catch (error) {
    devLog("navigate", "the host did not open the notification settings", { detail: describeError(error) }, "warn")
  }
  return false
}
