// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * The masks a look's materials read (`CardArt` in `layers.ts`), drawn on a 2D
 * canvas: an `OffscreenCanvas` where there is one (the worker, and any recent
 * browser), a DOM canvas otherwise.
 *
 * Materials read images, not renderer nodes, so what the card shows (the name
 * and status, the Polkadot mark, the wordmark, the QR glyph, an overlay) is
 * drawn here as white-on-black masks, one per colour channel, every part where
 * `card-layout.ts` puts it. Drawing them, rather than as Text and Image
 * nodes, also keeps the mark and the wordmark at their real proportions. The
 * name and status are set in Inter (`assets/inter-*.woff2`, Latin-1), the font
 * the phone draws the flat card's text in, so both cards share one face; a
 * name outside Latin-1 falls back to the platform's font per glyph.
 *
 * A host takes an inline image of at most 64 KiB, so a mask that comes out
 * larger is drawn again at a lower scale (`HOST_ART`). The app's own card has
 * no such limit and draws its masks at full scale.
 */
import { CARD_SVGS } from "@humanity/shared/card-looks/assets.ts";
import { CAUTION_TAB, INK, SUSPENDED_PUNCH } from "@humanity/shared/card-looks/designs.ts";
import { OVERLAY_BOX, type CardArt, type PngHex } from "@humanity/shared/card-looks/layers.ts";
import type { CardLook } from "@humanity/shared/card-looks/look.ts";
import {
  ART_WIDTH,
  CARD_HEIGHT,
  CARD_PHONE_MAX_WIDTH,
  MARK,
  NAME,
  NAME_ROOM,
  QR_BOX,
  STATUS,
  WORDMARK,
  WORDMARK_FADE,
} from "@humanity/shared/card-looks/card-layout.ts";

import interRegular from "./assets/inter-400.woff2?inline";
import interMedium from "./assets/inter-500.woff2?inline";

/** What the art of a card is drawn from. */
export interface ArtInput {
  /** The DotNS username, or a shortened address. */
  name: string;
  look: CardLook;
}

/** The host's limit is 64 KiB; a little under it leaves room for the encoder's variance. */
export const MAX_PNG_BYTES = 62 * 1024;

/** How the art is drawn: at the first scale (pixels per dp) whose masks fit `maxBytes`. */
export interface ArtLimits {
  readonly scales: readonly number[];
  readonly maxBytes: number;
}

/**
 * The host's: a Pocket card's masks are inline images of at most 64 KiB, so
 * one that comes out larger is drawn again at a lower scale.
 */
export const HOST_ART: ArtLimits = { scales: [2, 1.75, 1.5], maxBytes: MAX_PNG_BYTES };
/** The wordmark's relief is blurred this many dp, so the body's light rounds its edges. */
const RELIEF_BLUR = 0.8;

const FONT_FAMILY = "Humanity Inter";
const FONT = `"${FONT_FAMILY}", sans-serif`;

type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
type Canvas = HTMLCanvasElement | OffscreenCanvas;
type Draw = (ctx: Ctx) => void;

let fontLoad: Promise<boolean> | null = null;
/**
 * Loads the card's fonts once into the context's font set (the worker's
 * `self.fonts`, a page's `document.fonts`). False where it cannot: the art
 * then draws in the platform's sans-serif.
 */
export function loadCardFonts(): Promise<boolean> {
  fontLoad ??= (async () => {
    const fonts = (globalThis as { fonts?: FontFaceSet }).fonts ?? globalThis.document?.fonts;
    if (fonts === undefined || typeof FontFace === "undefined") return false;
    const faces = await Promise.all(
      (
        [
          [interRegular, "400"],
          [interMedium, "500"],
        ] as const
      ).map(([dataUrl, weight]) => new FontFace(FONT_FAMILY, bytesOf(dataUrl), { weight }).load()),
    );
    for (const face of faces) fonts.add(face);
    return true;
  })().catch(() => false);
  return fontLoad;
}

function bytesOf(dataUrl: string): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(atob(dataUrl.slice(dataUrl.indexOf(",") + 1)), (char) => char.charCodeAt(0));
}

function canvasOf(width: number, height: number): Canvas {
  if (typeof OffscreenCanvas !== "undefined") return new OffscreenCanvas(width, height);
  const canvas = globalThis.document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

/** A canvas `widthDp` x `heightDp` at `scale`, black, with white paint ready. */
function blank(widthDp: number, heightDp: number, scale: number): [Canvas, Ctx] {
  const canvas = canvasOf(Math.round(widthDp * scale), Math.round(heightDp * scale));
  const ctx = canvas.getContext("2d") as Ctx | null;
  if (ctx === null) throw new Error("no 2d context");
  ctx.scale(scale, scale);
  ctx.fillStyle = "#000";
  ctx.fillRect(0, 0, widthDp, heightDp);
  ctx.fillStyle = "#fff";
  ctx.strokeStyle = "#fff";
  return [canvas, ctx];
}

async function pngOf(canvas: Canvas): Promise<Uint8Array> {
  const blob =
    "convertToBlob" in canvas
      ? await canvas.convertToBlob({ type: "image/png" })
      : await new Promise<Blob>((resolve, reject) =>
          canvas.toBlob((made) => (made === null ? reject(new Error("no png")) : resolve(made)), "image/png"),
        );
  return new Uint8Array(await blob.arrayBuffer());
}

function hexOf(bytes: Uint8Array): PngHex {
  let hex = "0x";
  for (const byte of bytes) hex += byte.toString(16).padStart(2, "0");
  return hex as PngHex;
}

/** A channel's drawing, and how much to blur it. */
interface Channel {
  draw: Draw;
  blur?: number;
}

/**
 * Draws up to three masks into one PNG, in red, green and blue, as hex. Each
 * is drawn on its own canvas and its brightness copied into its channel.
 */
async function maskPng(
  widthDp: number,
  heightDp: number,
  channels: readonly (Channel | null)[],
  limits: ArtLimits,
): Promise<PngHex> {
  for (const scale of limits.scales) {
    const drawn = channels.map((channel) => {
      if (channel === null) return null;
      const [canvas, ctx] = blank(widthDp, heightDp, scale);
      if ((channel.blur ?? 0) > 0) ctx.filter = `blur(${(channel.blur ?? 0) * scale}px)`;
      channel.draw(ctx);
      return ctx.getImageData(0, 0, canvas.width, canvas.height).data;
    });
    const [out, ctx] = blank(widthDp, heightDp, scale);
    const image = ctx.getImageData(0, 0, out.width, out.height);
    for (let p = 0; p < image.data.length; p += 4) {
      image.data[p] = drawn[0]?.[p] ?? 0;
      image.data[p + 1] = drawn[1]?.[p] ?? 0;
      image.data[p + 2] = drawn[2]?.[p] ?? 0;
      image.data[p + 3] = 255;
    }
    ctx.putImageData(image, 0, 0);
    const bytes = await pngOf(out);
    if (bytes.length <= limits.maxBytes) return hexOf(bytes);
  }
  throw new Error(`card art does not fit in ${limits.maxBytes} bytes`);
}

const pathsOf = (svg: string): Path2D[] => [...svg.matchAll(/\sd="([^"]+)"/g)].map((match) => new Path2D(match[1]));

/** Built on first use: `Path2D` is a canvas type, and a context without one draws no art. */
let shapes: { mark: Path2D[]; wordmark: Path2D[]; qr: Path2D[] } | null = null;
const shapesOf = () =>
  (shapes ??= { mark: pathsOf(CARD_SVGS.mark), wordmark: pathsOf(CARD_SVGS.wordmark), qr: pathsOf(CARD_SVGS.qr) });

/** The mark at 44dp, in the top-left corner. */
const mark: Draw = (ctx) => {
  ctx.save();
  ctx.translate(MARK.left, MARK.top);
  ctx.scale(MARK.scale, MARK.scale);
  shapesOf().mark.forEach((path) => ctx.fill(path));
  ctx.restore();
};

/** `text`, cut short with an ellipsis where it would run past `room` dp. */
function fit(ctx: Ctx, text: string, room: number): string {
  if (ctx.measureText(text).width <= room) return text;
  let cut = text;
  while (cut.length > 1 && ctx.measureText(`${cut}\u2026`).width > room) cut = cut.slice(0, -1);
  return `${cut}\u2026`;
}

/** The name beside the mark, and the status line under it a shade lighter, in capitals. */
const words =
  (name: string, status: string | null): Draw =>
  (ctx) => {
    ctx.font = `500 ${NAME.size}px ${FONT}`;
    ctx.letterSpacing = `${NAME.tracking}px`;
    ctx.fillText(fit(ctx, name, NAME_ROOM), NAME.left, NAME.baseline);
    if (status === null) return;
    ctx.font = `400 ${STATUS.size}px ${FONT}`;
    ctx.letterSpacing = `${STATUS.tracking}px`;
    ctx.fillStyle = `rgba(255,255,255,${INK.status})`;
    ctx.fillText(status.toUpperCase(), STATUS.left, STATUS.baseline);
  };

/**
 * The wordmark, large, bleeding off the bottom and both sides. Past the
 * widest phone's card it fades out over `WORDMARK_FADE`, and it is gone short
 * of the art's right edge: a card wider than the art reads that edge again
 * past it, and a letter there would draw as a streak.
 */
const wordmark: Draw = (ctx) => {
  const scale = WORDMARK.height / 90.5553;
  const fadeEnd = CARD_PHONE_MAX_WIDTH + WORDMARK_FADE;
  ctx.save();
  ctx.translate(WORDMARK.left, WORDMARK.top);
  ctx.scale(scale, scale);
  shapesOf().wordmark.forEach((path) => ctx.fill(path));
  ctx.restore();
  ctx.save();
  const fade = ctx.createLinearGradient(CARD_PHONE_MAX_WIDTH, 0, fadeEnd, 0);
  fade.addColorStop(0, "rgba(0, 0, 0, 0)");
  fade.addColorStop(1, "#000");
  ctx.fillStyle = fade;
  ctx.fillRect(CARD_PHONE_MAX_WIDTH, 0, WORDMARK_FADE, CARD_HEIGHT);
  ctx.fillStyle = "#000";
  ctx.fillRect(fadeEnd, 0, ART_WIDTH - fadeEnd + 1, CARD_HEIGHT);
  ctx.restore();
};

/** The QR glyph, a 24-unit icon stroked 2 units wide, with square caps and mitred joins. */
const qr: Draw = (ctx) => {
  ctx.save();
  ctx.scale(QR_BOX.size / 24, QR_BOX.size / 24);
  ctx.lineWidth = 2;
  ctx.lineCap = "square";
  ctx.lineJoin = "miter";
  shapesOf().qr.forEach((path) => ctx.stroke(path));
  ctx.restore();
};

/** A path drawn in the overlay's box: `x` from the card's right edge, moved into the mask. */
const inBox = (box: { x: number; y: number }) => (x: number, y: number) => [box.x + x, y - box.y] as const;

/** Caution's tab, in three masks: the die-cut shape, the printed field, the "!". */
function tabMasks(): Channel[] {
  const at = inBox(OVERLAY_BOX.caution);
  const rounded = (ctx: Ctx, part: { x: number; y: number; width: number; height: number; radius: number }) => {
    const [x, y] = at(part.x, part.y);
    ctx.beginPath();
    ctx.roundRect(x, y, part.width, part.height, part.radius);
    ctx.fill();
  };
  const { glyph } = CAUTION_TAB;
  const bang: Draw = (ctx) => {
    const [x, y] = at(glyph.x, glyph.y);
    const r = glyph.size;
    ctx.beginPath();
    ctx.roundRect(x - r * 0.16, y - r * 0.62, r * 0.32, r * 0.8, r * 0.16);
    ctx.arc(x, y + r * 0.5, r * 0.18, 0, Math.PI * 2);
    ctx.fill();
  };
  return [
    { draw: (ctx) => rounded(ctx, CAUTION_TAB.shape) },
    {
      draw: (ctx) => {
        rounded(ctx, CAUTION_TAB.field);
        bang(ctx);
      },
    },
    { draw: bang },
  ];
}

/** Suspended's punch, in three masks: the lit rims, the shaded rim, the hole and the cut corner. */
function punchMasks(): Channel[] {
  const at = inBox(OVERLAY_BOX.suspended);
  const { hole, cut, rim, shade } = SUSPENDED_PUNCH;
  const [hx, hy] = at(hole.x, hole.y);
  const [cornerX, bottom] = at(-cut, CARD_HEIGHT);
  const [right, cornerY] = at(0, CARD_HEIGHT - cut);
  return [
    {
      draw: (ctx) => {
        ctx.lineWidth = rim.width;
        ctx.beginPath();
        ctx.arc(hx, hy, hole.radius + 0.6, 0.15 * Math.PI, 0.85 * Math.PI);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(cornerX - 1.2, bottom);
        ctx.lineTo(right, cornerY - 1.2);
        ctx.stroke();
      },
    },
    {
      draw: (ctx) => {
        ctx.lineWidth = shade.width;
        ctx.beginPath();
        ctx.arc(hx, hy, hole.radius + 0.6, 1.15 * Math.PI, 1.85 * Math.PI);
        ctx.stroke();
      },
    },
    {
      draw: (ctx) => {
        ctx.beginPath();
        ctx.arc(hx, hy, hole.radius, 0, Math.PI * 2);
        ctx.fill();
        ctx.beginPath();
        ctx.moveTo(cornerX, bottom);
        ctx.lineTo(right, cornerY);
        ctx.lineTo(right + 20, cornerY);
        ctx.lineTo(right + 20, bottom + 20);
        ctx.lineTo(cornerX, bottom + 20);
        ctx.closePath();
        ctx.fill();
      },
    },
  ];
}

/** The wordmark's channel for a look: a member's relief, a candidate's print, or none. */
function wordmarkChannel(look: CardLook): Channel | null {
  if (look.stage === "device") return null;
  if (look.stage === "candidate") return { draw: wordmark };
  return { draw: wordmark, blur: RELIEF_BLUR };
}

/** Everything the art of `input` depends on: equal keys draw equal art. */
export function artKey({ name, look }: ArtInput): string {
  return JSON.stringify([name, look.status, look.stage, look.overlay]);
}

/**
 * Draws the masks for `input`, within `limits` (the host's by default: a
 * renderer of our own, the app's, takes them at full scale and any size).
 * Rejects where there is no canvas or a mask does not fit; call
 * `loadCardFonts` first for the card's type.
 */
export async function drawCardArt({ name, look }: ArtInput, limits: ArtLimits = HOST_ART): Promise<CardArt> {
  const overlay =
    look.overlay === "none"
      ? null
      : look.overlay === "caution"
        ? maskPng(OVERLAY_BOX.caution.width, OVERLAY_BOX.caution.height, tabMasks(), limits)
        : maskPng(OVERLAY_BOX.suspended.width, OVERLAY_BOX.suspended.height, punchMasks(), limits);
  const [art, glyph, over] = await Promise.all([
    maskPng(ART_WIDTH, CARD_HEIGHT, [{ draw: words(name, look.status) }, wordmarkChannel(look), { draw: mark }], limits),
    maskPng(QR_BOX.size, QR_BOX.size, [{ draw: qr }], limits),
    overlay,
  ]);
  return over === null ? { art, qr: glyph } : { art, qr: glyph, overlay: over };
}
