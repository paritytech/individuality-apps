// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * The Pocket card while it is being prepared: a blueprint of the card, drawn
 * in hairlines on the screen's own ground.
 *
 * It stands in for the card until there is one to show: from the moment the
 * card is added (it is the card's published preview), while the first read of
 * the person's standing is under way or has failed, and while the person has
 * not shared who they are. It shows nothing about anyone, only the card's
 * construction: a drafting grid with guide circles, a ruler along the top,
 * and the card's own parts traced in outline where `card-looks/card-layout.ts` puts them
 * (the Polkadot mark, the QR glyph, the wordmark bleeding off the bottom
 * and sides), so
 * the real card lands on its own drawing. The wordmark alone scales with the
 * card's width (`BLUEPRINT_WORDMARK`), so its letters can move a little then,
 * until the Android host clips an image wider than its card:
 * https://github.com/paritytech/trinity-user-agents/issues/2827
 *
 * Lines and circles are Boxes in `FgPrimary` at low opacity, so they follow
 * the theme. The traced parts are curves, which a face cannot draw, so they
 * are white line images from the worker archive
 * (`npm run humanity:pocket:images`); an image takes no colour token, so on a
 * light theme they would not show.
 *
 * Keep in step with the Polkadot app: its iOS and Android apps bundle a copy
 * of the generated `blueprint.json` and `blueprint-*` images
 * (`AssetPinnedPocketCards` in `trinity-user-agents`) and draw it until the
 * worker first draws, so the card does not change when the worker takes over.
 * After a change here, copy the new files there; until an app release carries
 * them, the app draws its old copy first. Give a changed image a new name: the
 * app finds these images by path, so one that keeps its name can go on showing
 * the old picture.
 *
 * Built from the layouts both hosts draw alike, as the flat card is
 * (`humanity-face.ts`): Boxes that name their alignment, padding only on nodes
 * without a fixed size, and the one Row spread with `SpaceBetween`.
 */
import {
  archive,
  background,
  border,
  box,
  circle,
  fillHeight,
  fillWidth,
  height,
  image,
  opacity,
  paddingEach,
  rounded,
  row,
  width,
  type ContentAlignment,
  type Modifier,
  type RendererNode,
} from "@humanity/shared/renderer/index.ts";

import {
  BLUEPRINT_WORDMARK,
  CARD_HEIGHT,
  CARD_RADIUS,
  EDGE,
  MARK,
  QR_BOX,
} from "@humanity/shared/card-looks/card-layout.ts";

/** How strongly each kind of line is drawn, 0 to 1. */
const INK = {
  /** The card's outline. */
  edge: 0.22,
  /** The grid, and the circles centred on the card. */
  grid: 0.06,
  /** The guide circle and cross around the mark, and the ruler. */
  guide: 0.12,
  mark: 0.5,
  qr: 0.35,
  wordmark: 0.18,
} as const;

/** The guide circle around the mark, and the cross through its centre. */
const MARK_GUIDE = 60;
const MARK_CENTRE = { x: MARK.left + Math.round(MARK.width / 2), y: MARK.top + MARK.height / 2 } as const;
/** The circles centred on the card, like an icon template's. */
const CIRCLES = [116, 204] as const;
/** The ruler along the top: a tick every few dp, every fifth one long. */
const TICKS = 27;
const TICK = { short: 6, long: 10 } as const;

/** Opacity as the protocol carries it: a whole number of 255ths. */
const alpha = (share: number): Modifier => opacity(Math.round(share * 255));

/** A layer of the blueprint: full size, its content pinned to one corner. */
function layer(child: RendererNode, align: ContentAlignment, modifiers: Modifier[] = []): RendererNode {
  return box([child], { modifiers: [fillWidth(), fillHeight(), ...modifiers], contentAlignment: align });
}

/** A 1dp line across the whole card, `top` dp down. */
function across(top: number, share: number): RendererNode {
  const line = box([], { modifiers: [fillWidth(), height(1), alpha(share), background("FgPrimary")] });
  return layer(line, "TopStart", [paddingEach({ top, end: 0, bottom: 0, start: 0 })]);
}

/** A 1dp line down the whole card, from the side `align` names, `inset` dp in. */
function down(align: ContentAlignment, inset: number, share: number): RendererNode {
  const line = box([], { modifiers: [width(1), fillHeight(), alpha(share), background("FgPrimary")] });
  const end = align === "TopEnd" ? inset : 0;
  const start = align === "TopStart" ? inset : 0;
  return layer(line, align, [paddingEach({ top: 0, end, bottom: 0, start })]);
}

/** A circle's outline, `size` dp across. */
function ring(size: number, share: number): RendererNode {
  return box([], { modifiers: [width(size), height(size), alpha(share), border(1, "FgPrimary", circle())] });
}

/** A line `length` dp long, across or down, at a spot of the card. */
function stroke(
  { top, start }: { top: number; start: number },
  { across: long, down: tall }: { across: number; down: number },
  share: number,
): RendererNode {
  const line = box([], { modifiers: [width(long), height(tall), alpha(share), background("FgPrimary")] });
  return layer(line, "TopStart", [paddingEach({ top, end: 0, bottom: 0, start })]);
}

/** The grid: the card's quarters across, its edges' insets and its centre down. */
function grid(): RendererNode[] {
  const quarter = (n: number) => Math.round((CARD_HEIGHT * n) / 4);
  return [
    across(quarter(1), INK.grid),
    across(quarter(2), INK.grid),
    across(quarter(3), INK.grid),
    down("TopStart", EDGE, INK.grid),
    down("TopCenter", 0, INK.grid),
    down("TopEnd", EDGE, INK.grid),
    ...CIRCLES.map((size) => layer(ring(size, INK.grid), "Center")),
  ];
}

/** The guide circle around the mark and the cross through its centre. */
function markGuide(): RendererNode[] {
  const half = MARK_GUIDE / 2;
  const reach = half + 6;
  return [
    layer(ring(MARK_GUIDE, INK.guide), "TopStart", [
      paddingEach({ top: MARK_CENTRE.y - half, end: 0, bottom: 0, start: MARK_CENTRE.x - half }),
    ]),
    stroke({ top: MARK_CENTRE.y, start: 0 }, { across: MARK_CENTRE.x + reach, down: 1 }, INK.guide),
    stroke({ top: 0, start: MARK_CENTRE.x }, { across: 1, down: MARK_CENTRE.y + reach }, INK.guide),
  ];
}

/** The ruler along the top edge, spread across the card's width between its insets. */
function ruler(): RendererNode {
  const ticks = Array.from({ length: TICKS }, (_, index) =>
    box([], {
      modifiers: [width(1), height(index % 5 === 0 ? TICK.long : TICK.short), alpha(INK.guide), background("FgPrimary")],
    }),
  );
  return layer(
    row(ticks, { modifiers: [fillWidth()], verticalAlignment: "Top", horizontalArrangement: "SpaceBetween" }),
    "TopStart",
    [paddingEach({ top: 0, end: EDGE, bottom: 0, start: EDGE })],
  );
}

/** The card's parts traced in outline, where the real card draws them (the wordmark: `BLUEPRINT_WORDMARK`). */
function parts(): RendererNode[] {
  const traced = (file: string, size: { width: number; height: number }, share: number) =>
    image(archive(`pocket/${file}`), {
      fit: "Contain",
      modifiers: [width(size.width), height(size.height), alpha(share)],
    });
  // No height of its own, so the host keeps the image's proportions at the card's width.
  const wordmark = image(archive(`pocket/${BLUEPRINT_WORDMARK.file}`), {
    fit: "Contain",
    modifiers: [fillWidth(), alpha(INK.wordmark)],
  });
  return [
    layer(wordmark, "BottomStart"),
    layer(traced("blueprint-mark.png", MARK, INK.mark), "TopStart", [
      paddingEach({ top: MARK.top, end: 0, bottom: 0, start: MARK.left }),
    ]),
    layer(traced("blueprint-qr.png", { width: QR_BOX.size, height: QR_BOX.size }, INK.qr), "TopEnd", [
      paddingEach({ top: QR_BOX.top, end: QR_BOX.right, bottom: 0, start: 0 }),
    ]),
  ];
}

/** The card while it is being prepared. The same for everyone, so it shows nothing about anyone. */
export function blueprintFace(): RendererNode {
  const edge = box([], {
    modifiers: [fillWidth(), fillHeight(), alpha(INK.edge), border(1, "FgPrimary", rounded(CARD_RADIUS))],
  });
  return box([...grid(), ...markGuide(), ruler(), ...parts(), edge], {
    modifiers: [fillWidth(), fillHeight(), background("BgSurfaceMain", rounded(CARD_RADIUS))],
    contentAlignment: "TopStart",
  });
}
