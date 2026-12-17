// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * The app's card drawn with the Pocket card's materials, on a canvas of its
 * own: a look's art (`card-looks/art.ts`), its layers (`card-looks/layers.ts`)
 * and the browser renderer with the host's semantics (`card-looks/webgl.ts`).
 * The materials' text ships with the app (`material-sources.ts`), so nothing
 * is fetched.
 *
 * Loaded on demand (`import()` in `hooks/use-card-surface.ts`): the CSS card
 * shows while it loads, so none of this is in the app's first chunk. What the
 * page asks before loading it is in `card-canvas-support.ts`.
 *
 * This module only draws; when to draw (the tilt, the clock, whether the card
 * is on screen) is the surface's (`domain/card-surface-engine.ts`). It holds
 * two stacks per face: the front, and the back the card turns over to, which
 * is the same body and coat with nothing printed on it (the hook mirrors the
 * canvas, so Suspended's hole is where it would be seen from behind).
 *
 * Losing the GL context (the browser reclaims it, the GPU resets) is
 * survived, whenever it happens: a prepare it interrupts gives up quietly,
 * and the face is prepared again on the context the canvas hands back.
 */
import { drawCardArt, loadCardFonts, type ArtLimits } from "@humanity/shared/card-looks/art.ts";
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
  noiseImageSoon,
  noiseSeedOf,
  type MaterialRenderer,
  type PreparedStack,
} from "@humanity/shared/card-looks/webgl.ts";
import { POCKET_CARD_ID } from "@humanity/shared/pocket/pocket-card-link.ts";
import type { MaterialInstance } from "@parity/truapi";

import {
  canvasPixels,
  type CanvasFace,
  type CardCanvas,
  type CardCanvasEvents,
} from "@features/card/components/card-canvas-support.ts";

/**
 * The app's art: at full scale (2 px a dp, the canvas's most) and any size.
 * The host's 64 KiB cap on an inline image is the Pocket card's, not ours.
 */
export const APP_ART: ArtLimits = { scales: [2], maxBytes: Number.POSITIVE_INFINITY };

const NOISE_SEED = noiseSeedOf(POCKET_CARD_ID);

/**
 * Makes the card's noise image a slice at a time while the page is idle;
 * resolves once it is ready. Call it before `createCardCanvas`, which would
 * otherwise make it at once (32768 hashes on the main thread).
 */
export function cardNoiseSoon(): Promise<unknown> {
  return noiseImageSoon(NOISE_SEED);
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

/** What a card's canvas draws with: given in tests, the browser's own otherwise. */
export interface CardCanvasDeps {
  /** A renderer on `canvas`'s context; throws where there is no WebGL2. */
  makeRenderer(canvas: HTMLCanvasElement): MaterialRenderer;
  /** `face`'s art. */
  drawArt(face: CanvasFace): Promise<CardArt>;
  /** A black mask, for the back. */
  blankArt(): Promise<PngHex>;
}

const BROWSER: CardCanvasDeps = {
  makeRenderer: (canvas) => createMaterialRenderer(canvas, { sources: CARD_MATERIAL_SOURCES, noiseSeed: NOISE_SEED }),
  drawArt: async (face) => {
    await loadCardFonts();
    return drawCardArt(face, APP_ART);
  },
  blankArt,
};

/** A canvas drawing a card's materials. Throws where WebGL2 cannot be had. */
export function createCardCanvas(
  canvas: HTMLCanvasElement,
  events: CardCanvasEvents,
  deps: CardCanvasDeps = BROWSER,
): CardCanvas {
  let renderer: MaterialRenderer | null = deps.makeRenderer(canvas);
  let stacks: { front: PreparedStack; back: PreparedStack } | null = null;
  let face: CanvasFace | null = null;
  /** Bumped by every prepare and every loss, so a slower, older prepare never lands over a newer. */
  let generation = 0;
  let disposed = false;

  /** Prepares `next` on `target`; false when it gave up because something newer, or a loss, overtook it. */
  async function prepareOn(target: MaterialRenderer, next: CanvasFace): Promise<boolean> {
    const mine = ++generation;
    const current = () => mine === generation && target === renderer && !disposed;
    const [art, nothing] = await Promise.all([deps.drawArt(next), deps.blankArt()]);
    if (!current() || target.lost()) return false;
    let prepared: [PreparedStack, PreparedStack];
    try {
      prepared = await Promise.all([
        target.prepare(cardLayers(next.look, art)),
        target.prepare(backLayers(next.look, art, nothing)),
      ]);
    } catch (error) {
      // A context lost mid-way fails its compiles: that is a wait for the
      // context to come back (`onRestored`), not a broken material.
      if (target.lost() || target !== renderer || disposed) return false;
      throw error;
    }
    if (!current()) return false;
    const [front, back] = prepared;
    stacks = { front, back };
    // The previous face's art is not drawn again.
    target.retain([front, back]);
    return true;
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
      renderer = deps.makeRenderer(canvas);
    } catch (error) {
      events.onFailed(error);
      return;
    }
    // With no face yet, the first `prepare` draws on the new context.
    if (face === null) return;
    prepareOn(renderer, face).then((ready) => {
      if (ready) events.onRestored();
    }, events.onFailed);
  };
  canvas.addEventListener("webglcontextlost", onLost);
  canvas.addEventListener("webglcontextrestored", onRestored);

  return {
    async prepare(next) {
      face = next;
      if (renderer === null) return false;
      return prepareOn(renderer, next);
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
