// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * The Humanity Pocket card's flat face, as a renderer tree: the card for a
 * host that draws no materials (shaders), and for one whose materials fail.
 *
 * It is the materials card without the light. Every part sits where the
 * materials card's art puts it (`card-layout.ts`): the Polkadot mark in the
 * top-left corner, the name and the status word beside it, the QR glyph in
 * the top-right corner, a candidate's stripe under the status word, and the
 * wordmark large and bleeding off the bottom. Its colours are, for now, the
 * earlier designs in `flat-designs.ts`: the materials card has moved on to the
 * card looks (`card-looks/designs.ts`), and this face follows it when it is
 * drawn from them (`card-looks/flat.ts`, to come). Caution and Suspended keep
 * their own greys, edge and ribbon.
 *
 * The vocabulary names no colours: nine semantic tokens resolved by the host's
 * theme, five typography presets, opacity, borders and Row/Column/Box layout.
 * What makes the designs reachable anyway is that opacity composes. The face
 * lays an opaque `BgSurfaceMain` ground, paints `FgPrimary` over it at an
 * opacity, which in the default (dark) theme is a neutral grey of any
 * lightness, and lays `FgSuccess` over that for a green body. `flatFill`
 * finds the two opacities that come closest to a design's colour; ink is the
 * ground token at the opacity that lands on the design's ink over that body.
 *
 * The arithmetic assumes the dark theme: in a light theme `BgSurfaceMain` and
 * `FgPrimary` swap ends, so every body inverts (white plastic draws dark).
 * That, and what cannot be expressed at all (letter-spacing, gradients, blur),
 * is listed in `apps/humanity-worker/POCKET.md` and belongs to the renderer to
 * grow.
 *
 * The mark, the QR glyph and the wordmark are images from the worker archive
 * (`npm run humanity:pocket:images`), drawn in the ground's near-black and
 * set to each design's strength with opacity.
 *
 * Built with `@parity/product-sdk/renderer` rather than by hand, so enum names
 * and node shapes are checked at compile time. One module for two surfaces:
 * the worker sends this tree live over the Pocket manager, and
 * `apps/humanity-app/scripts/write-pocket-faces.mts` writes the same trees to
 * `apps/humanity-worker/public/pocket/*.json`.
 *
 * Every string here is ASCII: the host reads worker JS as Latin-1, and the
 * bundle this ends up in must survive that.
 */
import {
  archive,
  background,
  border,
  box,
  fillHeight,
  fillWidth,
  height,
  image,
  opacity,
  padding,
  paddingEach,
  rounded,
  row,
  square,
  text,
  width,
  type ColorToken,
  type ContentAlignment,
  type Modifier,
  type RendererNode,
  type TypographyStyle,
} from "@humanity/shared/renderer/index.ts";

import { PROGRESS_SEGMENTS, progressShare, segmentFills } from "@humanity/shared/card/progress-stripe.ts";
import { STRIPE_UNLIT, cardDesignOf, type Design } from "@humanity/shared/pocket/flat-designs.ts";
import {
  CARD_RADIUS,
  MARK,
  NAME,
  QR_BOX,
  STATUS,
  STRIPE_BOX,
  STRIPE_GAP,
  STRIPE_WIDTH,
  WORDMARK_CROP,
} from "@humanity/shared/pocket/card-layout.ts";
import { wordmarkSlices } from "@humanity/shared/pocket/wordmark-slices.ts";

/**
 * Where a person stands, in the only detail the face shows.
 *
 * `weeks` is the current streak of attended games; `tenureGames` is the total
 * of games attended while recognised (`Score.Participants`'
 * `attended_games_while_recognized`), which ranks a member's card
 * (`card-looks/tenure.ts`). It is optional because a face stored by an older
 * build has none; a missing tenure draws the first rank.
 */
export type PocketFaceState =
  | { kind: "not-enrolled" }
  | { kind: "devicehood" }
  | { kind: "candidate"; score: number; threshold: number }
  | { kind: "membership-ready"; weeks: number; tenureGames?: number }
  | { kind: "member"; weeks: number; tenureGames?: number }
  | { kind: "caution"; misses: number; allowedMisses: number; window?: number; tenureGames?: number }
  | { kind: "suspended"; tenureGames?: number };

export interface PocketFace {
  /** The DotNS username when there is one, otherwise a shortened address. */
  name: string;
  state: PocketFaceState;
  /**
   * The share of a candidate's stripe to draw, 0 to 1, when it is not the
   * standing's own: the worker eases the stripe towards `score / threshold`
   * one frame at a time, since the vocabulary has no animation of its own.
   */
  fill?: number;
}

/** The dark theme's `BgSurfaceMain`, `FgPrimary` and `FgSuccess` (`themes.css`, Berlin Night). */
type Rgb = readonly [number, number, number];
const GROUND: Rgb = [11, 12, 15];
const LIGHT: Rgb = [244, 244, 245];
const SUCCESS: Rgb = [34, 197, 94];

/** `.idcard-pill`'s top, and the glyph's when a ribbon holds the corner: just under it. */
const RIBBON_TOP = 22;
const RIBBON_HEIGHT = 28;
const QR_UNDER_RIBBON = RIBBON_TOP + RIBBON_HEIGHT + 6;

/** The materials card's ink is laid at these strengths (`card-looks/designs.ts`'s `INK`). */
const NAME_INK = 0.92;
/** The status word is drawn at 70% of the name's ink in the art (`card-art.ts`). */
const STATUS_INK = 0.7;
/** A printed mark or glyph never fades below this, even where the design's colour is close to the body's. */
const MIN_PRINT = 0.3;
/** The wordmark's relief, which the materials draw as light on the body, as a faint print. */
const RELIEF = 0.07;
/** The least green a flat body carries: below it, `flatFill` draws grey. */
const MIN_GREEN = 0.03;

/** A token, drawn at an opacity (1 is solid). */
interface Ink {
  color: ColorToken;
  alpha?: number;
}

/** What a flat card is drawn in. */
interface Material {
  /** The body: `FgPrimary` at `light` over the ground, then `FgSuccess` at `green` over that. */
  body: { light: number; green: number };
  /** The name, and the status word. */
  ink: Ink;
  ink2: Ink;
  /** The strengths of the mark, the QR glyph and the wordmark images. */
  mark: number;
  qr: number;
  wordmark: number;
  /** A candidate's stripe, its lit segments; the unlit ones are `STRIPE_UNLIT` of it. */
  stripe: Ink;
  /** `--c-border` at `--c-bw`, where the card draws one. */
  edge?: { ink: Ink; width: number };
  /** `.idcard-pill`: the ribbon a caution or suspended card carries. */
  ribbon?: { label: string; ground: ColorToken; ink: ColorToken };
}

const solid = (color: ColorToken): Ink => ({ color });

/** `#RRGGBB` as 0-255 channels. */
function rgbOf(hex: string): Rgb {
  const byte = (at: number) => Number.parseInt(hex.slice(at, at + 2), 16);
  return [byte(1), byte(3), byte(5)];
}

const mix = (from: Rgb, to: Rgb, share: number): Rgb =>
  [0, 1, 2].map((i) => (from[i] ?? 0) + ((to[i] ?? 0) - (from[i] ?? 0)) * share) as unknown as Rgb;

/** Rec. 709 luma, 0-255. */
const luma = ([r, g, b]: Rgb): number => 0.2126 * r + 0.7152 * g + 0.0722 * b;

/** The colour `FgPrimary` at `light` and then `FgSuccess` at `green` make over the ground. */
function bodyColour({ light, green }: Material["body"]): Rgb {
  return mix(mix(GROUND, LIGHT, light), SUCCESS, green);
}

/**
 * The two opacities that come closest to `target`: a search over every
 * opacity the protocol carries for the grey, and greens up to a half (a
 * design's body is never more green than that). A green under `MIN_GREEN` is
 * the fit chasing a cool grey's blue rather than a colour, so it is dropped.
 */
function flatFill(target: Rgb, greens = 128): Material["body"] {
  let best = { light: 0, green: 0 };
  let error = Number.POSITIVE_INFINITY;
  for (let l = 0; l <= 255; l++) {
    for (let g = 0; g <= greens; g++) {
      const candidate = { light: l / 255, green: g / 255 };
      const [r, gr, b] = bodyColour(candidate);
      const miss = (r - target[0]) ** 2 + (gr - target[1]) ** 2 + (b - target[2]) ** 2;
      if (miss < error) {
        error = miss;
        best = candidate;
      }
    }
  }
  return best.green > 0 && best.green < MIN_GREEN ? flatFill(target, 0) : best;
}

/** The opacity of near-black over a body of lightness `over` that reads as lightness `target`. */
function darkAlpha(target: number, over: number): number {
  return Math.min(1, Math.max(0, (over - target) / (over - luma(GROUND))));
}

const darkInk = (alpha: number): Ink => ({ color: "BgSurfaceMain", alpha });

/** A design's flat card: its body halfway down its gradient, its inks over that. */
function designMaterial(design: Design): Material {
  const body = flatFill(mix(rgbOf(design.body.tint), rgbOf(design.body.tint2), 0.5));
  const over = luma(bodyColour(body));
  const ink = darkAlpha(luma(rgbOf(design.ink)), over) * NAME_INK;
  return {
    body,
    ink: darkInk(ink),
    ink2: darkInk(ink * STATUS_INK),
    mark: Math.max(MIN_PRINT, darkAlpha(luma(rgbOf(design.mark.colour)), over)),
    qr: Math.max(MIN_PRINT, darkAlpha(luma(rgbOf(design.qr)), over)),
    wordmark: RELIEF,
    stripe: darkInk(darkAlpha(luma(rgbOf(design.stripe)), over)),
  };
}

/** Designs are few and fixed, so each one's flat card is worked out once. */
const designMaterials = new Map<Design, Material>();
function materialOfDesign(design: Design): Material {
  let material = designMaterials.get(design);
  if (material === undefined) {
    material = designMaterial(design);
    designMaterials.set(design, material);
  }
  return material;
}

/** A grey card: `FgPrimary` alone at the opacity that reads as `grey`. */
const greyBody = (grey: number): Material["body"] => ({
  light: (grey - luma(GROUND)) / (luma(LIGHT) - luma(GROUND)),
  green: 0,
});

/** linear-gradient(160deg, #B9BBBE 0%, #97999D 100%), 3px #F59E0B; measured #AFB1B5 */
const CAUTION: Material = {
  body: greyBody(174),
  ink: solid("BgSurfaceMain"), // #101114
  ink2: darkInk(darkAlpha(68, 174)), // #41444B
  mark: 0.45,
  qr: 0.45,
  wordmark: 0.14,
  stripe: solid("BgSurfaceMain"),
  edge: { ink: solid("FgWarning"), width: 3 }, // --warning is #F59E0B, exactly
  ribbon: { label: "CAUTION", ground: "FgWarning", ink: "BgSurfaceMain" },
};

/** linear-gradient(160deg, #8A8C90 0%, #707276 100%), 3px #D9363E; `.idcard.is-faded`: mark at 60%, wordmark at 10%. */
const SUSPENDED: Material = {
  body: greyBody(130),
  ink: solid("BgSurfaceMain"), // #101114
  ink2: darkInk(darkAlpha(33, 130)), // #202126
  mark: 0.45 * 0.6,
  qr: 0.45 * 0.6,
  wordmark: 0.1,
  stripe: solid("BgSurfaceMain"),
  edge: { ink: solid("FgError"), width: 3 }, // --error is #D9363E, exactly
  ribbon: { label: "SUSPENDED", ground: "FgError", ink: "FgPrimary" },
};

function materialOf(state: PocketFaceState): Material {
  const design = cardDesignOf(state);
  if (design !== null) return materialOfDesign(design);
  return state.kind === "suspended" ? SUSPENDED : CAUTION;
}

/** The status word under the name, as `cardStatusLabel` spells it; the face sets it in capitals. */
export function faceStatusLabel(state: PocketFaceState): string {
  switch (state.kind) {
    case "not-enrolled":
      return "Not enrolled";
    case "devicehood":
      return "Devicehood";
    case "candidate":
      return "Candidate";
    case "membership-ready":
      return "Membership Ready";
    case "member":
    case "caution":
      return "Member";
    case "suspended":
      return "Suspended";
  }
}

/** Opacity as the protocol carries it: a whole number of 255ths. */
function alphaOf(alpha: number): number {
  return Math.round(Math.min(1, Math.max(0, alpha)) * 255);
}

/** The modifiers that draw `ink` at its own opacity. */
function inkOpacity(ink: Ink): Modifier[] {
  const alpha = ink.alpha ?? 1;
  return alpha >= 1 ? [] : [opacity(alphaOf(alpha))];
}

function inkText(content: string, style: TypographyStyle, ink: Ink): RendererNode {
  return text(content, { style, color: ink.color, modifiers: inkOpacity(ink) });
}

/** A layer of the face: full size, its content pinned to one corner. */
function layer(child: RendererNode, align: ContentAlignment, modifiers: Modifier[] = []): RendererNode {
  return box([child], { modifiers: [fillWidth(), fillHeight(), ...modifiers], contentAlignment: align });
}

/** A layer whose content starts `top` and `start` dp from the card's top-left corner. */
function at(child: RendererNode, top: number, start: number): RendererNode {
  return layer(child, "TopStart", [paddingEach({ top, end: 0, bottom: 0, start })]);
}

/** A colour laid flat over the whole face. */
function fill(color: ColorToken, alpha: number): RendererNode {
  return box([], { modifiers: [fillWidth(), fillHeight(), opacity(alphaOf(alpha)), background(color)] });
}

/** The body: the grey, and the green over it where the design has one. */
function body({ light, green }: Material["body"]): RendererNode[] {
  return [fill("FgPrimary", light), ...(green > 0 ? [fill("FgSuccess", green)] : [])];
}

/**
 * `inset 0 1px 0 rgba(255,255,255,0.22), inset 0 -1px 0 rgba(0,0,0,0.15)`:
 * the hairlines that make the plastic read as an edge rather than a fill.
 */
function hairlines(): RendererNode[] {
  const line = (color: ColorToken, alpha: number) =>
    box([], { modifiers: [fillWidth(), height(1), opacity(alphaOf(alpha)), background(color)] });
  return [layer(line("FgPrimary", 0.22), "TopStart"), layer(line("BgSurfaceMain", 0.15), "BottomStart")];
}

/** An image from the worker archive at a fixed size and strength. */
function print(file: string, size: { width: number; height: number }, strength: number): RendererNode {
  return image(archive(`pocket/${file}`), {
    fit: "Contain",
    modifiers: [width(size.width), height(size.height), opacity(alphaOf(strength))],
  });
}

/**
 * The stripe, by `segmentFills`: ten segments that fill by the share of the
 * threshold covered, the last lit one partway, in the design's stripe ink with
 * the unlit ones faint. The art stretches the segments across the stripe's box; the
 * vocabulary has no weights, so each is sized for the narrowest card and the
 * row spreads them across whatever width the host gives it. A partial fill is
 * a lit bar of whole dp inside the unlit track, so a tween has one step per dp
 * to draw.
 */
function stripe(shown: number, ink: Ink): RendererNode {
  const segmentWidth = Math.floor((STRIPE_WIDTH - STRIPE_GAP * (PROGRESS_SEGMENTS - 1)) / PROGRESS_SEGMENTS);
  const size = [width(segmentWidth), height(STRIPE_BOX.height)];
  const bar = (share: number, barWidth: number) =>
    box([], {
      modifiers: [width(barWidth), height(STRIPE_BOX.height), opacity(alphaOf((ink.alpha ?? 1) * share)), background(ink.color, rounded(1))],
    });
  const segments = segmentFills(shown).map((fill) => {
    const lit = Math.round(fill * segmentWidth);
    const track = bar(STRIPE_UNLIT, segmentWidth);
    return box(lit > 0 ? [track, bar(1, lit)] : [track], { modifiers: size, contentAlignment: "CenterStart" });
  });
  return row(segments, { modifiers: [fillWidth()], verticalAlignment: "Center", horizontalArrangement: "SpaceBetween" });
}

/**
 * `.idcard-pill`: a ribbon across the top-right corner, in the edge's colour.
 * The design turns it 33deg across the corner; with no rotation it lies flat
 * against the right edge, with the QR glyph moved just under it.
 */
function ribbon({ label, ground, ink }: NonNullable<Material["ribbon"]>): RendererNode {
  return box([text(label, { style: "BodySmallRegular", color: ink })], {
    modifiers: [width(124), background(ground, square()), padding(6, 0)],
    contentAlignment: "Center",
  });
}

/** The card's own edge (`--c-border` at `--c-bw`), drawn over everything like the CSS border. */
function edge({ ink, width: size }: NonNullable<Material["edge"]>): RendererNode {
  return box([], {
    modifiers: [fillWidth(), fillHeight(), ...inkOpacity(ink), border(size, ink.color, rounded(CARD_RADIUS))],
  });
}

/**
 * The flat card. Built only from what the Android (Compose) and iOS (SwiftUI)
 * hosts draw alike: Boxes that name their alignment (iOS centres a Box that
 * does not), offsets by padding on nodes without a fixed size (iOS puts
 * padding inside a fixed size, Android outside it), and no Row or Column
 * except the stripe's, spread with `SpaceBetween` (iOS adds its own gap
 * otherwise). The face tests pin all three.
 */
export function humanityFace({ name, state, fill: shown }: PocketFace): RendererNode {
  const material = materialOf(state);
  const candidate = state.kind === "candidate" ? state : null;
  const qrTop = material.ribbon === undefined ? QR_BOX.top : QR_UNDER_RIBBON;

  return box(
    [
      ...body(material.body),
      ...hairlines(),
      layer(print("wordmark.png", WORDMARK_CROP, material.wordmark), "BottomStart"),
      wordmarkSlices("wordmark-slices", opacity(alphaOf(material.wordmark))),
      at(print("mark.png", MARK, material.mark), MARK.top, MARK.left),
      at(inkText(name, "TitleMediumRegular", material.ink), NAME.top, NAME.left),
      at(inkText(faceStatusLabel(state).toUpperCase(), "BodySmallRegular", material.ink2), STATUS.top, STATUS.left),
      layer(print("qr.png", { width: QR_BOX.size, height: QR_BOX.size }, material.qr), "TopEnd", [
        paddingEach({ top: qrTop, end: QR_BOX.right, bottom: 0, start: 0 }),
      ]),
      ...(material.ribbon === undefined
        ? []
        : [layer(ribbon(material.ribbon), "TopEnd", [paddingEach({ top: RIBBON_TOP, end: 0, bottom: 0, start: 0 })])]),
      ...(candidate == null
        ? []
        : [
            layer(stripe(shown ?? progressShare(candidate.score, candidate.threshold), material.stripe), "TopStart", [
              paddingEach({ top: STRIPE_BOX.top, end: STRIPE_BOX.right, bottom: 0, start: STRIPE_BOX.left }),
            ]),
          ]),
      ...(material.edge === undefined ? [] : [edge(material.edge)]),
    ],
    {
      modifiers: [fillWidth(), fillHeight(), background("BgSurfaceMain", rounded(CARD_RADIUS))],
      contentAlignment: "TopStart",
    },
  );
}
