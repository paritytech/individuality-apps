// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * How each aspect of a card looks: plain data, no drawing.
 *
 * A look (`look.ts`) says which card someone has; this module says what that
 * card is made of. Each aspect has its own entry, so one can be restyled
 * without touching the others:
 *
 * - **body**: the card's material, `PLASTIC` before membership and each
 *   rank's metal after it: its family's (`FAMILY_DESIGNS`) in its own style
 *   (`RANK_STYLES`), as `RANK_DESIGNS`;
 * - **ink**: the name, status line and QR glyph, a satin ink on every card
 *   (`INK`);
 * - **mark**: the Polkadot mark, printed before membership and foil after it,
 *   catching the rank's colour when the card is tilted the right way;
 * - **wordmark**: raised out of a member's metal (the body's `relief`),
 *   printed on a candidate's plastic in an ink that darkens with progress
 *   (`CANDIDATE_PRINT`), absent from the device card;
 * - **progress line**: a candidate's, inlaid in the card (`PROGRESS_LINE`);
 * - **overlays**: Caution's tab (`CAUTION_TAB`) and Suspended's punched hole
 *   and cut corner (`SUSPENDED_PUNCH`), each with the box its mask is drawn
 *   in;
 * - **coat**: the clear coat's highlight, each card's `coat` at the
 *   sharpness every card shares (`COAT`).
 *
 * The values are Philip's picks from the card explorer (see `README.md`),
 * but for two later decisions, made for legibility: the dark silver is darker
 * and its coloured sheens fainter than the explorer's (`DARK_SILVER`, Strong's
 * and Enduring's sheens, Reliable's own lighter `base`), so its white ink
 * reads at 4:1; and the silvers' foil mark is a mid grey (`SILVER_MARK`), so
 * it reads at rest. `apps/humanity-app/docs/card-tenure-ranks.md` has both.
 * `layers.ts` turns them into materials, `npm run humanity:pocket:images` draws
 * the overlays' masks from their shapes, and `flat.ts` turns them into the flat card's tokens. Every colour is
 * `#RRGGBB`.
 */
import { CARD_HEIGHT } from "@humanity/shared/card-looks/card-layout.ts";
import type { CardLook } from "@humanity/shared/card-looks/look.ts";
import {
  FIRST_RANK,
  TENURE_RANKS,
  type TenureFamily,
  type TenureRank,
  type TenureRankId,
} from "@humanity/shared/card-looks/tenure.ts";

/** A colour and how strongly it is applied, 0 to 1. */
export type Tinted = readonly [colour: string, amount: number];

/** The card's material (`materials/card-body.glsl`). */
export interface Body {
  /** The field's colour at the top left, and at the bottom right. */
  readonly tint: string;
  readonly tint2: string;
  /** One broad, soft sheen that moves with the tilt. */
  readonly sheen: Tinted;
  /** Matte, 0 (polished) to 1 (frosted). */
  readonly frost: number;
  /** How far the wordmark stands out of the body; 0 for none, negative for pressed in. */
  readonly relief: number;
  /** Effects kept for the ranks to come (none of today's uses them): an iridescent arc, an inner glow, a thin film. */
  readonly arc: number;
  readonly glow: Tinted;
  readonly film: number;
}

/** The Polkadot mark. */
export interface Mark {
  readonly colour: string;
  /** Hot-foil metal, or printed. */
  readonly foil: boolean;
  /** The colour a foil mark turns to when the card is tilted the right way, or none. */
  readonly catch: string | null;
}

/** One card's materials and colours. */
export interface CardDesign {
  readonly body: Body;
  /** The name, status line and the progress line's surround. */
  readonly ink: string;
  readonly mark: Mark;
  readonly qr: string;
  /** The clear coat's highlight. */
  readonly coat: number;
  /** A polka stipple of dots raised out of the body (the body material draws it), 0 for none. */
  readonly stipple: number;
}

/** The light follows tilt eased in around the resting pose, never flat, with a slow idle drift. */
export const TILT = { amount: 0.7, rangeDegrees: 22, restPitchDegrees: 40, tail: 0.18, drift: 0.04 } as const;

/**
 * The satin ink every card prints its name, status line and QR glyph in: a
 * soft sheen of its own that slides across it with the tilt. `grain` is the
 * ink's texture, heavier on the name than on the finer QR glyph.
 */
export const INK = {
  satin: 0.6,
  name: { amount: 0.92, grain: 0.5 },
  qr: { amount: 0.9, grain: 0.3 },
  /** The status line is drawn at this share of the name's ink (in the art's red channel). */
  status: 0.7,
} as const;

/** `#RRGGBB` mixed from `a` to `b` by `k`, rounded per channel as the explorer did. */
export function mixHex(a: string, b: string, k: number): string {
  const channel = (hex: string, at: number) => Number.parseInt(hex.slice(at, at + 2), 16);
  return `#${[1, 3, 5]
    .map((at) => Math.round(channel(a, at) * (1 - k) + channel(b, at) * k).toString(16).padStart(2, "0"))
    .join("")}`.toUpperCase();
}

const NO_GLOW: Tinted = ["#FFFFFF", 0];

/**
 * The card before membership, for a device and a candidate alike: white
 * matte plastic, a neutral grey mark printed rather than foiled, no relief
 * (embossing is kept for members), and a faint clear coat.
 */
export const PLASTIC: CardDesign = {
  body: { tint: "#F4F5F6", tint2: "#E2E3E5", sheen: ["#7E838B", 0.06], frost: 0.9, relief: 0, arc: 0, glow: NO_GLOW, film: 0 },
  ink: "#2E3036",
  mark: { colour: "#7E838B", foil: false, catch: null },
  qr: "#9CA1AA",
  coat: 0.12,
  stipple: 0,
};

/**
 * A candidate's wordmark, printed flat on the plastic in an ink that darkens
 * with progress `p` (0 to 1): from a faint grey to a clear dark grey, and
 * from thin to full. A touch of foil gives it a sheen unlike the card's.
 */
export const CANDIDATE_PRINT = {
  from: "#C3C6CA",
  to: "#62666E",
  amount: { from: 0.55, to: 0.9 },
  grain: 0.45,
  foil: 0.18,
} as const;

/** The wordmark's print at progress `p`, clamped to 0..1. */
export function candidatePrint(p: number): { colour: string; amount: number; grain: number; foil: number } {
  const t = Math.min(1, Math.max(0, Number.isFinite(p) ? p : 0));
  const { from, to, amount, grain, foil } = CANDIDATE_PRINT;
  return { colour: mixHex(from, to, t), amount: amount.from + (amount.to - amount.from) * t, grain, foil };
}

/**
 * A candidate's progress line (`materials/card-progress.glsl`): one
 * continuous line under the status, in `STRIPE_BOX`, inlaid in the card as a
 * shallow channel with an enamel bar laid into it to the share reached.
 */
export const PROGRESS_LINE = { colour: "#5A5F67", depth: 1, sheen: 0.6 } as const;

/**
 * What sets one rank's card apart from the other cards of its family: the
 * family's metal (`FAMILY_DESIGNS`, picked by the rank's `family` in
 * `tenure.ts`) is the rest.
 */
export interface RankStyle {
  /** The one broad sheen: white, or the rank's own colour, and how strong. */
  readonly sheen: Tinted;
  /**
   * The rank's colour, or none for a plain card of its family: a cast in the
   * body (silver and dark silver), and what the foil mark catches when the
   * card is tilted the right way.
   */
  readonly colour?: string;
  /**
   * The family's base metal (`tint` and `tint2` before the rank's cast) where
   * this rank's is its own: Reliable's dark silver is a step lighter than
   * Strong's and Enduring's, so the step down to Veteran's black stays seen.
   */
  readonly base?: { readonly tint: string; readonly tint2: string };
  /**
   * Any of the family's other values this rank draws differently, laid over
   * the family's design: its ink, say, where its body needs one of its own.
   */
  readonly overrides?: Partial<Omit<CardDesign, "body">>;
}

/**
 * A family's body from its base metal, `tint` and `tint2`, with the rank's
 * colour cast into it: `light` of the way to it at the top left, `shade` at
 * the bottom right.
 */
function cast(base: { tint: string; tint2: string }, colour: string | undefined, light: number, shade: number) {
  return colour === undefined
    ? base
    : { tint: mixHex(base.tint, colour, light), tint2: mixHex(base.tint2, colour, shade) };
}

/** Mid silver's base metal. */
const SILVER = { tint: "#C9CDD2", tint2: "#8E939A" } as const;
/**
 * Mid silver's foil mark: dark enough that it reads at rest as a mid grey
 * (about `#9DA3AB`, 2:1 on the metal), where the first pass's near-white foil
 * (`#E3E6EA`) all but vanished. The foil's sweep lifts it, so the argument is
 * darker than what shows; tilted, it still catches the rank's colour.
 */
const SILVER_MARK = "#565C64";

/**
 * Mid silver, brushed, with the rank's sheen and a mark that catches its
 * colour. The mark reads at rest before it catches anything (`SILVER_MARK`).
 */
function silver({ sheen, colour, base = SILVER }: RankStyle): CardDesign {
  return {
    body: {
      ...cast(base, colour, 0.06, 0.16),
      sheen,
      frost: 0.5,
      relief: 1.8,
      arc: 0,
      glow: NO_GLOW,
      film: 0,
    },
    ink: "#1C1E22",
    mark: { colour: SILVER_MARK, foil: true, catch: colour ?? null },
    qr: "#555A62",
    coat: 0.35,
    stipple: 0,
  };
}

/**
 * Dark silver's base metal: dark enough that its white name reads at 4:1 and
 * its status line at 3:1, at rest and tilted, under each rank's cast and
 * sheen. The explorer's `#80858D` to `#4A4E55` printed the name at about 2:1
 * on Strong and Enduring; the review's `#45484F` to `#24262B` still left
 * Strong's status line under 3:1, so it is a step darker again.
 */
const DARK_SILVER = { tint: "#3B3E45", tint2: "#1F2126" } as const;

/** Dark silver, barely shiny, with the polka stipple behind the wordmark. */
function darkSilver({ sheen, colour, base = DARK_SILVER }: RankStyle): CardDesign {
  return {
    body: {
      ...cast(base, colour, 0.08, 0.16),
      sheen,
      frost: 0.35,
      relief: 1.6,
      arc: 0,
      glow: NO_GLOW,
      film: 0,
    },
    ink: "#FFFFFF",
    mark: { colour: "#C8CCD2", foil: true, catch: colour ?? null },
    qr: "#C9CCD2",
    coat: 0.25,
    stipple: 0.35,
  };
}

/** Black's base metal. */
const BLACK = { tint: "#2C2E33", tint2: "#0D0E11" } as const;

/**
 * Black, with no cast in its body: a rank's colour is only what its mark
 * catches. The ranks past Veteran will vary its effects (`arc`, `glow`,
 * `film`, the sheen).
 */
function black({ sheen, colour, base = BLACK }: RankStyle): CardDesign {
  return {
    body: { ...base, sheen, frost: 0, relief: 2, arc: 0, glow: NO_GLOW, film: 0 },
    ink: "#EDEDEF",
    mark: { colour: "#D9DCE0", foil: true, catch: colour ?? null },
    qr: "#8E9299",
    coat: 0.3,
    stipple: 0,
  };
}

/** Each family's metal, which a rank of it is drawn in (`TenureRank.family`). */
export const FAMILY_DESIGNS: Record<TenureFamily, (style: RankStyle) => CardDesign> = {
  silver,
  "dark-silver": darkSilver,
  black,
};

/**
 * Each tenure rank's style, over its family's metal. Keyed by the ladder's
 * ids (`tenure.ts`), so a rank added there does not compile until it has a
 * style here.
 */
export const RANK_STYLES: Record<TenureRankId, RankStyle> = {
  fresh: { sheen: ["#FFFFFF", 0.3] },
  returning: { sheen: ["#FF9EC8", 0.8], colour: "#FF5FA2" },
  regular: { sheen: ["#7FE0D2", 0.8], colour: "#22C7B0" },
  familiar: { sheen: ["#9C8CFF", 0.85], colour: "#7A62FF" },
  // Its own, lighter dark silver, so the step down to Veteran stays plain.
  reliable: { sheen: ["#FFFFFF", 0.15], base: { tint: "#50545B", tint2: "#2B2E33" } },
  // The explorer's sheens were ("#F4B69A", 0.85) and ("#C27AB0", 0.9): too light for white ink.
  strong: { sheen: ["#F2A37C", 0.4], colour: "#EE9A70" },
  enduring: { sheen: ["#C46BB0", 0.45], colour: "#B4479A" },
  veteran: { sheen: ["#FFFFFF", 0.15] },
};

/** A rank's card: its family's metal in the rank's style. */
function rankDesign(rank: TenureRank): CardDesign {
  const style = RANK_STYLES[rank.id];
  return { ...FAMILY_DESIGNS[rank.family](style), ...style.overrides };
}

/** Each tenure rank's card, built once from its family and its style. */
export const RANK_DESIGNS = Object.fromEntries(
  TENURE_RANKS.map((rank) => [rank.id, rankDesign(rank)]),
) as Readonly<Record<TenureRankId, CardDesign>>;

/** The clear coat's highlight: how sharp it is on every card (`materials/card-coat.glsl`). */
export const COAT = { sharpness: 0.9 } as const;

/**
 * Where an overlay's mask is drawn, in dp: `x` is how far its left edge is
 * in from the card's right edge, so it sits on the edge of a card of any
 * width. It holds the overlay's shapes with room for their soft edges and
 * shadow (`tests/card-looks/layers.test.ts` checks they fit); the mask is
 * drawn at this size, so a larger box is a larger image.
 */
export interface OverlayBox {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/**
 * Caution's tab: an amber vinyl tab folded over the card's right edge, with
 * a "!" printed on it (`materials/card-sticker.glsl`). Geometry is in dp,
 * `x` measured from the card's right edge (negative: inside the card), so it
 * sits on the edge of a card of any width. `shape` is the die-cut vinyl,
 * `field` the printed amber inside its white border, `glyph` the "!", and
 * `box` the mask they are drawn in.
 */
export const CAUTION_TAB = {
  box: { x: 36, y: 54, width: 36, height: 52 },
  shape: { x: -32, y: 58, width: 40, height: 44, radius: 5 },
  field: { x: -29, y: 61, width: 37, height: 38, radius: 3 },
  glyph: { x: -14, y: 80, size: 12 },
  colour: "#E08A12",
  symbol: "#2A1C05",
  lift: 0.8,
  gloss: 0.45,
} as const;

/**
 * Suspended: the card cancelled the way an ID card is, a hole punched through
 * it and its bottom-right corner cut off, over an otherwise unchanged card.
 * Both go right through: the host composites the card's alpha, so what is
 * behind the card shows. The hole's lower rim and the cut's edge catch the
 * light, and the hole's upper rim is in shade (`punchShadeOf`). `x` is from
 * the card's right edge, as for the tab, and `box` is the mask they are drawn
 * in, down to the card's bottom edge.
 */
export const SUSPENDED_PUNCH = {
  box: { x: 64, y: 98, width: 64, height: CARD_HEIGHT - 98 },
  hole: { x: -45, y: 112, radius: 10 },
  /** The corner cut off: this many dp along the bottom and the right edge. */
  cut: 58,
  rim: { colour: "#FFFFFF", amount: 0.85, width: 2 },
  shade: { colour: "#000000", amount: 0.35, width: 1.5 },
  /**
   * The upper rim on a card too dark for its shade to show (black): a faint
   * light instead, the edge of the cut metal, so the hole's top is not lost
   * against the dark behind it.
   */
  edge: { colour: "#FFFFFF", amount: 0.22 },
  /** A body darker than this at its top (Rec. 709 luma, 0 to 255) takes the `edge`. */
  darkBody: 52,
} as const;

/** How the hole's upper rim is drawn on `design`'s card: in shade, or, on a black card, with a faint light edge. */
export function punchShadeOf(design: CardDesign): { colour: string; amount: number } {
  const channel = (at: number) => Number.parseInt(design.body.tint.slice(at, at + 2), 16);
  const luma = 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
  return luma < SUSPENDED_PUNCH.darkBody ? SUSPENDED_PUNCH.edge : SUSPENDED_PUNCH.shade;
}

/**
 * The design of the card `look` describes: its rank's for a member (the first
 * rank's where the rank is not known), the plastic before.
 */
export function designOf(look: CardLook): CardDesign {
  if (look.stage !== "member") return PLASTIC;
  return RANK_DESIGNS[(look.rank ?? FIRST_RANK).id];
}
