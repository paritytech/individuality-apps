// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * The card's art as mask images, for the materials stack in
 * `@humanity/shared/pocket/card-designs.ts`.
 *
 * Materials read images, not renderer nodes, so the worker draws what the
 * card shows (the name and status in Geist, the Polkadot mark, the wordmark,
 * the QR glyph, a candidate's stripe) with a canvas, one mask per colour
 * channel, and hands the PNGs to the stack inline. Drawing it here, rather
 * than as faces' Text and Image nodes, is also what lets the card use the
 * brand's own type and mark at their real proportions.
 *
 * A host's inline image is at most 64 KiB, so a mask that comes out larger is
 * drawn again at a lower scale. Anything that fails (no canvas, no font)
 * answers null, and the card is drawn plain.
 */
import {
  ART_WIDTH,
  CARD_HEIGHT,
  QR_BOX,
  STRIPE_BOX,
  hasCardDesign,
  type CardArt,
} from "@humanity/shared/pocket/card-designs.ts";
import { faceStatusLabel, type PocketFace } from "@humanity/shared/pocket/humanity-face.ts";
import { progressShare, segmentFills } from "@humanity/shared/card/progress-stripe.ts";
import { loggerFor } from "@humanity/shared/logging/logger.ts";

import geistMedium from "../assets/fonts/Geist-Medium.woff2?inline";
import markSvg from "../assets/pocket/polkadot-mark.svg?raw";
import qrSvg from "../assets/pocket/qr-code.svg?raw";
import wordmarkSvg from "../assets/pocket/wordmark-dark.svg?raw";

const logger = loggerFor("worker", "card-art");

/** The host's limit is 64 KiB; a little under it leaves room for the encoder's variance. */
const MAX_PNG_BYTES = 62 * 1024;
/** Pixels per dp, tried in order until the art fits. */
const SCALES = [2, 1.75, 1.5] as const;
/** The stripe's own canvas, in dp, stretched to the card by the material. */
const STRIPE_WIDTH = 298;
const STRIPE_GAP = 4;
/** An unlit segment, as a share of the ink. */
const UNLIT = 0.22;

type Ctx = OffscreenCanvasRenderingContext2D;
type Draw = (ctx: Ctx) => void;

const paths = (svg: string): Path2D[] => [...svg.matchAll(/\sd="([^"]+)"/g)].map((match) => new Path2D(match[1]));

let fontLoad: Promise<void> | null = null;

function loadFont(): Promise<void> {
  fontLoad ??= (async () => {
    const face = new FontFace("Geist", `url(${geistMedium})`, { weight: "500" });
    await face.load();
    // lib.dom types FontFaceSet without its set-like methods, which every browser has.
    (document.fonts as FontFaceSet & { add(font: FontFace): void }).add(face);
  })();
  return fontLoad;
}

function blank(widthDp: number, heightDp: number, scale: number): [OffscreenCanvas, Ctx] {
  const canvas = new OffscreenCanvas(Math.round(widthDp * scale), Math.round(heightDp * scale));
  const ctx = canvas.getContext("2d");
  if (ctx === null) throw new Error("no 2d context");
  ctx.scale(scale, scale);
  ctx.fillStyle = "#000";
  ctx.fillRect(0, 0, widthDp, heightDp);
  ctx.fillStyle = "#fff";
  ctx.strokeStyle = "#fff";
  return [canvas, ctx];
}

/** Draws up to three masks into one PNG, red, green and blue, and returns it as hex. */
async function png(widthDp: number, heightDp: number, channels: readonly (Draw | null)[], blurGreen = 0): Promise<string> {
  for (const scale of SCALES) {
    const layers = channels.map((draw, index) => {
      if (draw === null) return null;
      const [canvas, ctx] = blank(widthDp, heightDp, scale);
      if (index === 1 && blurGreen > 0) ctx.filter = `blur(${blurGreen * scale}px)`;
      draw(ctx);
      return ctx.getImageData(0, 0, canvas.width, canvas.height).data;
    });
    const [out, ctx] = blank(widthDp, heightDp, scale);
    const image = ctx.getImageData(0, 0, out.width, out.height);
    for (let p = 0; p < image.data.length; p += 4) {
      image.data[p] = layers[0]?.[p] ?? 0;
      image.data[p + 1] = layers[1]?.[p] ?? 0;
      image.data[p + 2] = layers[2]?.[p] ?? 0;
      image.data[p + 3] = 255;
    }
    ctx.putImageData(image, 0, 0);
    const bytes = new Uint8Array(await (await out.convertToBlob({ type: "image/png" })).arrayBuffer());
    if (bytes.length <= MAX_PNG_BYTES) {
      let hex = "0x";
      for (const byte of bytes) hex += byte.toString(16).padStart(2, "0");
      return hex;
    }
    logger.info("card art {bytes} bytes at {scale}x, drawing smaller", { bytes: bytes.length, scale });
  }
  throw new Error("card art does not fit the host's inline image limit");
}

/** Built on first use: `Path2D` is a canvas type, and a host without one draws the card plain. */
let shapes: { mark: Path2D[]; wordmark: Path2D[]; qr: Path2D[] } | null = null;
const shapesOf = () => (shapes ??= { mark: paths(markSvg), wordmark: paths(wordmarkSvg), qr: paths(qrSvg) });

/** The mark at the Humanity card's 44dp, in the top-left corner. */
const mark: Draw = (ctx) => {
  ctx.save();
  ctx.translate(16, 14);
  ctx.scale(44 / 65, 44 / 65);
  shapesOf().mark.forEach((path) => ctx.fill(path));
  ctx.restore();
};

/**
 * Room for the name on the narrowest card (330dp): from beside the mark to
 * short of the QR glyph's box.
 */
const NAME_ROOM = 330 - 68 - QR_BOX.right - QR_BOX.size - 10;

/** `text`, cut short with an ellipsis where it would run past `room` dp. */
function fit(ctx: Ctx, text: string, room: number): string {
  if (ctx.measureText(text).width <= room) return text;
  let cut = text;
  while (cut.length > 1 && ctx.measureText(`${cut}\u2026`).width > room) cut = cut.slice(0, -1);
  return `${cut}\u2026`;
}

/** The name beside the mark, and the status word under it a shade lighter. */
const words =
  (face: PocketFace): Draw =>
  (ctx) => {
    ctx.font = "500 21px Geist";
    ctx.fillText(fit(ctx, face.name, NAME_ROOM), 68, 38);
    ctx.font = "500 10px Geist";
    ctx.letterSpacing = "1.6px";
    ctx.fillStyle = "rgba(255,255,255,0.7)";
    ctx.fillText(faceStatusLabel(face.state).toUpperCase(), 69, 56);
  };

/**
 * The wordmark, large, bleeding off the bottom and both sides. It stops short
 * of the art's right edge: a card wider than the art reads that edge again
 * past it, and a letter there would draw as a streak.
 */
const wordmark: Draw = (ctx) => {
  const scale = 118 / 90.5553;
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, ART_WIDTH - 8, CARD_HEIGHT);
  ctx.clip();
  ctx.translate(-30, CARD_HEIGHT - 100);
  ctx.scale(scale, scale);
  shapesOf().wordmark.forEach((path) => ctx.fill(path));
  ctx.restore();
};

const qr: Draw = (ctx) => {
  ctx.save();
  ctx.scale(QR_BOX.size / 24, QR_BOX.size / 24);
  ctx.lineWidth = 2;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  shapesOf().qr.forEach((path) => ctx.stroke(path));
  ctx.restore();
};

/** A candidate's ten segments: lit ones full, the last lit one partway, the rest faint. */
const stripe =
  (share: number): Draw =>
  (ctx) => {
    const fills = segmentFills(share);
    const width = (STRIPE_WIDTH - STRIPE_GAP * (fills.length - 1)) / fills.length;
    fills.forEach((fill, index) => {
      const x = index * (width + STRIPE_GAP);
      ctx.fillStyle = `rgba(255,255,255,${UNLIT})`;
      ctx.fillRect(x, 0, width, STRIPE_BOX.height);
      if (fill > 0) {
        ctx.fillStyle = "#fff";
        ctx.fillRect(x, 0, width * fill, STRIPE_BOX.height);
      }
    });
  };

/** The art a face needs, keyed by what it draws. */
function keyOf(face: PocketFace): string {
  const state = face.state;
  const share = state.kind === "candidate" ? progressShare(state.score, state.threshold) : null;
  return JSON.stringify([face.name, state.kind, share]);
}

export type CardArtSource = (face: PocketFace) => Promise<CardArt | null>;

/**
 * Draws the art for a face, or answers null when it has no design or the art
 * cannot be drawn. The last face's art is kept: a card redraws the same face
 * often, and drawing it takes a canvas round trip.
 */
export function createCardArt(): CardArtSource {
  let last: { key: string; art: Promise<CardArt | null> } | null = null;
  return (face) => {
    if (!hasCardDesign(face.state)) return Promise.resolve(null);
    if (typeof OffscreenCanvas === "undefined" || typeof FontFace === "undefined" || typeof Path2D === "undefined") {
      return Promise.resolve(null);
    }
    const key = keyOf(face);
    if (last?.key === key) return last.art;
    const state = face.state;
    const art = (async (): Promise<CardArt | null> => {
      await loadFont();
      const [main, glyph, bar] = await Promise.all([
        png(ART_WIDTH, CARD_HEIGHT, [words(face), wordmark, mark], 0.8),
        png(QR_BOX.size, QR_BOX.size, [qr]),
        state.kind === "candidate"
          ? png(STRIPE_WIDTH, STRIPE_BOX.height, [stripe(progressShare(state.score, state.threshold))])
          : Promise.resolve(undefined),
      ]);
      return bar === undefined ? { art: main, qr: glyph } : { art: main, qr: glyph, stripe: bar };
    })().catch((error: unknown) => {
      logger.warn("card art not drawn, the card stays plain: {error}", { error: String(error) });
      return null;
    });
    last = { key, art };
    return art;
  };
}
