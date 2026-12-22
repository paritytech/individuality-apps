// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * What the page knows of the materials canvas before it loads it: whether it
 * can draw one at all, how big, and the shape of the canvas the lazily
 * loaded module hands back (`card-canvas.ts`). Kept apart so the app's first
 * chunk carries none of the renderer, the art or the materials' text.
 */
import { canDrawArt } from "@humanity/shared/card-looks/art-support.ts";
import type { CardLook } from "@humanity/shared/card-looks/look.ts";

import type { Tilt } from "@features/card/domain/card-tilt.ts";

/** What a card's canvas shows: whose card, and its look. */
export interface CanvasFace {
  name: string;
  look: CardLook;
}

/** One frame: which side, the tilt and the material clock. */
export interface CanvasFrame {
  back: boolean;
  tilt: Tilt;
  time: number;
}

export interface CardCanvas {
  /**
   * Draws `face`'s art and prepares both its stacks. Resolves true once a
   * frame of it can be drawn, false when it never will be: a newer face came,
   * or the context was lost (`onRestored` follows once it is back). Rejects
   * only when the face cannot be drawn on a live context.
   */
  prepare(face: CanvasFace): Promise<boolean>;
  /** Draws the prepared face; false when there is nothing to draw (not prepared, or the context is lost). */
  draw(frame: CanvasFrame): boolean;
  /** Matches the canvas's pixels to its box; true when they changed, which clears the canvas. */
  resize(): boolean;
  /** Frees every GL resource, and the context itself. */
  dispose(): void;
}

export interface CardCanvasEvents {
  /** The context was lost: nothing draws until `onRestored`. */
  onLost(): void;
  /** The context is back and the face prepared on it again: a frame can be drawn. */
  onRestored(): void;
  /** The context came back but the face could not be prepared on it. */
  onFailed(error: unknown): void;
}

/** Device pixels per CSS pixel, at most: a card is small, and past 2x nothing more is seen. */
export const MAX_PIXEL_RATIO = 2;
/** The longest side the canvas draws, in pixels, whatever the card's size. */
export const MAX_CANVAS_SIDE = 1400;

/**
 * Whether this page can draw the card with materials: WebGL2, a 2D canvas
 * for the art, and image decoding without premultiplication. Asked before a
 * context is made, so a page without WebGL (jsdom, an old WebView) never
 * touches one, or loads the module that would.
 */
export function materialsAvailable(): boolean {
  return (
    typeof WebGL2RenderingContext !== "undefined" &&
    typeof createImageBitmap === "function" &&
    typeof IntersectionObserver !== "undefined" &&
    canDrawArt()
  );
}

/** The canvas's size in pixels for a box of `width` x `height` CSS px at `ratio`. */
export function canvasPixels(width: number, height: number, ratio: number): { width: number; height: number } {
  const scale = Math.min(Math.max(1, Math.min(ratio, MAX_PIXEL_RATIO)), MAX_CANVAS_SIDE / Math.max(width, height, 1));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}
