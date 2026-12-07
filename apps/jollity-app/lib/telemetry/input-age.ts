// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * THE AGE OF THE PLAYER'S LAST TOUCH. `visibilityState` says the page is
 * showing; it does not say anyone is looking at it (the chat can draw over a
 * running game and the page stays "visible"). The time since the last touch
 * separates "on screen and played" from "running unseen".
 *
 * Only WHEN is kept: a monotonic reading, never the target, the position or
 * the key. Until the first touch the age counts from the page start, and
 * inputSeen() says no touch has come. No imports: session-record and the
 * telemetry index both read it, and neither may import the other's way.
 */

let lastInputMono: number | null = null

export function noteInput(): void {
  lastInputMono = performance.now()
}

/** Whether any touch or key has come on this page. */
export function inputSeen(): boolean {
  return lastInputMono !== null
}

/** Milliseconds since the last touch, or since the page start before any. */
export function inputAgeMs(): number {
  return Math.max(0, Math.round(performance.now() - (lastInputMono ?? 0)))
}

/** Listen for touches on the document. Passive and capturing, so no handler
 *  of the page can hide one. Returns the stop function. */
export function watchInput(target: Document): () => void {
  const options = { capture: true, passive: true }
  target.addEventListener("pointerdown", noteInput, options)
  target.addEventListener("keydown", noteInput, options)
  return () => {
    target.removeEventListener("pointerdown", noteInput, options)
    target.removeEventListener("keydown", noteInput, options)
  }
}

export function resetInputAgeForTests(): void {
  lastInputMono = null
}
