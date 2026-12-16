// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * A look as a stack of materials, bottom first: what the Pocket card's
 * `Materials` node carries, and what `webgl.ts` draws in the app.
 *
 * One small function per aspect, each reading its own entry in `designs.ts`,
 * so an aspect can be swapped without touching the others: give `cardLayers`
 * a different `bodyLayer`, say, and nothing else moves. Each returns the
 * layers it adds (none where the look has no such aspect), in drawing order:
 *
 *   body, wordmark print, name and status, mark, QR glyph, progress line,
 *   clear coat, overlay
 *
 * A layer's arguments follow its material's `// @control` lines in order
 * (`materials.ts`); `tests/card-looks/layers.test.ts` checks every look's
 * stack against the files.
 *
 * The masks the layers read (`CardArt`) are drawn by `art.ts`, where there is
 * a canvas: this module only places them.
 */
import type { MaterialInstance, Parameter } from "@parity/truapi";

import { designOf, candidatePrint, CAUTION_TAB, INK, PROGRESS_LINE, SUSPENDED_PUNCH, TILT, type CardDesign } from "@humanity/shared/card-looks/designs.ts";
import type { CardLook } from "@humanity/shared/card-looks/look.ts";
import { CARD_MATERIALS } from "@humanity/shared/card-looks/materials.ts";
import { ART_WIDTH, CARD_HEIGHT, QR_BOX, STRIPE_BOX } from "@humanity/shared/card-looks/card-layout.ts";

/** A PNG as `0x`-prefixed hex, at most 64 KiB (the host's inline image limit). */
export type PngHex = `0x${string}`;

/**
 * The mask images a look's layers read, drawn by `art.ts`.
 *
 * - `art`: `ART_WIDTH` x `CARD_HEIGHT` dp from the card's top-left. Red is the
 *   name and status, green the wordmark (a member's relief, blurred; a
 *   candidate's print, sharp; nothing on a device card), blue the Polkadot
 *   mark. The dark silver's stipple is the body material's own, not art.
 * - `qr`: the QR glyph in red, `QR_BOX.size` dp square.
 * - `overlay`: Caution's tab or Suspended's punch, in `OVERLAY_BOX` (see there
 *   for the channels), only on a card that has one.
 */
export interface CardArt {
  art: PngHex;
  qr: PngHex;
  overlay?: PngHex;
}

/**
 * Where an overlay's mask sits, in dp, anchored to the card's right edge: `x`
 * is how far its left edge is from that edge, so it sits on the edge of a card
 * of any width.
 *
 * - `caution`: the tab. Red is the die-cut shape, green the printed field,
 *   blue the "!" (`materials/card-sticker.glsl`).
 * - `suspended`: the punch. Red is the lit rim, green the shaded rim, blue the
 *   hole and the cut corner, taken out of the card.
 */
export const OVERLAY_BOX = {
  caution: { x: 36, y: 54, width: 36, height: 52 },
  suspended: { x: 64, y: 98, width: 64, height: CARD_HEIGHT - 98 },
} as const;

/** IEEE 754 single-precision bit patterns, which is how a material takes numbers. */
function bits(value: number): number {
  return new Uint32Array(new Float32Array([value]).buffer)[0] ?? 0;
}

const float = (value: number): Parameter => ({ tag: "Float", value: bits(value) });
const vec4 = (values: readonly number[]): Parameter => ({ tag: "Vec4", value: values.map(bits) });

/** `#RRGGBB` as 0-1 channels. */
function rgb(hex: string): [number, number, number] {
  const byte = (at: number) => Number.parseInt(hex.slice(at, at + 2), 16) / 255;
  return [byte(1), byte(3), byte(5)];
}

const vec3 = (hex: string): Parameter => ({ tag: "Vec3", value: rgb(hex).map(bits) });
const tinted = ([colour, amount]: readonly [string, number]): Parameter => vec4([...rgb(colour), amount]);
const image = (hex: PngHex): Parameter => ({
  tag: "SamplerVec4",
  value: { tag: "Source", value: { tag: "Inline", value: hex } },
});
const tilt = (): Parameter[] =>
  [TILT.amount, TILT.rangeDegrees, TILT.restPitchDegrees, TILT.tail, TILT.drift].map(float);

const ANCHOR = { left: 0, right: 1, stretch: 2 } as const;
const WHOLE = [0, 0, ART_WIDTH, CARD_HEIGHT] as const;

interface Ink {
  image: PngHex;
  channel: 0 | 1 | 2;
  box: readonly [number, number, number, number];
  anchor: (typeof ANCHOR)[keyof typeof ANCHOR];
  colour: string;
  amount: number;
  grain: number;
  foil?: number;
  catch?: string | null;
  satin?: number;
  cut?: number;
}

/** One layer of `materials/card-ink.glsl`. */
function ink(layer: Ink): MaterialInstance {
  return {
    material: CARD_MATERIALS.ink.id,
    args: [
      image(layer.image),
      float(layer.channel),
      vec4(layer.box),
      float(layer.anchor),
      vec3(layer.colour),
      float(layer.amount),
      float(layer.grain),
      float(layer.foil ?? 0),
      layer.catch == null ? vec4([1, 1, 1, 0]) : tinted([layer.catch, 1]),
      float(layer.satin ?? 0),
      float(layer.cut ?? 0),
      float(CARD_HEIGHT),
      ...tilt(),
    ],
  };
}

/** The card itself, and a member's wordmark (`art`'s green) and stipple standing out of it. */
export function bodyLayer(design: CardDesign, art: CardArt): MaterialInstance[] {
  const { body } = design;
  return [
    {
      material: CARD_MATERIALS.body.id,
      args: [
        image(art.art),
        vec3(body.tint),
        vec3(body.tint2),
        tinted(body.sheen),
        float(body.arc),
        tinted(body.glow),
        float(body.film),
        float(body.frost),
        float(body.relief),
        float(design.stipple),
        float(ART_WIDTH),
        float(CARD_HEIGHT),
        ...tilt(),
      ],
    },
  ];
}

/** A candidate's wordmark, printed in the ink of their progress; nothing on any other card. */
export function wordmarkPrintLayer(look: CardLook, art: CardArt): MaterialInstance[] {
  if (look.stage !== "candidate") return [];
  const print = candidatePrint(look.progress ?? 0);
  return [ink({ image: art.art, channel: 1, box: WHOLE, anchor: ANCHOR.left, ...print })];
}

/** The name and the status line, in satin ink. */
export function nameLayer(design: CardDesign, art: CardArt): MaterialInstance[] {
  return [
    ink({ image: art.art, channel: 0, box: WHOLE, anchor: ANCHOR.left, colour: design.ink, ...INK.name, satin: INK.satin }),
  ];
}

/** The Polkadot mark: printed, or foil that catches the rank's colour. */
export function markLayer(design: CardDesign, art: CardArt): MaterialInstance[] {
  const { mark } = design;
  return [
    ink({
      image: art.art,
      channel: 2,
      box: WHOLE,
      anchor: ANCHOR.left,
      colour: mark.colour,
      amount: 1,
      grain: mark.foil ? 0 : 0.5,
      foil: mark.foil ? 1 : 0,
      catch: mark.foil ? mark.catch : null,
    }),
  ];
}

/** The QR glyph in the top-right corner, in satin ink. */
export function qrLayer(design: CardDesign, art: CardArt): MaterialInstance[] {
  return [
    ink({
      image: art.qr,
      channel: 0,
      box: [QR_BOX.right, QR_BOX.top, QR_BOX.size, QR_BOX.size],
      anchor: ANCHOR.right,
      colour: design.qr,
      ...INK.qr,
      satin: INK.satin,
    }),
  ];
}

/** A candidate's progress line, filled to their progress; nothing on any other card. */
export function progressLayer(look: CardLook): MaterialInstance[] {
  if (look.stage !== "candidate") return [];
  return [
    {
      material: CARD_MATERIALS.progress.id,
      args: [
        vec4([STRIPE_BOX.left, STRIPE_BOX.top, STRIPE_BOX.right, STRIPE_BOX.height]),
        float(Math.min(1, Math.max(0, look.progress ?? 0))),
        vec3(PROGRESS_LINE.colour),
        float(PROGRESS_LINE.depth),
        float(PROGRESS_LINE.sheen),
        float(CARD_HEIGHT),
        ...tilt(),
      ],
    },
  ];
}

/** The clear coat over everything under it. */
export function coatLayer(design: CardDesign): MaterialInstance[] {
  return [{ material: CARD_MATERIALS.coat.id, args: [float(design.coat), float(0.9), ...tilt()] }];
}

/** Box of an overlay's mask, as the materials take it: right inset, top, width, height. */
const overlayBox = ({ x, y, width, height }: { x: number; y: number; width: number; height: number }) =>
  [x - width, y, width, height] as const;

/** What a member's state adds on top of the unchanged card: Caution's tab, Suspended's hole and cut. */
export function overlayLayers(look: CardLook, art: CardArt): MaterialInstance[] {
  if (look.overlay === "none" || art.overlay === undefined) return [];
  if (look.overlay === "caution") {
    return [
      {
        material: CARD_MATERIALS.sticker.id,
        args: [
          image(art.overlay),
          vec4(overlayBox(OVERLAY_BOX.caution)),
          float(ANCHOR.right),
          vec3(CAUTION_TAB.colour),
          vec3(CAUTION_TAB.symbol),
          float(CAUTION_TAB.lift),
          float(CAUTION_TAB.gloss),
          float(CARD_HEIGHT),
          ...tilt(),
        ],
      },
    ];
  }
  const box = overlayBox(OVERLAY_BOX.suspended);
  const at = { image: art.overlay, box, anchor: ANCHOR.right, grain: 0 } as const;
  const { rim, shade } = SUSPENDED_PUNCH;
  return [
    ink({ ...at, channel: 0, colour: rim.colour, amount: rim.amount }),
    ink({ ...at, channel: 1, colour: shade.colour, amount: shade.amount }),
    ink({ ...at, channel: 2, colour: "#000000", amount: 1, cut: 1 }),
  ];
}

/** The materials stack of `look` over its `art`, bottom first. */
export function cardLayers(look: CardLook, art: CardArt): MaterialInstance[] {
  const design = designOf(look);
  return [
    ...bodyLayer(design, art),
    ...wordmarkPrintLayer(look, art),
    ...nameLayer(design, art),
    ...markLayer(design, art),
    ...qrLayer(design, art),
    ...progressLayer(look),
    ...coatLayer(design),
    ...overlayLayers(look, art),
  ];
}
