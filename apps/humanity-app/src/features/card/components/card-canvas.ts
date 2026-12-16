// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * The app's card drawn with the Pocket card's materials, on a canvas of its
 * own: a look's art (`card-looks/art.ts`), its layers (`card-looks/layers.ts`)
 * and the browser renderer with the host's semantics (`card-looks/webgl.ts`).
 * The materials' text ships with the app (`material-sources.ts`), so nothing
 * is fetched.
 *
 * This module only draws; when to draw (the tilt, the clock, whether the card
 * is on screen) is the hook's (`hooks/use-card-surface.ts`). It holds two
 * stacks per face: the front, and the back the card turns over to, which is
 * the same body and coat with nothing printed on it (the hook mirrors the
 * canvas, so Suspended's hole is where it would be seen from behind).
 *
 * Losing the GL context (the browser reclaims it, the GPU resets) is
 * survived: the stacks are prepared again on the context it hands back.
 */
import { canDrawArt, drawCardArt, loadCardFonts } from "@humanity/shared/card-looks/art.ts";
import { designOf } from "@humanity/shared/card-looks/designs.ts";
import {
  bodyLayer,
  cardLayers,
  coatLayer,
  overlayLayers,
  type CardArt,
  type PngHex,
} from "@humanity/shared/card-looks/layers.ts";
import type { CardLook } from "@humanity/shared/card-looks/look.ts";
import { CARD_MATERIAL_SOURCES } from "@humanity/shared/card-looks/material-sources.ts";
import {
  createMaterialRenderer,
  noiseSeedOf,
  type MaterialRenderer,
  type PreparedStack,
} from "@humanity/shared/card-looks/webgl.ts";
import { POCKET_CARD_ID } from "@humanity/shared/pocket/pocket-card-link.ts";
import type { MaterialInstance } from "@parity/truapi";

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
  /** Draws `face`'s art and prepares both its stacks; resolves once a frame of it can be drawn. */
  prepare(face: CanvasFace): Promise<void>;
  /** Draws the prepared face; false when there is nothing to draw (not prepared, or the context is lost). */
  draw(frame: CanvasFrame): boolean;
  /** Matches the canvas's pixels to its box; true when they changed. */
  resize(): boolean;
  /** Frees every GL resource, and the context itself. */
  dispose(): void;
}

export interface CardCanvasEvents {
  /** The context was lost: nothing draws until `onRestored`. */
  onLost(): void;
  /** The context is back and the face prepared on it again. */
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
 * touches one.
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

let blank: Promise<PngHex> | null = null;
/** A black mask: art with nothing on it, for the back. */
function blankArt(): Promise<PngHex> {
  blank ??= (async () => {
    const canvas = document.createElement("canvas");
    canvas.width = 2;
    canvas.height = 2;
    const ctx = canvas.getContext("2d");
    if (ctx === null) throw new Error("no 2d context");
    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, 2, 2);
    const blob = await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob((made) => (made === null ? reject(new Error("no png")) : resolve(made)), "image/png"),
    );
    let hex = "0x";
    for (const byte of new Uint8Array(await blob.arrayBuffer())) hex += byte.toString(16).padStart(2, "0");
    return hex as PngHex;
  })();
  blank.catch(() => (blank = null));
  return blank;
}

/**
 * The back of `look`: its body and coat with no art, so no relief, mark or
 * print, and Suspended's punch, which goes through the card. Caution's tab
 * stays on the front: its "!" would read backwards.
 */
export function backLayers(look: CardLook, art: CardArt, nothing: PngHex): MaterialInstance[] {
  const design = designOf(look);
  const bare: CardArt = { art: nothing, qr: nothing };
  return [
    ...bodyLayer(design, bare),
    ...coatLayer(design),
    ...(look.overlay === "suspended" ? overlayLayers(look, art) : []),
  ];
}

/** A canvas drawing a card's materials. Throws where WebGL2 cannot be had. */
export function createCardCanvas(canvas: HTMLCanvasElement, events: CardCanvasEvents): CardCanvas {
  const make = () =>
    createMaterialRenderer(canvas, { sources: CARD_MATERIAL_SOURCES, noiseSeed: noiseSeedOf(POCKET_CARD_ID) });
  let renderer: MaterialRenderer | null = make();
  let stacks: { front: PreparedStack; back: PreparedStack } | null = null;
  let face: CanvasFace | null = null;
  /** Bumped by every prepare, so a slower, older one never lands over a newer. */
  let generation = 0;
  let disposed = false;

  async function prepareOn(target: MaterialRenderer, next: CanvasFace): Promise<void> {
    const mine = ++generation;
    await loadCardFonts();
    const [art, nothing] = await Promise.all([drawCardArt(next), blankArt()]);
    const [front, back] = await Promise.all([
      target.prepare(cardLayers(next.look, art)),
      target.prepare(backLayers(next.look, art, nothing)),
    ]);
    if (mine !== generation || target !== renderer || disposed) return;
    stacks = { front, back };
  }

  const onLost = (event: Event) => {
    // Without this the browser never hands the context back.
    event.preventDefault();
    renderer = null;
    stacks = null;
    generation++;
    events.onLost();
  };
  const onRestored = () => {
    if (disposed) return;
    try {
      renderer = make();
    } catch (error) {
      events.onFailed(error);
      return;
    }
    if (face === null) return events.onRestored();
    prepareOn(renderer, face).then(events.onRestored, events.onFailed);
  };
  canvas.addEventListener("webglcontextlost", onLost);
  canvas.addEventListener("webglcontextrestored", onRestored);

  return {
    async prepare(next) {
      face = next;
      if (renderer === null) return;
      await prepareOn(renderer, next);
    },

    draw({ back, tilt, time }) {
      if (renderer === null || stacks === null || canvas.width === 0) return false;
      renderer.draw(back ? stacks.back : stacks.front, { tilt, time });
      return true;
    },

    resize() {
      const { width, height } = canvasPixels(canvas.clientWidth, canvas.clientHeight, globalThis.devicePixelRatio || 1);
      if (canvas.clientWidth === 0 || (canvas.width === width && canvas.height === height)) return false;
      canvas.width = width;
      canvas.height = height;
      return true;
    },

    dispose() {
      disposed = true;
      generation++;
      canvas.removeEventListener("webglcontextlost", onLost);
      canvas.removeEventListener("webglcontextrestored", onRestored);
      renderer?.dispose();
      renderer = null;
      stacks = null;
      // Hand the context back now rather than at collection, as a page may
      // hold only so many, but only once the canvas has left the page: a
      // canvas mounted again (React's strict mode does it on purpose) would
      // otherwise find its context lost for good.
      setTimeout(() => {
        if (!canvas.isConnected) canvas.getContext("webgl2")?.getExtension("WEBGL_lose_context")?.loseContext();
      }, 0);
    },
  };
}
