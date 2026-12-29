// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * The app's card drawn with the Pocket card's materials, on a canvas of its
 * own: a look's layers (`card-looks/layers.ts`), the name and status under
 * them (`card-looks/card-words.ts`) and the browser renderer with the host's
 * semantics (`card-looks/webgl.ts`). The materials' text and their images ship
 * with the app (`material-sources.ts`, `card-mask-images.ts`), so nothing is
 * fetched.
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
import { cardWordsBase, loadWordFonts } from "@humanity/shared/card-looks/card-words.ts";
import { designOf } from "@humanity/shared/card-looks/designs.ts";
import { bodyLayer, cardLayers, coatLayer, overlayLayers } from "@humanity/shared/card-looks/layers.ts";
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
import { CARD_MASK_IMAGES } from "@features/card/components/card-mask-images.ts";

const NOISE_SEED = noiseSeedOf(POCKET_CARD_ID);

/**
 * Makes the card's noise image a slice at a time while the page is idle;
 * resolves once it is ready. Call it before `createCardCanvas`, which would
 * otherwise make it at once (32768 hashes on the main thread).
 */
export function cardNoiseSoon(): Promise<unknown> {
  return noiseImageSoon(NOISE_SEED);
}

/**
 * The back of `look`: its body and coat with nothing printed on it, and
 * Suspended's punch, which goes through the card. Caution's tab stays on the
 * front: its "!" would read backwards.
 */
export function backLayers(look: CardLook): MaterialInstance[] {
  const design = designOf(look);
  return [
    ...bodyLayer(design, "none"),
    ...coatLayer(design),
    ...(look.overlay === "suspended" ? overlayLayers(look) : []),
  ];
}

/** What a card's canvas draws with: given in tests, the browser's own otherwise. */
export interface CardCanvasDeps {
  /** A renderer on `canvas`'s context; throws where there is no WebGL2. */
  makeRenderer(canvas: HTMLCanvasElement): MaterialRenderer;
  /** Loads the type the card's words are set in. */
  loadFonts(): Promise<void>;
}

const BROWSER: CardCanvasDeps = {
  makeRenderer: (canvas) =>
    createMaterialRenderer(canvas, { sources: CARD_MATERIAL_SOURCES, images: CARD_MASK_IMAGES, noiseSeed: NOISE_SEED }),
  loadFonts: loadWordFonts,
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
    await deps.loadFonts();
    if (!current() || target.lost()) return false;
    let prepared: [PreparedStack, PreparedStack];
    try {
      prepared = await Promise.all([
        target.prepare(cardLayers(next.look), cardWordsBase(next.name, next.look.status)),
        target.prepare(backLayers(next.look)),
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
