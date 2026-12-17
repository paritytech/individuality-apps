// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * The card's brand shapes, as the SVG text in `assets/`: one copy for every
 * surface that draws them. The art reads their paths onto a canvas
 * (`art.ts`); the app's CSS card masks with them (`svgUrl`), so a page that
 * shows both ships each file once.
 */
import markSvg from "./assets/polkadot-mark.svg?raw";
import qrSvg from "./assets/qr-code.svg?raw";
import wordmarkSvg from "./assets/wordmark-dark.svg?raw";

/** The Polkadot mark (58 x 65), the QR glyph (a 24-unit icon) and the wordmark (420.362 x 90.5553). */
export const CARD_SVGS = { mark: markSvg, qr: qrSvg, wordmark: wordmarkSvg } as const;

/** An SVG's text as a `data:` URL, for CSS (`mask`, `background`). */
export function svgUrl(svg: string): string {
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}
