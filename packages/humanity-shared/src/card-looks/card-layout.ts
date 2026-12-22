// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Where everything sits on a Humanity card, in dp from its top-left corner.
 *
 * Every surface reads its geometry from here: the Pocket card as a blueprint
 * while it is being prepared (`pocket/card-blueprint.ts`), with materials
 * where the host draws them and flat where it does not
 * (`pocket/humanity-face.ts`), and the app's own card. So the mark, the name,
 * the QR glyph and the wordmark sit in the same place whichever one is
 * showing, and a swap from one to the next moves nothing.
 *
 * The materials card is the reference. Its fixed parts are images made at
 * exactly these numbers (`MASKS` in `layers.ts`, `npm run
 * humanity:pocket:images`), and its name and status are the host's own text.
 * A renderer tree places text by its box rather than its baseline, so the text
 * carries its box's offset too (`NAME.top`, `STATUS.top`).
 */

/** Pocket cards are this tall on every host; their width is the column's. */
export const CARD_HEIGHT = 234;
/** The host clips the face to these corners. */
export const CARD_RADIUS = 24;
/** The narrowest Pocket column: anything fixed-width is laid out for it. */
export const CARD_MIN_WIDTH = 330;
/** The widest phone's Pocket column: the wordmark runs whole to here. */
export const CARD_PHONE_MAX_WIDTH = 412;
/**
 * Past the widest phone's column the wordmark fades out over this many dp,
 * so a wider card sees it end softly rather than at a hard edge.
 */
export const WORDMARK_FADE = 7;
/**
 * The wordmark images' width, from the card's left edge: wider than any
 * Pocket column, the wordmark's fade and 1dp of nothing past it. A card wider
 * still reads the image's last column again past it, which is black.
 */
export const ART_WIDTH = CARD_PHONE_MAX_WIDTH + WORDMARK_FADE + 1;
/** The inset of everything from the card's edges. */
export const EDGE = 16;

/**
 * The Polkadot mark in the top-left corner (`card-looks/assets/polkadot-mark.svg`,
 * 58x65), drawn 44dp tall.
 */
export const MARK = { left: 16, top: 14, width: 39, height: 44, scale: 44 / 65 } as const;

/**
 * The name beside the mark and the status word under it, on every surface: the
 * host's own text, in its presets (`style`), so it is set in the phone's type
 * and read by its screen reader. `family`, `weight` and `size` say what a
 * preset is on the phone, for the surfaces that set the type themselves (the
 * app's card and the gallery): change them with `style`.
 *
 * `top` is where the `Text` node starts, and `baseline` where its baseline
 * lands (measured on Android).
 */
export const NAME = {
  left: 68,
  top: 20,
  baseline: 38,
  style: "TitleMediumRegular",
  family: "Manrope",
  weight: 600,
  size: 16,
} as const;
export const STATUS = {
  left: 69,
  top: 44,
  baseline: 56,
  style: "BodySmallRegular",
  family: "Inter",
  weight: 400,
  size: 12,
} as const;

/** The QR glyph's box (`card-looks/assets/qr-code.svg`, a 24-unit icon, squared), anchored to the top-right corner. */
export const QR_BOX = { right: 16, top: 16, size: 26 } as const;

/**
 * Room for the name on the narrowest card: from beside the mark to 10dp short
 * of the QR glyph. A longer name is cut short with an ellipsis.
 */
export const NAME_ROOM = CARD_MIN_WIDTH - NAME.left - QR_BOX.right - QR_BOX.size - 10;

/**
 * Where the materials card's name and status are read from the picture of the
 * children under it: from beside the mark to short of the QR glyph (`right` is
 * the inset from the card's right edge), above the progress line. The
 * children lay the text on a solid ground here and draw nothing else in it
 * (`pocket/card-blueprint.ts`), so anything brighter than the ground is text.
 */
export const TEXT_BOX = { left: 66, top: 12, right: QR_BOX.right + QR_BOX.size + 8, height: 52 } as const;

/**
 * A candidate's stripe, under the status word: from the name's left edge,
 * stretched across the card to short of the QR glyph's column.
 */
export const STRIPE_BOX = { left: NAME.left, right: QR_BOX.right + QR_BOX.size + 16, top: 66, height: 7 } as const;
/** The progress line's length on the narrowest card, which the flat card draws it at. */
export const STRIPE_WIDTH = CARD_MIN_WIDTH - STRIPE_BOX.left - STRIPE_BOX.right;

/**
 * The Polkadot wordmark (`card-looks/assets/wordmark-dark.svg`, 420.362x90.5553),
 * large and bleeding off the card's left edge and bottom: `left` and `top` are
 * where its box starts, `height` is its drawn height.
 */
export const WORDMARK = { left: -30, top: CARD_HEIGHT - 100, height: 118 } as const;

/** The wordmark's drawn width: its SVG's 420.362 units at its drawn height. */
const WORDMARK_WIDTH = Math.ceil((420.362 * WORDMARK.height) / 90.5553);

/**
 * The part of the wordmark every card shows, as the flat card and the
 * blueprint draw it: one image from just above the wordmark's tallest letter
 * down to the card's bottom, from the card's left edge across the narrowest
 * card.
 */
const WORDMARK_CROP_TOP = WORDMARK.top - 4;
export const WORDMARK_CROP = {
  top: WORDMARK_CROP_TOP,
  width: CARD_MIN_WIDTH,
  height: CARD_HEIGHT - WORDMARK_CROP_TOP,
} as const;

/**
 * The rest of the wordmark, past the crop: slices `width` dp wide, laid side
 * by side in a row that starts at the crop's right edge.
 *
 * A card wider than the narrowest shows more of the wordmark, and the Android
 * host fits an image into the space its card leaves it rather than letting it
 * run off the edge: one image wider than the card would be squeezed whole. A
 * row of narrow slices fits instead: every slice the card has room for is
 * drawn in place, and the one the card's right edge cuts through is squeezed
 * by at most its own width, where the card clips anyway.
 */
const SLICE_WIDTH = 12;
export const WORDMARK_SLICES = Array.from(
  { length: Math.ceil((WORDMARK.left + WORDMARK_WIDTH - WORDMARK_CROP.width) / SLICE_WIDTH) },
  (_, index) => ({
    file: `${String(index).padStart(2, "0")}.png`,
    start: WORDMARK_CROP.width + index * SLICE_WIDTH,
    width: SLICE_WIDTH,
    height: WORDMARK_CROP.height,
  }),
);
