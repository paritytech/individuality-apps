// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Renders the images the flat Pocket card and its blueprint draw, from the
 * brand SVGs in `packages/humanity-shared/src/card-looks/assets/`, at the spots
 * `card-looks/card-layout.ts` gives them.
 *
 * A face can draw no curve of its own and the iOS host decodes no SVG, so the
 * mark, the QR glyph and the wordmark reach a face as PNGs in the worker
 * archive (`public/pocket/`). They are drawn from the same SVGs and the same
 * layout as the materials card's canvas art (`card-looks/art.ts`), so all three
 * cards put each part in the same place:
 *
 * - `mark.png`, `qr.png`, `wordmark.png` and `wordmark-slices/`: the flat
 *   card's, filled in the ground's near-black; the face sets each one's
 *   strength with opacity. `mark-light.png` and `qr-light.png` are the same
 *   in `FgPrimary`'s near-white, for the ink a dark metal lays lighter than
 *   itself (`card-looks/flat.ts`).
 * - `shade.png`: the flat card's body gradient, the ground's near-black
 *   fading in from the top as the body material's `tint` turns to `tint2`
 *   (`smoothstep(0.8 y + 0.2 x)`), stretched over the card.
 * - `sheen.png`: the body's broad sheen at rest, a soft diagonal band of
 *   `FgPrimary`'s near-white where `card-body.glsl` lays it, stretched over
 *   the card.
 * - `blueprint-mark.png`, `blueprint-qr.png`, `blueprint-wordmark.png` and
 *   `blueprint-wordmark-slices/`: the blueprint's, the same shapes traced in
 *   a 1dp white line.
 *
 * Each is rendered at 3x. Re-run after editing an SVG or the layout:
 *
 *   npm run humanity:pocket:images
 */
import { mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";

import sharp from "sharp";

import {
  CARD_HEIGHT,
  CARD_MIN_WIDTH,
  MARK,
  QR_BOX,
  WORDMARK,
  WORDMARK_CROP,
  WORDMARK_SLICES,
} from "../../../packages/humanity-shared/src/card-looks/card-layout.ts";

const ASSETS = fileURLToPath(new URL("../../../packages/humanity-shared/src/card-looks/assets/", import.meta.url));
const OUT = fileURLToPath(new URL("../../humanity-worker/public/pocket/", import.meta.url));
const DENSITY = 3;
/** `BgSurfaceMain` in the default theme: the flat card's ink is that token, so its images are too. */
const INK = "#0B0C0F";
const LINE = "#FFFFFF";
/** `FgPrimary` in the default theme: the light prints. */
const LIGHT = "#F4F4F5";
/** The sheen's centre, down the card, at rest: the light's idle drift lifts it a little off the middle. */
const SHEEN_CENTRE = 0.5 - 0.04 * 0.3;
/** The shade's and the sheen's size in pixels, the narrowest card's at half a pixel per dp: the host stretches them over the card. */
const RAMP = { width: CARD_MIN_WIDTH / 2, height: CARD_HEIGHT / 2 };

const pathsOf = (file: string) =>
  [...readFileSync(`${ASSETS}${file}`, "utf8").matchAll(/\sd="([^"]+)"/g)].map((match) => match[1] ?? "");

/** How each shape is painted: filled, or traced in a line `line` dp wide (`square`: square caps and mitred joins). */
type Paint = { fill: string } | { stroke: string; line: number; square?: boolean };

function paint(style: Paint, scale: number): string {
  if ("fill" in style) return `fill="${style.fill}"`;
  const caps = style.square ? ` stroke-linecap="square" stroke-linejoin="miter"` : "";
  return `fill="none" stroke="${style.stroke}" stroke-width="${style.line / scale}"${caps}`;
}

/** An image `width` x `height` dp of `paths`, moved by `x`, `y` and scaled by `scale`. */
async function render(
  name: string,
  { width, height }: { readonly width: number; readonly height: number },
  paths: string[],
  { x, y, scale }: { x: number; y: number; scale: number },
  style: Paint,
): Promise<void> {
  const shapes = paths.map((d) => `<path d="${d}" ${paint(style, scale)}/>`).join("");
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width * DENSITY}" height="${height * DENSITY}" viewBox="0 0 ${width} ${height}">` +
    `<g transform="translate(${x} ${y}) scale(${scale})">${shapes}</g></svg>`;
  mkdirSync(dirname(`${OUT}${name}`), { recursive: true });
  await sharp(Buffer.from(svg)).png({ compressionLevel: 9, palette: false }).toFile(`${OUT}${name}`);
  console.log(`wrote ${name}`);
}

/** An image of `colour` whose opacity at each point, `u` and `v` from 0 to 1 across the card, is `alpha(u, v)`. */
async function ramp(name: string, colour: string, alpha: (u: number, v: number) => number): Promise<void> {
  const [r, g, b] = [1, 3, 5].map((at) => Number.parseInt(colour.slice(at, at + 2), 16));
  const { width, height } = RAMP;
  const pixels = Buffer.alloc(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const a = Math.min(1, Math.max(0, alpha((x + 0.5) / width, (y + 0.5) / height)));
      pixels.set([r ?? 0, g ?? 0, b ?? 0, Math.round(a * 255)], (y * width + x) * 4);
    }
  }
  await sharp(pixels, { raw: { width, height, channels: 4 } }).png({ compressionLevel: 9, palette: false }).toFile(`${OUT}${name}`);
  console.log(`wrote ${name}`);
}

/** `card-body.glsl`'s gradient from `tint` to `tint2`: `smoothstep(0, 1, 0.8 v + 0.2 u)`. */
function shade(u: number, v: number): number {
  const t = Math.min(1, Math.max(0, v * 0.8 + u * 0.2));
  return t * t * (3 - 2 * t);
}

/** `card-body.glsl`'s sheen with the phone at rest: a band across `(0.62, -0.78)`, in card heights. */
function sheen(u: number, v: number): number {
  const aspect = RAMP.width / RAMP.height;
  const [dx, dy] = [0.62, -0.78].map((d) => d / Math.hypot(0.62, 0.78)) as [number, number];
  const across = (u * aspect - aspect * 0.45) * dx + (v - SHEEN_CENTRE) * dy;
  return Math.exp((-across * across) / 0.07);
}

const mark = pathsOf("polkadot-mark.svg");
const qr = pathsOf("qr-code.svg");
const wordmark = pathsOf("wordmark-dark.svg");

const markBox = { width: MARK.width, height: MARK.height };
const markAt = { x: 0, y: 0, scale: MARK.scale };
const qrBox = { width: QR_BOX.size, height: QR_BOX.size };
const qrAt = { x: 0, y: 0, scale: QR_BOX.size / 24 };
// The wordmark's box starts `WORDMARK.left` left of the card; the crop starts
// at the card's left edge, just above the wordmark's top.
const wordmarkAt = { x: WORDMARK.left, y: WORDMARK.top - WORDMARK_CROP.top, scale: WORDMARK.height / 90.5553 };

await render("mark.png", markBox, mark, markAt, { fill: INK });
// The glyph is a 2-unit stroke icon, squared, as the canvas draws it.
await render("qr.png", qrBox, qr, qrAt, { stroke: INK, line: 2 * (QR_BOX.size / 24), square: true });
await render("wordmark.png", WORDMARK_CROP, wordmark, wordmarkAt, { fill: INK });

await render("mark-light.png", markBox, mark, markAt, { fill: LIGHT });
await render("qr-light.png", qrBox, qr, qrAt, { stroke: LIGHT, line: 2 * (QR_BOX.size / 24), square: true });
await ramp("shade.png", INK, shade);
await ramp("sheen.png", LIGHT, sheen);

await render("blueprint-mark.png", markBox, mark, markAt, { stroke: LINE, line: 1 });
await render("blueprint-qr.png", qrBox, qr, qrAt, { stroke: LINE, line: 1, square: true });
await render("blueprint-wordmark.png", WORDMARK_CROP, wordmark, wordmarkAt, { stroke: LINE, line: 1 });

// The rest of the wordmark, past the crop, a slice at a time (`WORDMARK_SLICES`).
for (const slice of WORDMARK_SLICES) {
  const at = { ...wordmarkAt, x: wordmarkAt.x - slice.start };
  await render(`wordmark-slices/${slice.file}`, slice, wordmark, at, { fill: INK });
  await render(`blueprint-wordmark-slices/${slice.file}`, slice, wordmark, at, { stroke: LINE, line: 1 });
}
