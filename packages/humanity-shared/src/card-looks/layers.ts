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
 * A layer's arguments are given by name (`materialLayer`) and laid out in
 * its material's `// @control` order (`CARD_MATERIALS[..].controls`);
 * `tests/card-looks/layers.test.ts` checks every look's stack against the
 * files.
 *
 * The masks the layers read (`CardArt`) are drawn by `art.ts`, where there is
 * a canvas: this module only places them.
 */
import type { MaterialInstance, Parameter } from "@parity/truapi";

import {
  candidatePrint,
  CAUTION_TAB,
  COAT,
  designOf,
  INK,
  PROGRESS_LINE,
  punchShadeOf,
  SUSPENDED_PUNCH,
  TILT,
  type CardDesign,
  type OverlayBox,
} from "@humanity/shared/card-looks/designs.ts";
import type { CardLook, CardOverlay } from "@humanity/shared/card-looks/look.ts";
import { CARD_MATERIALS, type CardMaterialName, type ControlType } from "@humanity/shared/card-looks/materials.ts";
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
 * Where each overlay's mask sits, in dp, anchored to the card's right edge
 * (`box` of `CAUTION_TAB` and `SUSPENDED_PUNCH`, beside the shapes it holds:
 * `tests/card-looks/layers.test.ts` checks each shape fits its box).
 *
 * - `caution`: the tab. Red is the die-cut shape, green the printed field
 *   (with the "!" drawn into it too, so the field runs solid under it), blue
 *   the "!" (`materials/card-sticker.glsl`).
 * - `suspended`: the punch. Red is the lit rim, green the shaded rim, blue the
 *   hole and the cut corner, taken out of the card.
 */
export const OVERLAY_BOX: Readonly<Record<Exclude<CardOverlay, "none">, OverlayBox>> = {
  caution: CAUTION_TAB.box,
  suspended: SUSPENDED_PUNCH.box,
};

/** IEEE 754 single-precision bit patterns, which is how a material takes numbers. */
function bits(value: number): number {
  return new Uint32Array(new Float32Array([value]).buffer)[0] ?? 0;
}

/** The argument a control of `type` takes: `"vec3"` takes a `Vec3`. */
type ArgumentOf<T extends ControlType> = Extract<Parameter, { tag: Capitalize<T> }>;

/** A material's arguments, by control name, each of its control's type. */
export type MaterialArgs<M extends CardMaterialName> = {
  readonly [C in (typeof CARD_MATERIALS)[M]["controls"][number] as C[0]]: ArgumentOf<C[1]>;
};

/**
 * A layer of `material` with `args`, laid out in its controls' order
 * (`CARD_MATERIALS[material].controls`, the file's `// @control` lines), as
 * the host takes them. Named, so no two arguments can trade places unseen.
 */
export function materialLayer<M extends CardMaterialName>(material: M, args: MaterialArgs<M>): MaterialInstance {
  const { id, controls } = CARD_MATERIALS[material];
  const named = args as Readonly<Record<string, Parameter>>;
  return { material: id, args: controls.map(([name]) => named[name]!) };
}

const float = (value: number): ArgumentOf<"float"> => ({ tag: "Float", value: bits(value) });
const vec4 = (values: readonly number[]): ArgumentOf<"vec4"> => ({ tag: "Vec4", value: values.map(bits) });

/** `#RRGGBB` as 0-1 channels. */
function rgb(hex: string): [number, number, number] {
  const byte = (at: number) => Number.parseInt(hex.slice(at, at + 2), 16) / 255;
  return [byte(1), byte(3), byte(5)];
}

const vec3 = (hex: string): ArgumentOf<"vec3"> => ({ tag: "Vec3", value: rgb(hex).map(bits) });
const tinted = ([colour, amount]: readonly [string, number]): ArgumentOf<"vec4"> => vec4([...rgb(colour), amount]);
const image = (hex: PngHex): ArgumentOf<"samplerVec4"> => ({
  tag: "SamplerVec4",
  value: { tag: "Source", value: { tag: "Inline", value: hex } },
});

/** The light's arguments, the last five of every material. */
const tilt = () => ({
  tiltAmount: float(TILT.amount),
  tiltRange: float(TILT.rangeDegrees),
  restPitch: float(TILT.restPitchDegrees),
  tiltTail: float(TILT.tail),
  drift: float(TILT.drift),
});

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
  return materialLayer("ink", {
    art: image(layer.image),
    channel: float(layer.channel),
    box: vec4(layer.box),
    anchor: float(layer.anchor),
    colour: vec3(layer.colour),
    amount: float(layer.amount),
    grain: float(layer.grain),
    foil: float(layer.foil ?? 0),
    catch: layer.catch == null ? vec4([1, 1, 1, 0]) : tinted([layer.catch, 1]),
    satin: float(layer.satin ?? 0),
    cut: float(layer.cut ?? 0),
    cardHeight: float(CARD_HEIGHT),
    ...tilt(),
  });
}

/** The card itself, and a member's wordmark (`art`'s green) and stipple standing out of it. */
export function bodyLayer(design: CardDesign, art: CardArt): MaterialInstance[] {
  const { body } = design;
  return [
    materialLayer("body", {
      art: image(art.art),
      tint: vec3(body.tint),
      tint2: vec3(body.tint2),
      sheen: tinted(body.sheen),
      arc: float(body.arc),
      glow: tinted(body.glow),
      film: float(body.film),
      frost: float(body.frost),
      relief: float(body.relief),
      stipple: float(design.stipple),
      artWidth: float(ART_WIDTH),
      cardHeight: float(CARD_HEIGHT),
      ...tilt(),
    }),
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
    materialLayer("progress", {
      box: vec4([STRIPE_BOX.left, STRIPE_BOX.top, STRIPE_BOX.right, STRIPE_BOX.height]),
      fill: float(Math.min(1, Math.max(0, look.progress ?? 0))),
      colour: vec3(PROGRESS_LINE.colour),
      depth: float(PROGRESS_LINE.depth),
      sheen: float(PROGRESS_LINE.sheen),
      cardHeight: float(CARD_HEIGHT),
      ...tilt(),
    }),
  ];
}

/** The clear coat over everything under it. */
export function coatLayer(design: CardDesign): MaterialInstance[] {
  return [materialLayer("coat", { gloss: float(design.coat), sharpness: float(COAT.sharpness), ...tilt() })];
}

/** Box of an overlay's mask, as the materials take it: right inset, top, width, height. */
const overlayBox = ({ x, y, width, height }: OverlayBox) => [x - width, y, width, height] as const;

/** What a member's state adds on top of the unchanged card: Caution's tab, Suspended's hole and cut. */
export function overlayLayers(look: CardLook, art: CardArt): MaterialInstance[] {
  if (look.overlay === "none" || art.overlay === undefined) return [];
  if (look.overlay === "caution") {
    return [
      materialLayer("sticker", {
        art: image(art.overlay),
        box: vec4(overlayBox(OVERLAY_BOX.caution)),
        anchor: float(ANCHOR.right),
        colour: vec3(CAUTION_TAB.colour),
        symbol: vec3(CAUTION_TAB.symbol),
        lift: float(CAUTION_TAB.lift),
        gloss: float(CAUTION_TAB.gloss),
        cardHeight: float(CARD_HEIGHT),
        ...tilt(),
      }),
    ];
  }
  const box = overlayBox(OVERLAY_BOX.suspended);
  const at = { image: art.overlay, box, anchor: ANCHOR.right, grain: 0 } as const;
  const { rim } = SUSPENDED_PUNCH;
  const shade = punchShadeOf(designOf(look));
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
