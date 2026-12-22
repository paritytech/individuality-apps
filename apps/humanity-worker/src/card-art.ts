// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * The card's art for the materials stack, in the worker: the masks are drawn
 * by `@humanity/shared/card-looks/art.ts` on an `OffscreenCanvas`, from the
 * face's look, and handed to the stack inline.
 *
 * Anything that fails (no canvas, a mask over the host's limit) answers null,
 * and the card is drawn flat.
 */
import { canDrawArt } from "@humanity/shared/card-looks/art-support.ts";
import { artKey, drawCardArt, loadCardFonts } from "@humanity/shared/card-looks/art.ts";
import type { CardArt } from "@humanity/shared/card-looks/layers.ts";
import { lookOf } from "@humanity/shared/card-looks/look.ts";
import type { PocketFace } from "@humanity/shared/pocket/humanity-face.ts";
import { loggerFor } from "@humanity/shared/logging/logger.ts";

const logger = loggerFor("worker", "card-art");

export type CardArtSource = (face: PocketFace) => Promise<CardArt | null>;

/**
 * Draws the art for a face, or answers null when it cannot be drawn. The last
 * face's art is kept unless it failed: a card redraws the same face often, and
 * drawing it takes a canvas round trip.
 */
export function createCardArt(): CardArtSource {
  let last: { key: string; art: Promise<CardArt | null> } | null = null;
  return (face) => {
    if (!canDrawArt()) return Promise.resolve(null);
    const input = { name: face.name, look: lookOf(face.state) };
    const key = artKey(input);
    if (last?.key === key) return last.art;
    const art = (async (): Promise<CardArt | null> => {
      if (!(await loadCardFonts())) logger.warn("card font not loaded, the art draws in sans-serif");
      return drawCardArt(input);
    })().catch((error: unknown) => {
      logger.warn("card art not drawn, the card is drawn flat: {error}", { error: String(error) });
      return null;
    });
    last = { key, art };
    // Art that failed is dropped, so the next paint draws it again rather than
    // answering null for as long as the worker lives.
    void art.then((drawn) => {
      if (drawn === null && last?.art === art) last = null;
    });
    return art;
  };
}
