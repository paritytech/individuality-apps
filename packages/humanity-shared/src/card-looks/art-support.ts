// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Whether a context can draw the card's art (`art.ts`), asked without
 * loading it: the art carries the card's fonts and shapes, which a page only
 * wants once it is going to draw.
 */

/** Whether this context can draw the art at all: a 2D canvas and `Path2D`. */
export function canDrawArt(): boolean {
  if (typeof Path2D === "undefined") return false;
  return typeof OffscreenCanvas !== "undefined" || typeof globalThis.document?.createElement === "function";
}
