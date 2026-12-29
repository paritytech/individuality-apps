// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * The gallery's page: draws a face's look with the real materials through
 * `card-looks/webgl.ts`, the way the app's card does, lays out its flat face
 * (`pocket/humanity-face.ts`) as the DOM for the driver to shoot, and lays
 * the shots out in a contact sheet. Driven by `../card-gallery.mts` in
 * headless Chromium.
 */
import { cardWordsBase, loadWordFonts } from "@humanity/shared/card-looks/card-words.ts";
import { cardLayers } from "@humanity/shared/card-looks/layers.ts";
import { lookOf } from "@humanity/shared/card-looks/look.ts";
import { CARD_MATERIAL_SOURCES } from "@humanity/shared/card-looks/material-sources.ts";
import { createMaterialRenderer, noiseSeedOf } from "@humanity/shared/card-looks/webgl.ts";
import { CARD_HEIGHT, CARD_RADIUS } from "@humanity/shared/card-looks/card-layout.ts";
import { POCKET_CARD_ID } from "@humanity/shared/pocket/pocket-card-link.ts";
import { humanityFace, type PocketFace } from "@humanity/shared/pocket/humanity-face.ts";

import { CARD_MASK_IMAGES } from "../../src/features/card/components/card-mask-images.ts";
import { domOf, imagesLoaded } from "./flat-face.ts";

const glCanvas = document.createElement("canvas");
const renderer = createMaterialRenderer(glCanvas, {
  sources: CARD_MATERIAL_SOURCES,
  images: CARD_MASK_IMAGES,
  noiseSeed: noiseSeedOf(POCKET_CARD_ID),
});

/** One shot of `face` at `width` dp and `scale` px per dp, as a PNG data URL, clipped to the card's corners. */
async function shot(face: PocketFace, tilt: [number, number], width: number, scale: number): Promise<string> {
  await loadWordFonts();
  const look = lookOf(face.state);
  const stack = await renderer.prepare(cardLayers(look), cardWordsBase(face.name, look.status));
  glCanvas.width = Math.round(width * scale);
  glCanvas.height = Math.round(CARD_HEIGHT * scale);
  renderer.draw(stack, { tilt, time: 0 });
  const out = document.createElement("canvas");
  out.width = glCanvas.width;
  out.height = glCanvas.height;
  const ctx = out.getContext("2d")!;
  ctx.scale(scale, scale);
  ctx.beginPath();
  ctx.roundRect(0, 0, width, CARD_HEIGHT, CARD_RADIUS);
  ctx.clip();
  ctx.drawImage(glCanvas, 0, 0, width, CARD_HEIGHT);
  return out.toDataURL("image/png");
}

/**
 * Lays out `face`'s flat card in `#flat`, `width` dp wide and clipped to the
 * card's corners as the host clips it, for the driver to shoot.
 */
async function flat(face: PocketFace, width: number): Promise<void> {
  await loadWordFonts();
  let holder = document.getElementById("flat");
  if (holder === null) {
    holder = document.createElement("div");
    holder.id = "flat";
    Object.assign(holder.style, { position: "absolute", left: "0", top: "0", overflow: "hidden" });
    document.body.append(holder);
  }
  Object.assign(holder.style, { width: `${width}px`, height: `${CARD_HEIGHT}px`, borderRadius: `${CARD_RADIUS}px` });
  holder.replaceChildren(domOf(humanityFace(face)));
  await imagesLoaded(holder);
  await document.fonts.ready;
}

interface SheetRow {
  label: string;
  shots: string[];
}

const loadImage = (src: string) =>
  new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = reject;
    image.src = src;
  });

/**
 * The contact sheet: one row per look, its shots side by side on a backdrop
 * with a checker in the corner each card cuts, so a hole shows as one.
 */
async function sheet(columns: string[], rows: SheetRow[], cell: { width: number; height: number }): Promise<string> {
  const pad = 16;
  const label = 190;
  const head = 28;
  const out = document.createElement("canvas");
  out.width = label + columns.length * (cell.width + pad) + pad;
  out.height = head + rows.length * (cell.height + pad) + pad;
  const ctx = out.getContext("2d")!;
  ctx.fillStyle = "#16171b";
  ctx.fillRect(0, 0, out.width, out.height);
  ctx.font = "14px sans-serif";
  ctx.fillStyle = "#c9ccd2";
  columns.forEach((name, i) => ctx.fillText(name, label + i * (cell.width + pad), 20));
  for (const [r, row] of rows.entries()) {
    const top = head + r * (cell.height + pad);
    ctx.fillStyle = "#c9ccd2";
    ctx.fillText(row.label, pad, top + cell.height / 2);
    for (const [c, src] of row.shots.entries()) {
      const left = label + c * (cell.width + pad);
      // A checker behind the card: whatever the card takes away shows it.
      for (let y = 0; y < cell.height; y += 12) {
        for (let x = 0; x < cell.width; x += 12) {
          ctx.fillStyle = (x + y) % 24 === 0 ? "#2a2c33" : "#3a3d45";
          ctx.fillRect(left + x, top + y, Math.min(12, cell.width - x), Math.min(12, cell.height - y));
        }
      }
      if (src !== "") ctx.drawImage(await loadImage(src), left, top, cell.width, cell.height);
    }
  }
  return out.toDataURL("image/png");
}

Object.assign(window, { gallery: { shot, flat, sheet } });
document.title = "ready";
