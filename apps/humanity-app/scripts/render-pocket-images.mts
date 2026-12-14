// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Renders the images the flat Pocket card and its blueprint draw, from the
 * brand SVGs in `apps/humanity-worker/assets/pocket/`, at the spots
 * `card-layout.ts` gives them.
 *
 * A face can draw no curve of its own and the iOS host decodes no SVG, so the
 * mark, the QR glyph and the wordmark reach a face as PNGs in the worker
 * archive (`public/pocket/`). They are drawn from the same SVGs and the same
 * layout as the materials card's canvas art (`card-art.ts`), so all three
 * cards put each part in the same place:
 *
 * - `mark.png`, `qr.png`, `wordmark.png`: the flat card's, filled in the
 *   ground's near-black; the face sets each one's strength with opacity.
 * - `blueprint-mark.png`, `blueprint-qr.png`, `blueprint-wordmark.png`: the
 *   blueprint's, the same shapes traced in a 1dp white line.
 *
 * Each is rendered at 3x. Re-run after editing an SVG or the layout:
 *
 *   npm run humanity:pocket:images
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import sharp from "sharp";

import {
  MARK,
  QR_BOX,
  WORDMARK,
  WORDMARK_CROP,
} from "../../../packages/humanity-shared/src/pocket/card-layout.ts";

const ASSETS = fileURLToPath(new URL("../../humanity-worker/assets/pocket/", import.meta.url));
const OUT = fileURLToPath(new URL("../../humanity-worker/public/pocket/", import.meta.url));
const DENSITY = 3;
/** `BgSurfaceMain` in the default theme: the flat card's ink is that token, so its images are too. */
const INK = "#0B0C0F";
const LINE = "#FFFFFF";

const pathsOf = (file: string) =>
  [...readFileSync(`${ASSETS}${file}`, "utf8").matchAll(/\sd="([^"]+)"/g)].map((match) => match[1] ?? "");

/** How each shape is painted: filled, or traced in a line `line` dp wide. */
type Paint = { fill: string } | { stroke: string; line: number; round?: boolean };

function paint(style: Paint, scale: number): string {
  if ("fill" in style) return `fill="${style.fill}"`;
  const caps = style.round ? ` stroke-linecap="round" stroke-linejoin="round"` : "";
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
  await sharp(Buffer.from(svg)).png({ compressionLevel: 9, palette: false }).toFile(`${OUT}${name}`);
  console.log(`wrote ${name}`);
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

/**
 * The rightmost x a path reaches. The wordmark's paths use absolute commands
 * only (M, L, C, H, V, Z), so every x is the first of a pair, or an H's value.
 */
function rightEdge(d: string): number {
  let right = -Infinity;
  for (const [, command, args] of d.matchAll(/([MLCHVZ])([^MLCHVZ]*)/g)) {
    const numbers = (args?.match(/-?\d*\.?\d+(?:e-?\d+)?/g) ?? []).map(Number);
    if (command === "H") right = Math.max(right, ...numbers);
    else if (command !== "V") right = Math.max(right, ...numbers.filter((_, index) => index % 2 === 0));
  }
  return right;
}

// A card wider than the crop shows the crop's right edge, and a host draws an
// image no wider than its card and centred in it, so the image cannot bleed
// off the right the way the materials' art does. Only the letters that fit
// whole are drawn, so no card shows a letter cut short.
const wholeLetters = wordmark.filter(
  (d) => WORDMARK.left + rightEdge(d) * wordmarkAt.scale <= WORDMARK_CROP.width,
);

await render("mark.png", markBox, mark, markAt, { fill: INK });
// The glyph is a 2-unit stroke icon, as the canvas draws it.
await render("qr.png", qrBox, qr, qrAt, { stroke: INK, line: 2 * (QR_BOX.size / 24), round: true });
await render("wordmark.png", WORDMARK_CROP, wholeLetters, wordmarkAt, { fill: INK });

await render("blueprint-mark.png", markBox, mark, markAt, { stroke: LINE, line: 1 });
await render("blueprint-qr.png", qrBox, qr, qrAt, { stroke: LINE, line: 1, round: true });
await render("blueprint-wordmark.png", WORDMARK_CROP, wholeLetters, wordmarkAt, { stroke: LINE, line: 1 });
