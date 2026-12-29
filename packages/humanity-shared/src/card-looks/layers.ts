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
 * Nothing here is drawn per person: the shapes the layers print are fixed
 * images (`MASKS`), and the name and status are the host's own text, read from
 * the node's children (`nameLayer`). So a stack is a few KiB of arguments, on
 * any host, with no canvas behind it.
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
import type { CardLook } from "@humanity/shared/card-looks/look.ts";
import { CARD_MATERIALS, type CardMaterialName, type ControlType } from "@humanity/shared/card-looks/materials.ts";
import { DARK_THEME } from "@humanity/shared/card-looks/flat.ts";
import {
  ART_WIDTH,
  CARD_HEIGHT,
  MARK,
  QR_BOX,
  STRIPE_BOX,
  TEXT_BOX,
  WORDMARK,
} from "@humanity/shared/card-looks/card-layout.ts";

type Box = readonly [x: number, y: number, width: number, height: number];

/** Room round a mask's shape, in dp, so its soft edge is not cut by the image's. */
const MARGIN = 1;

/**
 * The fixed images the layers read, white on black: one file each in the
 * worker's archive, made from the brand's shapes by `npm run
 * humanity:pocket:images`. `box` is what a file covers, in dp from the card's
 * top-left, or from its right edge for the parts anchored there (`fromRight`:
 * `x` is then the inset).
 *
 * The host keeps the last face it was sent, which names these files, and draws
 * it from the archive it has now: a file's picture may change, but renaming or
 * removing one leaves that stored face without it.
 *
 * - `relief`: a member's wordmark as a height, blurred so the body's light
 *   rounds its edges. The body material reads it over the whole card.
 * - `print`: a candidate's wordmark, sharp.
 * - `none`: nothing, for a body with no wordmark.
 * - `mark`, `qr`: the Polkadot mark and the QR glyph.
 * - `tab`: Caution's. Red is the die-cut shape, green the printed field (with
 *   the "!" drawn into it too, so the field runs solid under it), blue the "!"
 *   (`materials/card-sticker.glsl`).
 * - `punch`: Suspended's. Red is the lit rim, green the shaded rim, blue the
 *   hole and the cut corner, taken out of the card.
 */
export const MASKS = {
  relief: { file: "pocket/masks/relief.png", box: [0, 0, ART_WIDTH, CARD_HEIGHT] },
  print: { file: "pocket/masks/print.png", box: [0, WORDMARK.top - 4, ART_WIDTH, CARD_HEIGHT - WORDMARK.top + 4] },
  none: { file: "pocket/masks/none.png", box: [0, 0, 1, 1] },
  mark: {
    file: "pocket/masks/mark.png",
    box: [MARK.left - MARGIN, MARK.top - MARGIN, MARK.width + 2 * MARGIN, MARK.height + 2 * MARGIN],
  },
  qr: {
    file: "pocket/masks/qr.png",
    box: [QR_BOX.right - MARGIN, QR_BOX.top - MARGIN, QR_BOX.size + 2 * MARGIN, QR_BOX.size + 2 * MARGIN],
    fromRight: true,
  },
  tab: { file: "pocket/masks/tab.png", box: insetOf(CAUTION_TAB.box), fromRight: true },
  punch: { file: "pocket/masks/punch.png", box: insetOf(SUSPENDED_PUNCH.box), fromRight: true },
} as const satisfies Record<string, { file: string; box: Box; fromRight?: true }>;

export type MaskName = keyof typeof MASKS;

/** An overlay's box as the materials take it: right inset, top, width, height. */
function insetOf({ x, y, width, height }: OverlayBox): Box {
  return [x - width, y, width, height];
}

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
const image = (mask: MaskName): ArgumentOf<"samplerVec4"> => ({
  tag: "SamplerVec4",
  value: { tag: "Source", value: { tag: "Archive", value: MASKS[mask].file } },
});

/** A colour's brightness, 0 to 1, as the text material measures it. */
function brightnessOf(hex: string): number {
  const [r, g, b] = rgb(hex);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** The light's arguments, the last five of every material. */
const tilt = () => ({
  tiltAmount: float(TILT.amount),
  tiltRange: float(TILT.rangeDegrees),
  restPitch: float(TILT.restPitchDegrees),
  tiltTail: float(TILT.tail),
  drift: float(TILT.drift),
});

const ANCHOR = { left: 0, right: 1 } as const;

interface Ink {
  mask: MaskName;
  channel?: 0 | 1 | 2;
  colour: string;
  amount: number;
  grain: number;
  foil?: number;
  catch?: string | null;
  satin?: number;
  cut?: number;
}

/** One layer of `materials/card-ink.glsl`: a mask printed where it belongs. */
function ink(layer: Ink): MaterialInstance {
  const { box, ...placed } = MASKS[layer.mask];
  return materialLayer("ink", {
    art: image(layer.mask),
    channel: float(layer.channel ?? 0),
    box: vec4(box),
    anchor: float("fromRight" in placed ? ANCHOR.right : ANCHOR.left),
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

/** The card itself with its stipple, and `relief` standing out of it: a member's wordmark, or nothing. */
export function bodyLayer(design: CardDesign, relief: "relief" | "none"): MaterialInstance[] {
  const { body } = design;
  return [
    materialLayer("body", {
      art: image(relief),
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
export function wordmarkPrintLayer(look: CardLook): MaterialInstance[] {
  if (look.stage !== "candidate") return [];
  return [ink({ mask: "print", ...candidatePrint(look.progress ?? 0) })];
}

/** 1dp inside the ground the children lay, so the ground's own soft edge is never read as text. */
const TEXT_INSET = 1;

/**
 * The name and the status line, in satin ink: the host's own text, which the
 * node's children lay in `TEXT_BOX` (`cardWords` in `pocket/card-blueprint.ts`)
 * in `FgPrimary` on `BgSurfaceMain`. The status is fainter there, so it prints
 * fainter here.
 */
export function nameLayer(design: CardDesign): MaterialInstance[] {
  return [
    materialLayer("text", {
      box: vec4([
        TEXT_BOX.left + TEXT_INSET,
        TEXT_BOX.top + TEXT_INSET,
        TEXT_BOX.right + TEXT_INSET,
        TEXT_BOX.height - 2 * TEXT_INSET,
      ]),
      // The two swap in a light theme, and are as far apart.
      contrast: float(brightnessOf(DARK_THEME.FgPrimary) - brightnessOf(DARK_THEME.BgSurfaceMain)),
      colour: vec3(design.ink),
      amount: float(INK.name.amount),
      grain: float(INK.name.grain),
      satin: float(INK.satin),
      cardHeight: float(CARD_HEIGHT),
      ...tilt(),
    }),
  ];
}

/** The Polkadot mark: printed, or foil that catches the rank's colour. */
export function markLayer(design: CardDesign): MaterialInstance[] {
  const { mark } = design;
  return [
    ink({
      mask: "mark",
      colour: mark.colour,
      amount: 1,
      grain: mark.foil ? 0 : 0.5,
      foil: mark.foil ? 1 : 0,
      catch: mark.foil ? mark.catch : null,
    }),
  ];
}

/** The QR glyph in the top-right corner, in satin ink. */
export function qrLayer(design: CardDesign): MaterialInstance[] {
  return [ink({ mask: "qr", colour: design.qr, ...INK.qr, satin: INK.satin })];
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

/** What a member's state adds on top of the unchanged card: Caution's tab, Suspended's hole and cut. */
export function overlayLayers(look: CardLook): MaterialInstance[] {
  if (look.overlay === "none") return [];
  if (look.overlay === "caution") {
    return [
      materialLayer("sticker", {
        art: image("tab"),
        box: vec4(MASKS.tab.box),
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
  const at = { mask: "punch", grain: 0 } as const;
  const { rim } = SUSPENDED_PUNCH;
  const shade = punchShadeOf(designOf(look));
  return [
    ink({ ...at, channel: 0, colour: rim.colour, amount: rim.amount }),
    ink({ ...at, channel: 1, colour: shade.colour, amount: shade.amount }),
    ink({ ...at, channel: 2, colour: "#000000", amount: 1, cut: 1 }),
  ];
}

/** The materials stack of `look`, bottom first, over children that lay the card's words (`nameLayer`). */
export function cardLayers(look: CardLook): MaterialInstance[] {
  const design = designOf(look);
  return [
    ...bodyLayer(design, look.stage === "member" ? "relief" : "none"),
    ...wordmarkPrintLayer(look),
    ...nameLayer(design),
    ...markLayer(design),
    ...qrLayer(design),
    ...progressLayer(look),
    ...coatLayer(design),
    ...overlayLayers(look),
  ];
}
