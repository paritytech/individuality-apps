// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * A look as the flat card draws it: the same `CardDesign` the materials use
 * (`designs.ts`), turned into what a host's renderer nodes can say.
 *
 * The renderer names no colours. It has nine theme tokens, opacity, and
 * images from the worker archive, so every colour here is reached by laying
 * tokens over the card's `BgSurfaceMain` ground at an opacity, in the dark
 * theme's values (`DARK_THEME`):
 *
 * - **body**: the design's metal or plastic as it looks at rest, lit from the
 *   top. A neutral grey is `FgPrimary` at an opacity; the cool grey of the
 *   silvers takes `FgSecondary`, and a rank's hue takes `FgError`,
 *   `FgWarning` or `FgSuccess` over it. `fitBody` finds the opacities that
 *   come closest in CIELAB. Blue and violet have no token, so Familiar's
 *   lilac and Enduring's plum come out as their nearest greys.
 * - **shade**: the body's gradient, from `tint` at the top to `tint2` at the
 *   bottom, as the near-black `shade.png` over the body at this strength.
 * - **ink**: name, status line, mark, QR glyph, the wordmark's relief or
 *   print, and the progress line, each the colour the materials lay it in
 *   over the body (`INK`'s amounts), drawn in the near-black ground or the
 *   light of `FgPrimary` at the opacity that lands on it.
 *
 * The flat card is the card at rest: no tilt, so no catch. The foil mark is
 * drawn in its foil colour as it shows at rest (`foilAtRest`), not the
 * rank's catch, which the materials card shows only when the phone is turned
 * the right way; the rank's colour is in the body. The light theme swaps
 * `BgSurfaceMain` and `FgPrimary`, so the whole card inverts there (white
 * plastic draws dark), as the earlier flat card did: that gap and the others
 * are in `README.md`, "The flat card".
 */
import type { ColorToken } from "@humanity/shared/renderer/index.ts";

import {
  CAUTION_TAB,
  INK,
  PROGRESS_LINE,
  SUSPENDED_PUNCH,
  candidatePrint,
  designOf,
  punchShadeOf,
  type CardDesign,
} from "@humanity/shared/card-looks/designs.ts";
import type { CardLook } from "@humanity/shared/card-looks/look.ts";
import { BODY_FIELD, PROGRESS_ENAMEL, foilAtRest } from "@humanity/shared/card-looks/material-constants.ts";

type Rgb = readonly [number, number, number];

/** The default (dark) theme's tokens, as the host draws them (Berlin Night, `themes.css`). */
export const DARK_THEME: Record<ColorToken, string> = {
  FgPrimary: "#F4F4F5",
  FgSecondary: "#8C8F98",
  FgTertiary: "#585B62",
  BgSurfaceMain: "#0B0C0F",
  BgSurfaceContainer: "#1A1B20",
  BgSurfaceNested: "#23252A",
  FgSuccess: "#22C55E",
  FgError: "#D9363E",
  FgWarning: "#F59E0B",
};

/** A token laid at an opacity, 0 to 1, in whole 255ths as the protocol carries it. */
export interface FlatLayer {
  readonly token: ColorToken;
  readonly alpha: number;
}

/**
 * An image from the worker archive at an opacity: `dark` is drawn in the
 * ground's near-black (`mark.png`), `light` in `FgPrimary`'s near-white
 * (`mark-light.png`).
 */
export interface FlatPrint {
  readonly tone: "dark" | "light";
  readonly alpha: number;
}

/** What the flat card of a look is drawn in. */
export interface FlatCard {
  /** Laid over the card's `BgSurfaceMain` ground, bottom first. */
  readonly body: readonly FlatLayer[];
  /** `shade.png` over the body: the gradient to the bottom's tint. */
  readonly shade: number;
  /** `sheen.png` over that: the broad sheen where it lies at rest. */
  readonly sheen: number;
  readonly name: FlatLayer;
  /** Null on the device card, which has no status line. */
  readonly status: FlatLayer | null;
  readonly mark: FlatPrint;
  readonly qr: FlatPrint;
  /**
   * The wordmark, in the ground's near-black at this opacity: a member's
   * relief or a candidate's print. Null on the device card, which has none.
   */
  readonly wordmark: number | null;
  /** A candidate's progress line: its channel and its bar. */
  readonly progress: { readonly track: FlatLayer; readonly bar: FlatLayer } | null;
}

/**
 * The light model: how the materials card looks at rest, from its design.
 *
 * - `tint`: how much of the sheen's colour the body takes, as a share of its
 *   amount: a coloured sheen is most of a rank's hue at rest.
 * - `sheen`: the sheen band (`sheen.png`, near-white) as a share of what
 *   `card-body.glsl` adds at its centre (`BODY_FIELD.sheen.strength * amount`
 *   of its colour), and `sheenMax`, the most it is ever laid at.
 * - `shade`: how much of the gap between `tint` and `tint2` the shade image
 *   draws; the lit coat and the sheen flatten the gradient at rest.
 * - `relief`: a member's raised wordmark, which the materials draw as light
 *   and shadow along its edges, as a faint near-black print that darkens the
 *   body by this much luma (0 to 255) whatever its colour: the light makes
 *   about the same step on silver as on black. `reliefMax` caps it.
 * - `minPrint`: the least a mark or QR glyph is drawn at, where the design's
 *   colour is close to the body's (Strong's QR glyph): the satin and grain
 *   that set it apart on the materials card are not there to do it.
 * - `enamel`: how much light a candidate's progress bar catches at rest, as
 *   `card-progress.glsl`'s `ndl` (`PROGRESS_ENAMEL`), and `glaze`, what its
 *   satin band and lit lip add over that: the bar then shows about 1.2 of
 *   the line's colour, as the materials' fill does at rest.
 *
 * Fitted against the gallery (`npm run humanity:card:gallery`), which draws
 * both cards side by side.
 */
export const FLAT_LIGHT = {
  tint: 0.2,
  sheen: 0.17,
  sheenMax: 0.4,
  shade: 1.25,
  relief: 12,
  reliefMax: 0.35,
  minPrint: 0.3,
  enamel: 6 / 13,
  glaze: 0.3,
} as const;

/** The track a candidate's progress bar is laid in: the channel's floor, a shade darker than the card. */
const TRACK = 0.08;
/** The bar's enamel, at rest, against the line's colour (`card-progress.glsl`: `base + lit * ndl`, and its glaze). */
const ENAMEL = PROGRESS_ENAMEL.base + PROGRESS_ENAMEL.lit * FLAT_LIGHT.enamel + FLAT_LIGHT.glaze;

const rgbOf = (hex: string): Rgb => [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16)) as unknown as Rgb;
const tokenRgb = (token: ColorToken): Rgb => rgbOf(DARK_THEME[token]);
const mix = (from: Rgb, to: Rgb, share: number): Rgb =>
  [0, 1, 2].map((i) => from[i]! + (to[i]! - from[i]!) * share) as unknown as Rgb;
const clampRgb = (c: Rgb): Rgb => c.map((v) => Math.min(255, Math.max(0, v))) as unknown as Rgb;

/** `[r, g, b]` as `#RRGGBB`. */
export function hexOf(c: Rgb): string {
  return `#${c.map((v) => Math.round(v).toString(16).padStart(2, "0")).join("")}`.toUpperCase();
}

/**
 * Rec. 709 luma of the encoded channels, 0 to 255: what opacity mixes
 * linearly, since a host blends in sRGB.
 */
function luma([r, g, b]: Rgb): number {
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** Relative luminance, WCAG's, for contrast. */
export function luminance(c: Rgb): number {
  const [r, g, b] = c.map(linear) as unknown as Rgb;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function linear(v: number): number {
  const s = v / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

function lab(c: Rgb): Rgb {
  const [r, g, b] = c.map(linear) as unknown as Rgb;
  const f = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  const x = f((0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.95047);
  const y = f(0.2126 * r + 0.7152 * g + 0.0722 * b);
  const z = f((0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.08883);
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
}

/** CIE76 colour difference: about 2 is a just noticeable step. */
export function deltaE(a: Rgb, b: Rgb): number {
  const [l1, a1, b1] = lab(a);
  const [l2, a2, b2] = lab(b);
  return Math.hypot(l1 - l2, a1 - a2, b1 - b2);
}

/** The colour `layers` make over the ground, in the dark theme. */
export function colourOf(layers: readonly FlatLayer[]): Rgb {
  return layers.reduce((under, { token, alpha }) => mix(under, tokenRgb(token), alpha), tokenRgb("BgSurfaceMain"));
}

/** The tokens a body is fitted from, in the order they are laid. */
const BODY_TOKENS: readonly ColorToken[] = ["FgPrimary", "FgSecondary", "FgError", "FgWarning", "FgSuccess"];

/**
 * The layers that come closest to `target`: a coordinate search over each
 * token's opacity, in 255ths, from the plain grey of the same lightness. A
 * layer that ends at zero is left out.
 */
export function fitBody(target: string): FlatLayer[] {
  const goal = rgbOf(target);
  const ground = tokenRgb("BgSurfaceMain");
  const light = tokenRgb("FgPrimary");
  const grey = (luma(goal) - luma(ground)) / (luma(light) - luma(ground));
  const alphas = BODY_TOKENS.map((_, i) => (i === 0 ? Math.round(Math.min(1, Math.max(0, grey)) * 255) : 0));
  const layersOf = (steps: readonly number[]) =>
    BODY_TOKENS.map((token, i) => ({ token, alpha: steps[i]! / 255 })).filter(({ alpha }) => alpha > 0);
  const miss = (steps: readonly number[]) => deltaE(colourOf(layersOf(steps)), goal);
  let best = miss(alphas);
  for (const step of [64, 32, 16, 8, 4, 2, 1]) {
    let moved = true;
    while (moved) {
      moved = false;
      for (let i = 0; i < alphas.length; i++) {
        for (const sign of [1, -1]) {
          const next = alphas.slice();
          next[i] = Math.min(255, Math.max(0, next[i]! + sign * step));
          const error = miss(next);
          if (error < best - 1e-9) {
            best = error;
            alphas.splice(0, alphas.length, ...next);
            moved = true;
          }
        }
      }
    }
  }
  return layersOf(alphas);
}

/** The body at rest, at its top: `tint` lifted by the sheen. */
function restTop(design: CardDesign): Rgb {
  const [colour, amount] = design.body.sheen;
  const lift = FLAT_LIGHT.tint * amount;
  return clampRgb(rgbOf(design.body.tint).map((v, i) => v + rgbOf(colour)[i]! * lift) as unknown as Rgb);
}

/** How strongly `shade.png` darkens the body towards `tint2`. */
function shadeOf(design: CardDesign): number {
  const top = luma(rgbOf(design.body.tint));
  const bottom = luma(rgbOf(design.body.tint2));
  return top <= 0 ? 0 : Math.min(1, Math.max(0, (1 - bottom / top) * FLAT_LIGHT.shade));
}

/**
 * How strongly `sheen.png` lies over a body of `colour`: the sheen's lift at
 * its centre. The flat sheen is near-white whatever the sheen's colour, so it
 * stands for how strong the sheen is rather than how light: a coloured sheen
 * counts as a white one of its amount, or Familiar's violet, which no token
 * carries, would leave its card the same as Fresh's.
 */
function sheenOf(design: CardDesign, colour: Rgb): number {
  const [, amount] = design.body.sheen;
  const lift = BODY_FIELD.sheen.strength * amount * 255 * FLAT_LIGHT.sheen;
  const room = luma(tokenRgb("FgPrimary")) - luma(colour);
  return room <= 0 ? 0 : Math.min(FLAT_LIGHT.sheenMax, lift / room);
}

/** Opacity as the protocol carries it: rounded to 255ths. */
const step = (alpha: number) => Math.round(Math.min(1, Math.max(0, alpha)) * 255) / 255;

/**
 * Ink of `colour` laid at `amount` over `body`, as the ground's near-black or
 * `FgPrimary`'s near-white at the opacity that lands on the same lightness.
 */
function inkOver(body: Rgb, colour: string, amount: number): { tone: "dark" | "light"; alpha: number } {
  const target = luma(mix(body, rgbOf(colour), amount));
  const over = luma(body);
  if (target <= over) {
    const ground = luma(tokenRgb("BgSurfaceMain"));
    return { tone: "dark", alpha: step((over - target) / Math.max(over - ground, 1e-6)) };
  }
  const light = luma(tokenRgb("FgPrimary"));
  return { tone: "light", alpha: step((target - over) / Math.max(light - over, 1e-6)) };
}

const textInk = ({ tone, alpha }: FlatPrint): FlatLayer => ({ token: tone === "dark" ? "BgSurfaceMain" : "FgPrimary", alpha });

interface DesignFlat {
  body: FlatLayer[];
  colour: Rgb;
  shade: number;
  sheen: number;
  name: FlatLayer;
  status: FlatLayer;
  mark: FlatPrint;
  qr: FlatPrint;
  relief: number;
}

/** A design's flat colours, worked out once: designs are few and fixed. */
const designs = new Map<CardDesign, DesignFlat>();
function flatOfDesign(design: CardDesign): DesignFlat {
  const known = designs.get(design);
  if (known !== undefined) return known;
  const body = fitBody(hexOf(restTop(design)));
  const colour = colourOf(body);
  const shade = shadeOf(design);
  const lowered = mix(colour, tokenRgb("BgSurfaceMain"), shade * LOW_SHADE);
  const made: DesignFlat = {
    body,
    colour,
    shade: step(shade),
    sheen: step(sheenOf(design, colour)),
    name: textInk(inkOver(colour, design.ink, INK.name.amount)),
    status: textInk(inkOver(colour, design.ink, INK.name.amount * INK.status)),
    mark: atLeast(inkOver(colour, design.mark.foil ? foilAtRest(design.mark.colour) : design.mark.colour, 1)),
    qr: atLeast(inkOver(colour, design.qr, INK.qr.amount)),
    relief: step(Math.min(FLAT_LIGHT.reliefMax, FLAT_LIGHT.relief / Math.max(luma(lowered) - luma(tokenRgb("BgSurfaceMain")), 1))),
  };
  designs.set(design, made);
  return made;
}

/** The share of the shade behind the wordmark, which sits low on the card. */
const LOW_SHADE = 0.85;

/** The body's colour behind the wordmark. */
const lowOn = (flat: DesignFlat): Rgb => mix(flat.colour, tokenRgb("BgSurfaceMain"), flat.shade * LOW_SHADE);

/** A mark or glyph drawn at no less than `FLAT_LIGHT.minPrint`. */
const atLeast = (print: FlatPrint): FlatPrint => ({ ...print, alpha: Math.max(print.alpha, step(FLAT_LIGHT.minPrint)) });

/** The flat card of `look`. */
export function flatCardOf(look: CardLook): FlatCard {
  const flat = flatOfDesign(designOf(look));
  const progress =
    look.stage === "candidate"
      ? {
          track: { token: "BgSurfaceMain" as const, alpha: step(TRACK) },
          bar: textInk(inkOver(flat.colour, hexOf(rgbOf(PROGRESS_LINE.colour).map((v) => v * ENAMEL) as unknown as Rgb), 1)),
        }
      : null;
  const wordmark =
    look.stage === "member"
      ? flat.relief
      : look.stage === "candidate"
        ? (() => {
            const print = candidatePrint(look.progress ?? 0);
            const ink = inkOver(lowOn(flat), print.colour, print.amount);
            return ink.tone === "dark" ? ink.alpha : 0;
          })()
        : null;
  return {
    body: flat.body,
    shade: flat.shade,
    sheen: flat.sheen,
    name: flat.name,
    status: look.status === null ? null : flat.status,
    mark: flat.mark,
    qr: flat.qr,
    wordmark,
    progress,
  };
}

/** The token closest to `colour` in the dark theme. */
export function nearestToken(colour: string): ColorToken {
  const goal = rgbOf(colour);
  const tokens = Object.keys(DARK_THEME) as ColorToken[];
  return tokens.reduce((best, token) => (deltaE(tokenRgb(token), goal) < deltaE(tokenRgb(best), goal) ? token : best));
}

/**
 * Caution's tab, flat: the white die-cut vinyl, the amber field printed on it
 * and the "!" in the symbol's near-black, at `CAUTION_TAB`'s geometry.
 */
export const FLAT_CAUTION = {
  vinyl: "FgPrimary",
  field: nearestToken(CAUTION_TAB.colour),
  symbol: { token: nearestToken(CAUTION_TAB.symbol), alpha: 0.9 },
} as const satisfies { vinyl: ColorToken; field: ColorToken; symbol: FlatLayer };

/**
 * Suspended's punch, flat. The renderer cannot take anything out of a card
 * (no clear or erase blending), so the hole and the cut corner are painted in
 * `BgSurfaceMain`, the Pocket's own ground, which is what shows through them
 * on the materials card. The lit rims are `FgPrimary`, the shade the ground
 * (or a faint `FgPrimary` edge on a black card).
 */
export const FLAT_PUNCH = {
  hole: "BgSurfaceMain",
  rim: { token: "FgPrimary", alpha: step(SUSPENDED_PUNCH.rim.amount) },
  shade: { token: "BgSurfaceMain", alpha: step(SUSPENDED_PUNCH.shade.amount) },
  edge: { token: "FgPrimary", alpha: step(SUSPENDED_PUNCH.edge.amount) },
} as const satisfies { hole: ColorToken; rim: FlatLayer; shade: FlatLayer; edge: FlatLayer };

/** The hole's upper rim on `look`'s flat card: in shade, or a faint light edge on a black card (`punchShadeOf`). */
export function flatPunchShadeOf(look: CardLook): FlatLayer {
  return punchShadeOf(designOf(look)) === SUSPENDED_PUNCH.edge ? FLAT_PUNCH.edge : FLAT_PUNCH.shade;
}
