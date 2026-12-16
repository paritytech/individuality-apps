// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * The Humanity Pocket card's flat face, as a renderer tree: the card for a
 * host that draws no materials (shaders), and for one whose materials fail.
 *
 * It is the materials card at rest, without the light. It asks `lookOf` what
 * the card shows, like every surface, and takes its colours from the look's
 * design through `card-looks/flat.ts`, so a look is restyled in
 * `card-looks/designs.ts` once for both cards. Every part sits where the
 * materials card's art puts it (`card-looks/card-layout.ts`): the Polkadot mark in the
 * top-left corner, the name and the status line beside it, the QR glyph in
 * the top-right corner, a candidate's progress line under the status, the
 * wordmark large and bleeding off the bottom, and an overlay's tab or punch
 * at the boxes in `card-looks/designs.ts`.
 *
 * The vocabulary names no colours: nine theme tokens, opacity, borders,
 * Box/Row/Column layout and images. `flat.ts` reaches each colour by laying
 * tokens over the ground at an opacity, and the mark, the QR glyph, the
 * wordmark and the body's gradient are images from the worker archive
 * (`npm run humanity:pocket:images`), in the ground's near-black or the light
 * of `FgPrimary`, set to their strength with opacity. What cannot be said at
 * all is listed in `card-looks/README.md` ("The flat card") and in
 * `apps/humanity-worker/POCKET.md`.
 *
 * Built with the vendored renderer builders, so enum names and node shapes
 * are checked at compile time. One module for two surfaces: the worker sends
 * this tree live over the Pocket manager, and
 * `apps/humanity-app/scripts/write-pocket-faces.mts` writes the same trees to
 * `apps/humanity-worker/public/pocket/*.json`.
 *
 * Every string literal here is ASCII: the host reads worker JS as Latin-1.
 */
import {
  archive,
  background,
  border,
  box,
  circle,
  column,
  fillHeight,
  fillWidth,
  height,
  image,
  opacity,
  paddingEach,
  rounded,
  square,
  text,
  width,
  type ColorToken,
  type ContentAlignment,
  type Modifier,
  type RendererNode,
  type TypographyStyle,
} from "@humanity/shared/renderer/index.ts";

import { CAUTION_TAB, SUSPENDED_PUNCH } from "@humanity/shared/card-looks/designs.ts";
import {
  FLAT_CAUTION,
  FLAT_PUNCH,
  flatCardOf,
  flatPunchShadeOf,
  type FlatLayer,
  type FlatPrint,
} from "@humanity/shared/card-looks/flat.ts";
import { lookOf, type CardLook, type TenureGames } from "@humanity/shared/card-looks/look.ts";
import {
  CARD_RADIUS,
  MARK,
  NAME,
  QR_BOX,
  STATUS,
  STRIPE_BOX,
  STRIPE_WIDTH,
  WORDMARK_CROP,
} from "@humanity/shared/card-looks/card-layout.ts";
import { fitFlatName } from "@humanity/shared/pocket/flat-name.ts";
import { wordmarkSlices } from "@humanity/shared/pocket/wordmark-slices.ts";

/**
 * Where a person stands, as the Pocket card stores it: the card looks'
 * standing (`CardStanding`, what `lookOf` reads), with the detail the worker
 * and the debug panel keep beside it.
 *
 * `weeks` is the current streak of attended games; `tenureGames` is the total
 * of games attended while recognised (`Score.Participants`'
 * `attended_games_while_recognized`), which ranks a member's card
 * (`card-looks/tenure.ts`), or null where it is not known. A face stored by
 * an older build has no such field: `sanitizePocketFaceState` reads it as
 * null.
 */
export type PocketFaceState =
  | { kind: "not-enrolled" }
  | { kind: "devicehood" }
  | { kind: "candidate"; score: number; threshold: number }
  | { kind: "membership-ready"; weeks: number; tenureGames: TenureGames }
  | { kind: "member"; weeks: number; tenureGames: TenureGames }
  | { kind: "caution"; misses: number; allowedMisses: number; window?: number; tenureGames: TenureGames }
  | { kind: "suspended"; tenureGames: TenureGames };

export interface PocketFace {
  /** The DotNS username when there is one, otherwise a shortened address. */
  name: string;
  state: PocketFaceState;
  /**
   * The share of a candidate's progress line to draw, 0 to 1, when it is not
   * the standing's own: the worker eases the line towards `score / threshold`
   * one frame at a time, since the vocabulary has no animation of its own.
   */
  fill?: number;
}

/** The progress bar sits 1dp inside its channel, as the materials lay it. */
const BAR_INSET = 1;
/** A bar shorter than its own height fades in as a dot, as on the materials card. */
const BAR_HEIGHT = STRIPE_BOX.height - 2 * BAR_INSET;
/** How far the hole's lit lower rim and shaded upper rim show past it, at their widest (`SUSPENDED_PUNCH`). */
const RIM_LIT = Math.round(SUSPENDED_PUNCH.rim.width);
const RIM_SHADE = Math.round(SUSPENDED_PUNCH.shade.width);
/**
 * The cut corner's stair: rows this many dp tall, each this much wider than
 * the one above. Two stairs of 1 dp rows are most of Suspended's nodes, but
 * the gallery shows every cheaper corner worse: at 2 dp the lit edge is a
 * saw, and without the lit stair the cut all but vanishes into a dark body.
 */
const STAIR_STEP = 1;

/** Opacity as the protocol carries it: a whole number of 255ths. */
function alphaOf(alpha: number): number {
  return Math.round(Math.min(1, Math.max(0, alpha)) * 255);
}

/** The modifiers that draw at `alpha`; none for a solid one. */
function faded(alpha: number): Modifier[] {
  return alpha >= 1 ? [] : [opacity(alphaOf(alpha))];
}

function inkText(content: string, style: TypographyStyle, ink: FlatLayer): RendererNode {
  return text(content, { style, color: ink.token, modifiers: faded(ink.alpha) });
}

/** A layer of the face: full size, its content pinned to one corner. */
function layer(child: RendererNode, align: ContentAlignment, modifiers: Modifier[] = []): RendererNode {
  return box([child], { modifiers: [fillWidth(), fillHeight(), ...modifiers], contentAlignment: align });
}

/** A layer whose content starts `top` and `start` dp from the card's top-left corner. */
function at(child: RendererNode, top: number, start: number): RendererNode {
  return layer(child, "TopStart", [paddingEach({ top, end: 0, bottom: 0, start })]);
}

/** A layer whose content starts `top` dp down and ends `end` dp in from the card's right edge. */
function fromRight(child: RendererNode, top: number, end: number): RendererNode {
  return layer(child, "TopEnd", [paddingEach({ top, end, bottom: 0, start: 0 })]);
}

/** A token laid flat over the whole face. */
function fill({ token, alpha }: FlatLayer): RendererNode {
  return box([], { modifiers: [fillWidth(), fillHeight(), ...faded(alpha), background(token)] });
}

/** A solid rectangle of `token`, in `shape`. */
function patch(size: { width: number; height: number }, token: ColorToken, shape = square(), alpha = 1): RendererNode {
  return box([], { modifiers: [width(size.width), height(size.height), ...faded(alpha), background(token, shape)] });
}

/** An image from the worker archive at a fixed size and strength. */
function print(file: string, size: { width: number; height: number }, strength: number): RendererNode {
  return image(archive(`pocket/${file}`), {
    fit: "Contain",
    modifiers: [width(size.width), height(size.height), ...faded(strength)],
  });
}

/** A dark or light print's file: `mark.png` or `mark-light.png`. */
const toned = (name: string, { tone }: FlatPrint) => `${name}${tone === "light" ? "-light" : ""}.png`;

/** An image stretched over the whole card: the body's gradient (`shade.png`) or its sheen (`sheen.png`). */
function overCard(file: string, strength: number): RendererNode[] {
  if (strength <= 0) return [];
  return [image(archive(`pocket/${file}`), { fit: "Fill", modifiers: [fillWidth(), fillHeight(), ...faded(strength)] })];
}

/** The wordmark, bleeding off the bottom: the crop and the slices past it. */
function wordmark(strength: number | null): RendererNode[] {
  if (strength === null || strength <= 0) return [];
  return [
    layer(print("wordmark.png", WORDMARK_CROP, strength), "BottomStart"),
    wordmarkSlices("wordmark-slices", opacity(alphaOf(strength))),
  ];
}

/**
 * A candidate's progress line: one continuous bar in a channel, under the
 * status line. The vocabulary has no fractional widths, so the channel is
 * laid out for the narrowest card (`STRIPE_WIDTH`) and the bar is a whole
 * number of dp of it.
 */
function progressLine(share: number, track: FlatLayer, bar: FlatLayer): RendererNode {
  const room = STRIPE_WIDTH - 2 * BAR_INSET;
  const run = Math.round(Math.min(1, Math.max(0, Number.isFinite(share) ? share : 0)) * room);
  const channel = patch({ width: STRIPE_WIDTH, height: STRIPE_BOX.height }, track.token, rounded(4), track.alpha);
  if (run === 0) return channel;
  // Shorter than the bar is tall, it is a dot fading in, as on the materials card.
  const length = Math.max(run, BAR_HEIGHT);
  const strength = bar.alpha * Math.min(1, run / BAR_HEIGHT);
  const lit = box([patch({ width: length, height: BAR_HEIGHT }, bar.token, rounded(3), strength)], {
    modifiers: [paddingEach({ top: 0, end: 0, bottom: 0, start: BAR_INSET })],
  });
  return box([channel, lit], { contentAlignment: "CenterStart" });
}

/**
 * Caution's tab (`CAUTION_TAB`): the white vinyl folded over the right edge,
 * the amber field printed on it, and the "!". The vocabulary rounds all four
 * corners or none, so each part is a rounded box with a square one over its
 * right-hand corners, where the card's edge cuts it.
 */
function cautionTab(): RendererNode[] {
  const { shape, field, glyph } = CAUTION_TAB;
  const folded = (part: { x: number; y: number; height: number; radius: number }, token: ColorToken) => [
    fromRight(patch({ width: -part.x, height: part.height }, token, rounded(part.radius)), part.y, 0),
    fromRight(patch({ width: part.radius, height: part.height }, token), part.y, 0),
  ];
  const stroke = Math.round(glyph.size / 3);
  const end = Math.round(-glyph.x - stroke / 2);
  const { token, alpha } = FLAT_CAUTION.symbol;
  return [
    ...folded(shape, FLAT_CAUTION.vinyl),
    ...folded(field, FLAT_CAUTION.field),
    // The "!": a rounded bar and a dot, where `art.ts` draws them.
    fromRight(
      patch({ width: stroke, height: Math.round(glyph.size * 0.8) }, token, rounded(Math.round(stroke / 2)), alpha),
      Math.round(glyph.y - glyph.size * 0.62),
      end,
    ),
    fromRight(patch({ width: stroke, height: stroke }, token, circle(), alpha), Math.round(glyph.y + glyph.size * 0.5 - stroke / 2), end),
  ];
}

/**
 * Suspended's punch (`SUSPENDED_PUNCH`): the hole, its lit lower rim and
 * shaded upper rim (a faint light edge on a black card), and the cut corner with its lit edge. Nothing can be
 * taken out of a flat card, so both are painted in the Pocket's ground
 * (`FLAT_PUNCH`). The rims are the hole's own circle, under it and moved
 * down (lit) or up (in shade), so a crescent of each shows. The cut is a 45
 * degree line the vocabulary cannot draw, so it is a stair of `STAIR_STEP`
 * rows, each as wide as the cut is at that height, in a column against the
 * bottom-right corner, over a lit stair a little wider.
 */
function suspendedPunch(look: CardLook): RendererNode[] {
  const { hole, cut } = SUSPENDED_PUNCH;
  const size = 2 * hole.radius;
  const end = -hole.x - hole.radius;
  const top = hole.y - hole.radius;
  const ring = (lower: number, ink: FlatLayer) =>
    fromRight(patch({ width: size, height: size }, ink.token, circle(), ink.alpha), top + lower, end);
  const stair = (extra: number, token: ColorToken, alpha: number) =>
    layer(
      column(
        Array.from({ length: cut / STAIR_STEP }, (_, row) =>
          patch({ width: (row + 1) * STAIR_STEP + extra, height: STAIR_STEP }, token),
        ),
        { modifiers: faded(alpha), horizontalAlignment: "End", verticalArrangement: "SpaceBetween" },
      ),
      "BottomEnd",
    );
  return [
    ring(-RIM_SHADE, flatPunchShadeOf(look)),
    ring(RIM_LIT, FLAT_PUNCH.rim),
    fromRight(patch({ width: size, height: size }, FLAT_PUNCH.hole, circle()), top, end),
    // Wider by a step less one, so its rows overlap and the lit edge stays a line.
    stair(RIM_LIT + STAIR_STEP - 1, FLAT_PUNCH.rim.token, FLAT_PUNCH.rim.alpha),
    stair(0, FLAT_PUNCH.hole, 1),
  ];
}

/**
 * A member's lit edge: the hairline the body material lights round a metal
 * card, as a 1dp `FgPrimary` border faintly over the card's corners, so a
 * member's flat card reads finished where a candidate's plastic has none.
 */
const EDGE_ALPHA = 0.25;
function litEdge(): RendererNode {
  return box([], { modifiers: [fillWidth(), fillHeight(), opacity(alphaOf(EDGE_ALPHA)), border(1, "FgPrimary", rounded(CARD_RADIUS))] });
}

/**
 * The flat card. Built only from what the Android (Compose) and iOS (SwiftUI)
 * hosts draw alike: Boxes that name their alignment (iOS centres a Box that
 * does not), offsets by padding on nodes without a fixed size (iOS puts
 * padding inside a fixed size, Android outside it), and Rows and Columns
 * spread with `SpaceBetween` and no size of their own, so neither host adds a
 * gap. The face tests pin all three.
 */
export function humanityFace({ name, state, fill: shown }: PocketFace): RendererNode {
  const look = lookOf(state);
  const flat = flatCardOf(look);

  return box(
    [
      ...flat.body.map(fill),
      ...overCard("shade.png", flat.shade),
      ...overCard("sheen.png", flat.sheen),
      ...wordmark(flat.wordmark),
      at(print(toned("mark", flat.mark), MARK, flat.mark.alpha), MARK.top, MARK.left),
      at(inkText(fitFlatName(name), "TitleMediumRegular", flat.name), NAME.top, NAME.left),
      ...(look.status === null || flat.status === null
        ? []
        : [at(inkText(look.status.toUpperCase(), "BodySmallRegular", flat.status), STATUS.top, STATUS.left)]),
      fromRight(print(toned("qr", flat.qr), { width: QR_BOX.size, height: QR_BOX.size }, flat.qr.alpha), QR_BOX.top, QR_BOX.right),
      ...(flat.progress === null
        ? []
        : [at(progressLine(shown ?? look.progress ?? 0, flat.progress.track, flat.progress.bar), STRIPE_BOX.top, STRIPE_BOX.left)]),
      ...(look.stage === "member" ? [litEdge()] : []),
      ...(look.overlay === "caution" ? cautionTab() : []),
      ...(look.overlay === "suspended" ? suspendedPunch(look) : []),
    ],
    {
      modifiers: [fillWidth(), fillHeight(), background("BgSurfaceMain", rounded(CARD_RADIUS))],
      contentAlignment: "TopStart",
    },
  );
}
