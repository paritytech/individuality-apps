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
 * showing, and a swap from one to the next moves nothing. The one exception
 * is the blueprint's wordmark (`BLUEPRINT_WORDMARK`).
 *
 * The materials card is the reference: its art is a canvas drawing
 * (`art.ts`) that places each part at exactly these numbers. The flat card
 * and the blueprint are renderer trees, which place text by its box rather
 * than its baseline and images by whole dp, so they carry their own offsets
 * for the same spots (`NAME.top`, `STATUS.top`).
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
 * Past the widest phone's column the wordmark fades out over this many dp
 * (`art.ts`), so a wider card sees it end softly rather than at a hard edge.
 * Short, as the art is a host image of at most 64 KiB: a 24dp fade, on an
 * art as much wider, put a caution or suspended card past it at the full
 * scale (`HOST_ART`), and this one costs about 1 KiB.
 */
export const WORDMARK_FADE = 7;
/**
 * The card art's canvas, drawn from the card's top-left: wider than any
 * Pocket column, the wordmark's fade and 1dp of nothing past it. A card wider
 * still reads the art's last column again past it, which is black.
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
 * The name beside the mark and the status word under it. The art sets the
 * type (`size`, `tracking`, `baseline`, in Inter): the name in Inter Medium at
 * 21 and the status in Inter Regular at 12. The flat card follows the art as
 * closely as the host's text presets let it: its name is `TitleMediumRegular`
 * (Inter Regular 16 on the phone, as the SDK has no preset between 16 and the
 * bold 32 of `HeadlineLarge`) and its status `BodySmallRegular`, which is the
 * art's exactly. `top` is where the flat card's `Text` starts, so that its
 * baseline lands on the art's (measured on Android).
 */
export const NAME = { left: 68, baseline: 38, size: 21, tracking: 0, top: 20 } as const;
export const STATUS = { left: 69, baseline: 56, size: 12, tracking: 0.4, top: 44 } as const;

/** The QR glyph's box (`card-looks/assets/qr-code.svg`, a 24-unit icon, squared), anchored to the top-right corner. */
export const QR_BOX = { right: 16, top: 16, size: 26 } as const;

/**
 * Room for the name on the narrowest card: from beside the mark to 10dp short
 * of the QR glyph. A longer name is cut short with an ellipsis.
 */
export const NAME_ROOM = CARD_MIN_WIDTH - NAME.left - QR_BOX.right - QR_BOX.size - 10;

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
 * The part of the wordmark every card shows, as the flat card draws it: one
 * image from just above the wordmark's tallest letter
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
 *
 * TODO: once the Android host clips such an image, draw the whole wordmark as
 * one image here and on the blueprint, in place of these, the crop and
 * `BLUEPRINT_WORDMARK`: https://github.com/paritytech/trinity-user-agents/issues/2827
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

/**
 * The wordmark as the blueprint draws it: one image, cropped where a card
 * this wide cuts the wordmark off, and stretched or shrunk in proportion to
 * the card's width. So the letters are the real card's size only on a card
 * this wide, about the middle of the phones', and move a little on others when
 * the real card takes over: fine for a placeholder, and it saves the slices.
 *
 * TODO: once the Android host clips an image wider than its card, draw the
 * whole wordmark at its real size, so it matches the materials card exactly on
 * every phone: https://github.com/paritytech/trinity-user-agents/issues/2827
 */
export const BLUEPRINT_WORDMARK = { file: "blueprint-wordmark-crop.png", width: 370, height: WORDMARK_CROP.height } as const;
