// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Whether this page runs inside a host container. The one doorway for the
 * question, so modules outside lib/host never import product-sdk for it.
 * False when the SDK cannot load.
 */
export async function insideContainer(): Promise<boolean> {
  try {
    const sdk = await import("@parity/product-sdk-host")
    return sdk.isInsideContainerSync()
  } catch {
    return false
  }
}

/**
 * The synchronous guess, for code that cannot wait (telemetry's boot tags):
 * whether the host's bridge script has parked its MessagePort on the window
 * (app/layout.tsx). No SDK load. `insideContainer` is the answer to refine it
 * with.
 */
export function hostPortParked(): boolean {
  try {
    return typeof window !== "undefined" && window !== null && "__HOST_API_PORT__" in window
  } catch {
    return false
  }
}

/**
 * Whether this page runs in the Polkadot app itself — a native webview, where
 * the host's bridge parks `__HOST_API_PORT__` or sets `__HOST_WEBVIEW_MARK__`
 * before the page's scripts run. NOT "any host container": truapi's
 * isCorrectEnvironment also answers true for a plain iframe (dot.li embeds
 * the product in one), where there is no app to update and the update advice
 * is wrong. No SDK load.
 */
export function inPolkadotApp(): boolean {
  try {
    if (typeof window === "undefined" || window === null) return false
    return "__HOST_API_PORT__" in window || (window as unknown as Record<string, unknown>).__HOST_WEBVIEW_MARK__ === true
  } catch {
    return false
  }
}
