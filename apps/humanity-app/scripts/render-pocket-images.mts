// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Renders the images the Pocket card draws, on all three of its faces, from the
 * brand SVGs in `packages/humanity-shared/src/card-looks/assets/`, at the spots
 * `card-looks/card-layout.ts` gives them.
 *
 * A face can draw no curve of its own and a material reads no SVG, so the mark,
 * the QR glyph and the wordmark reach a face as PNGs in the worker archive
 * (`public/pocket/`). They are drawn from the same SVGs and the same layout, so
 * all three cards put each part in the same place:
 *
 * - `mark.png`, `qr.png`, `wordmark.png` and `wordmark-slices/`: the flat
 *   card's, filled in the ground's near-black; the face sets each one's
 *   strength with opacity. `mark-light.png` and `qr-light.png` are the same
 *   in `FgPrimary`'s near-white, for the ink a dark metal lays lighter than
 *   itself (`card-looks/flat.ts`).
 * - `shade.png`: the flat card's body gradient, the ground's near-black
 *   fading in from the top as the body material's `tint` turns to `tint2`
 *   (`bodyGradientAt`), stretched over the card.
 * - `sheen.png`: the body's broad sheen at rest, a soft diagonal band of
 *   `FgPrimary`'s near-white where `card-body.glsl` lays it (`bodySheenAt`),
 *   stretched over the card.
 * - `blueprint-mark.png`, `blueprint-qr.png`, `blueprint-wordmark.png` and
 *   `blueprint-wordmark-slices/`: the blueprint's, the same shapes traced in
 *   a 1dp white line.
 *
 * - `masks/`: the materials card's, white on black, one file per entry of
 *   `MASKS` (`card-looks/layers.ts`, which says what each holds). The app's own
 *   card draws from these files too. They are opaque RGB, never greyscale or
 *   with a transparent ground, so no host's decoder converts them.
 *
 * Each is rendered at 3x, but the blurred `masks/relief.png`, where 2x loses
 * nothing. Re-run after editing an SVG, the layout, an overlay's shape
 * (`card-looks/designs.ts`) or the body material's field
 * (`card-looks/material-constants.ts`):
 *
 *   npm run humanity:pocket:images
 */
import { mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";

import sharp from "sharp";

import {
  ART_WIDTH,
  CARD_HEIGHT,
  CARD_MIN_WIDTH,
  CARD_PHONE_MAX_WIDTH,
  MARK,
  QR_BOX,
  WORDMARK,
  WORDMARK_CROP,
  WORDMARK_FADE,
  WORDMARK_SLICES,
} from "../../../packages/humanity-shared/src/card-looks/card-layout.ts";
import { CAUTION_TAB, SUSPENDED_PUNCH } from "../../../packages/humanity-shared/src/card-looks/designs.ts";
import { DARK_THEME } from "../../../packages/humanity-shared/src/card-looks/flat.ts";
import { MASKS, type MaskName } from "../../../packages/humanity-shared/src/card-looks/layers.ts";
import { bodyGradientAt, bodySheenAt } from "../../../packages/humanity-shared/src/card-looks/material-constants.ts";

const ASSETS = fileURLToPath(new URL("../../../packages/humanity-shared/src/card-looks/assets/", import.meta.url));
const OUT = fileURLToPath(new URL("../../humanity-worker/public/pocket/", import.meta.url));
const DENSITY = 3;
/** `BgSurfaceMain` in the default theme: the flat card's ink is that token, so its images are too. */
const INK = DARK_THEME.BgSurfaceMain;
const LINE = "#FFFFFF";
/** `FgPrimary` in the default theme: the light prints. */
const LIGHT = DARK_THEME.FgPrimary;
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

/** `card-body.glsl`'s gradient from `tint` to `tint2` (`BODY_FIELD.gradient`). */
const shade = bodyGradientAt;

/** `card-body.glsl`'s sheen with the phone at rest, on the narrowest card (`BODY_FIELD.sheen`). */
const sheen = (u: number, v: number) => bodySheenAt(u, v, RAMP.width / RAMP.height);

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

/** Drawn round a mask and cut off again, in dp: a blur fades out at the edge of what it is drawn on. */
const BLEED = 4;

/** Writes a material's mask: `shapes`, in dp from its box's corner, white on black unless they say otherwise. */
async function mask(name: MaskName, shapes: string, density = DENSITY): Promise<void> {
  const [, , width, height] = MASKS[name].box;
  const [drawnWidth, drawnHeight] = [width + 2 * BLEED, height + 2 * BLEED];
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${drawnWidth * density}" height="${drawnHeight * density}" ` +
    `viewBox="${-BLEED} ${-BLEED} ${drawnWidth} ${drawnHeight}">` +
    `<rect x="${-BLEED}" y="${-BLEED}" width="100%" height="100%" fill="#000"/>${shapes}</svg>`;
  const file = MASKS[name].file.replace("pocket/", "");
  mkdirSync(dirname(`${OUT}${file}`), { recursive: true });
  await sharp(Buffer.from(svg))
    .flatten({ background: "#000" })
    .extract({ left: BLEED * density, top: BLEED * density, width: width * density, height: height * density })
    .toColourspace("srgb")
    .png({ compressionLevel: 9, palette: false })
    .toFile(`${OUT}${file}`);
  console.log(`wrote ${file}`);
}

const shapesOf = (paths: string[], { x, y, scale }: { x: number; y: number; scale: number }, style: Paint) =>
  `<g transform="translate(${x} ${y}) scale(${scale})">${paths.map((d) => `<path d="${d}" ${paint(style, scale)}/>`).join("")}</g>`;

/**
 * The wordmark `top` dp down, fading out past the widest phone's card and gone
 * short of the image's right edge: a card wider than the image reads that edge
 * again past it, and a letter there would draw as a streak.
 */
function wordmarkMask(top: number, blur: number): string {
  const end = CARD_PHONE_MAX_WIDTH + WORDMARK_FADE;
  const letters = shapesOf(wordmark, { x: WORDMARK.left, y: WORDMARK.top - top, scale: WORDMARK.height / 90.5553 }, { fill: LINE });
  return (
    `<defs><linearGradient id="fade" gradientUnits="userSpaceOnUse" x1="${CARD_PHONE_MAX_WIDTH}" x2="${end}" y1="0" y2="0">` +
    `<stop offset="0" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000"/></linearGradient>` +
    `<filter id="blur" filterUnits="userSpaceOnUse" x="-100" y="-10" width="700" height="300" color-interpolation-filters="sRGB">` +
    `<feGaussianBlur stdDeviation="${blur}"/></filter></defs>` +
    (blur > 0 ? `<g filter="url(#blur)">${letters}</g>` : letters) +
    `<rect x="${CARD_PHONE_MAX_WIDTH}" width="${WORDMARK_FADE}" height="${CARD_HEIGHT}" fill="url(#fade)"/>` +
    `<rect x="${end}" width="${ART_WIDTH - end + 1}" height="${CARD_HEIGHT}" fill="#000"/>`
  );
}

/** Three masks in one image: shapes added up, each drawn in its own channel's colour. */
const channels = (red: string, green: string, blue: string) =>
  [
    ["#F00", red],
    ["#0F0", green],
    ["#00F", blue],
  ]
    .map(([colour, shapes]) => `<g fill="${colour}" stroke="none" style="mix-blend-mode:screen">${shapes!.replaceAll("INK", colour!)}</g>`)
    .join("");

/** Caution's tab: the die-cut shape, the printed field with the "!" in it, the "!". */
function tabMask(): string {
  const { box, shape, field, glyph } = CAUTION_TAB;
  const rounded = (part: { x: number; y: number; width: number; height: number; radius: number }) =>
    `<rect x="${box.x + part.x}" y="${part.y - box.y}" width="${part.width}" height="${part.height}" rx="${part.radius}"/>`;
  const [x, y, r] = [box.x + glyph.x, glyph.y - box.y, glyph.size];
  const bang =
    `<rect x="${x - r * 0.16}" y="${y - r * 0.62}" width="${r * 0.32}" height="${r * 0.8}" rx="${r * 0.16}"/>` +
    `<circle cx="${x}" cy="${y + r * 0.5}" r="${r * 0.18}"/>`;
  return channels(rounded(shape), rounded(field) + bang, bang);
}

/** Suspended's punch: the lit rims, the shaded rim, the hole and the cut corner. */
function punchMask(): string {
  const { box, hole, cut, rim, shade } = SUSPENDED_PUNCH;
  const [hx, hy, ring] = [box.x + hole.x, hole.y - box.y, hole.radius + 0.6];
  const [cornerX, bottom, right, cornerY] = [box.x - cut, CARD_HEIGHT - box.y, box.x, CARD_HEIGHT - cut - box.y];
  /** The ring from one angle to another, clockwise, in half turns. */
  const arc = (from: number, to: number, width: number) => {
    const at = (turn: number) => `${hx + ring * Math.cos(turn * Math.PI)} ${hy + ring * Math.sin(turn * Math.PI)}`;
    return `<path d="M${at(from)}A${ring} ${ring} 0 0 1 ${at(to)}" fill="none" stroke="INK" stroke-width="${width}"/>`;
  };
  return channels(
    arc(0.15, 0.85, rim.width) +
      `<path d="M${cornerX - 1.2} ${bottom}L${right} ${cornerY - 1.2}" fill="none" stroke="INK" stroke-width="${rim.width}"/>`,
    arc(1.15, 1.85, shade.width),
    `<circle cx="${hx}" cy="${hy}" r="${hole.radius}"/>` +
      `<path d="M${cornerX} ${bottom}L${right} ${cornerY}H${right + 20}V${bottom + 20}H${cornerX}Z"/>`,
  );
}

/** The relief's blur, in dp, so the body's light rounds the letters' edges. */
const RELIEF_BLUR = 0.8;
const maskMargin = MARK.left - MASKS.mark.box[0];
const qrMargin = QR_BOX.top - MASKS.qr.box[1];

await mask("relief", wordmarkMask(0, RELIEF_BLUR), 2);
await mask("print", wordmarkMask(MASKS.print.box[1], 0));
await mask("none", "");
await mask("mark", shapesOf(mark, { ...markAt, x: maskMargin, y: maskMargin }, { fill: LINE }));
await mask(
  "qr",
  shapesOf(qr, { ...qrAt, x: qrMargin, y: qrMargin }, { stroke: LINE, line: 2 * (QR_BOX.size / 24), square: true }),
);
await mask("tab", tabMask());
await mask("punch", punchMask());
