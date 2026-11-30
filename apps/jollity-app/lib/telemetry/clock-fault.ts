// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * THE CLOCK-WATCH FAULT the live E2E's clock-watch-fault proof fires through
 * `window.__jollityHarness.failClockWatchOnce` (lib/telemetry/harness.ts).
 * game-source registers its watch here only in a development or previewnet
 * build (NEXT_PUBLIC_E2E_HARNESS), and only the harness, which installs on a
 * test-tagged page alone, ever calls it.
 */
let clockWatchFault: (() => boolean) | undefined

/** Registers the active source's bot-only clock fault. The returned disposer
 * cannot clear a newer watch's callback. */
export function registerClockWatchFault(fault: () => boolean): () => void {
  clockWatchFault = fault
  return () => {
    if (clockWatchFault === fault) clockWatchFault = undefined
  }
}

/** Consumes the current callback before invoking it, so one browser request
 * cannot fail the same watch twice. */
export function failClockWatchOnce(): boolean {
  const fail = clockWatchFault
  clockWatchFault = undefined
  return fail?.() ?? false
}
