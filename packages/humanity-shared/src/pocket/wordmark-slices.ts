// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * The rest of the wordmark, past the narrowest card, as the flat card draws
 * it: a row of the slices in `folder` (`WORDMARK_SLICES`),
 * from the crop's right edge to the wordmark's end, run off the card's right
 * edge as the materials' art does. One image can replace the row once the
 * Android host clips an image wider than its card:
 * https://github.com/paritytech/trinity-user-agents/issues/2827
 *
 * The row has no width of its own, so both hosts lay its slices side by side
 * with no gap whatever arrangement it names; it names `SpaceBetween` only to
 * hold to the face rules. The layer takes `minWidth(0)`: SwiftUI's flexible
 * frame otherwise grows to the row's width, and the card with it.
 */
import {
  archive,
  box,
  fillHeight,
  fillWidth,
  height,
  image,
  minWidth,
  paddingEach,
  row,
  width,
  type Modifier,
  type RendererNode,
} from "@humanity/shared/renderer/index.ts";

import { WORDMARK_CROP, WORDMARK_SLICES } from "@humanity/shared/card-looks/card-layout.ts";

export function wordmarkSlices(folder: string, strength: Modifier): RendererNode {
  const slices = WORDMARK_SLICES.map((slice) =>
    image(archive(`pocket/${folder}/${slice.file}`), {
      fit: "Fill",
      modifiers: [width(slice.width), height(slice.height)],
    }),
  );
  return box([row(slices, { modifiers: [strength], verticalAlignment: "Bottom", horizontalArrangement: "SpaceBetween" })], {
    modifiers: [fillWidth(), minWidth(0), fillHeight(), paddingEach({ top: 0, end: 0, bottom: 0, start: WORDMARK_CROP.width })],
    contentAlignment: "BottomStart",
  });
}
