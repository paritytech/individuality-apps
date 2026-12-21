// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * The app's own card, read from the shared card looks
 * (`@humanity/shared/card-looks/README.md`), so it shows what the Pocket card
 * shows.
 *
 * A card state becomes a look by the road the Pocket card takes,
 * `toPocketFaceState` then `lookOf`, so the two cards cannot disagree on what
 * a person's card is. The look is drawn with the materials where there is
 * WebGL2 (`components/card-canvas.ts`), and otherwise as CSS from
 * `cardFaceOf`, whose every value is read from `card-looks/designs.ts` and
 * whose geometry is `card-looks/card-layout.ts`: this file keeps no palette.
 * No React.
 */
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
import { lookOf, type CardLook, type CardOverlay } from "@humanity/shared/card-looks/look.ts";
import { BODY_FIELD, LIGHT_AT_REST, cssAngleOf, foilAtRest } from "@humanity/shared/card-looks/material-constants.ts";
import { toPocketFaceState } from "@humanity/shared/pocket/pocket-face-state.ts";
import { CARD_HEIGHT } from "@humanity/shared/card-looks/card-layout.ts";
import type { HumanityCardState } from "@humanity/shared/card/humanity-card-state.ts";

import { cardStatusLabel } from "./card-journey-hints.ts";
import { qrInkFor } from "./card-qr.ts";

/** The look of the card a person standing at `state` holds: the Pocket card's. */
export function cardLookOf(state: HumanityCardState): CardLook {
  return lookOf(toPocketFaceState(state));
}

/**
 * The plain card of each stage, for what shows a card's material without a
 * person's card: the journey's rungs, the card-less promotion's medal. A
 * member's is the first rank's.
 */
export const STAGE_LOOKS = {
  device: lookOf({ stage: "new" }),
  candidate: lookOf({ stage: "candidate", score: 0, threshold: 1 }),
  member: lookOf({ stage: "member", tenureGames: 0, mark: null }),
} as const satisfies Record<CardLook["stage"], CardLook>;

/**
 * What a screen reader says the card is: the state's own words
 * (`cardStatusLabel`), led by a member's rank, which the card shows and the
 * words do not: "Strong Member", "Strong Member, at risk". A member whose
 * tenure is not known has no rank on the card, and none here; a Membership
 * that ended is no member's, and reads as its words alone.
 */
export function cardReaderLabel(state: HumanityCardState, look: CardLook = cardLookOf(state)): string {
  const label = cardStatusLabel(state);
  if (look.stage !== "member" || state.stage === "removed") return label;
  const rank = look.rank === null ? "" : `${look.rank.label} `;
  return `${rank}${label}`;
}

/** `n` dp as CSS: the card sets `--dp` to its height over the layout's `CARD_HEIGHT`. */
export const dp = (n: number): string => `calc(var(--dp) * ${n})`;

/** One dp at the card's height, from the card's container (`.idcard-body`). */
export const DP_UNIT = `calc(100cqh / ${CARD_HEIGHT})`;

/** How the wordmark is laid on a card: not at all, printed in ink, or raised out of the metal. */
export type WordmarkFinish = "none" | "printed" | "raised";

/** The CSS card of a look: custom properties for its stylesheet, and which parts it has. */
export interface CardFace {
  vars: Record<`--${string}`, string>;
  wordmark: WordmarkFinish;
  /** A candidate's progress, 0 to 1; null on every other card. */
  progress: number | null;
  /** Whether the body carries the dark silver's polka stipple. */
  stipple: boolean;
  overlay: CardOverlay;
}

/** `#RRGGBB` at `alpha`, as `rgba()`. */
export function rgba(hex: string, alpha: number): string {
  const channel = (at: number) => Number.parseInt(hex.slice(at, at + 2), 16);
  return `rgba(${channel(1)}, ${channel(3)}, ${channel(5)}, ${Math.round(alpha * 1000) / 1000})`;
}

/** The body's gradient and its sheen's band as CSS angles, from the material's own axes (`BODY_FIELD`). */
const GRADIENT_ANGLE = cssAngleOf(BODY_FIELD.gradient);
const SHEEN_ANGLE = cssAngleOf(BODY_FIELD.sheen.across);

/** The CSS card's shape, width over height (`.idcard`'s `aspect-ratio`). */
const CSS_CARD_ASPECT = 343 / 199;
/** The sheen's gradient is drawn this many times the card's size, so it can slide with the light (`.idcard-sheen`). */
export const SHEEN_SCALE = 2.6;

/**
 * Where the sheen's band lies with the light at rest, and how wide it is, as
 * the CSS card lays its gradient (`.idcard-sheen`): the gradient's
 * `background-position` across and down, as a share, that puts its centre
 * line through the material's (`BODY_FIELD.sheen.centre`, moved by the idle
 * light at rest), and how far either side of its middle the band fades out,
 * as a share of the gradient's line, from the material's width.
 */
function sheenPlacement(): { x: number; y: number; reach: number } {
  const { across, centre, follow, width } = BODY_FIELD.sheen;
  const u = centre.x - LIGHT_AT_REST.x * follow.x;
  const v = centre.y - LIGHT_AT_REST.y * follow.y;
  const position = (at: number) => (SHEEN_SCALE / 2 - at) / (SHEEN_SCALE - 1);
  // The gradient's line, in card heights, for its angle over a box SHEEN_SCALE times the card.
  const angle = Math.atan2(across.x, -across.y);
  const line = SHEEN_SCALE * (CSS_CARD_ASPECT * Math.abs(Math.sin(angle)) + Math.abs(Math.cos(angle)));
  // A linear fade as wide at half strength as the material's `exp(-d^2 / width)`.
  const halfStrength = 2 * Math.sqrt(width * Math.LN2);
  return { x: position(u), y: position(v), reach: halfStrength / line };
}
const SHEEN_AT_REST = sheenPlacement();
const percent = (share: number) => `${Math.round(share * 1000) / 10}%`;

/**
 * The body's field as the material lays it: its tint at the top left, its
 * second tint at the bottom right, along the material's axis, with the sheen
 * added over it at the strength the material adds it, its band lying as the
 * material's does (`BODY_FIELD`).
 */
function bodyVars(design: CardDesign): CardFace["vars"] {
  const { body } = design;
  const [sheen, amount] = body.sheen;
  return {
    "--c-b1": body.tint,
    "--c-b2": body.tint2,
    "--c-bg": `linear-gradient(${GRADIENT_ANGLE}deg, ${body.tint} 0%, ${body.tint2} 100%)`,
    "--c-sheen": rgba(sheen, BODY_FIELD.sheen.strength * amount),
    "--c-sheen-angle": `${SHEEN_ANGLE}deg`,
    "--c-sheen-x": percent(SHEEN_AT_REST.x),
    "--c-sheen-y": percent(SHEEN_AT_REST.y),
    "--c-sheen-reach": percent(SHEEN_AT_REST.reach),
    "--c-ink": design.ink,
    "--c-name-o": String(INK.name.amount),
    "--c-status-o": String(INK.name.amount * INK.status),
    // A foil mark as it shows at rest: its sweep lifts it well over its colour.
    "--c-mark": design.mark.foil ? foilAtRest(design.mark.colour) : design.mark.colour,
    "--c-glyph": rgba(design.qr, INK.qr.amount),
    // The code on the back: the ink that reads best against the body.
    "--c-qr": qrInkFor(body.tint, body.tint2),
  };
}

/** The wordmark of a look: a candidate's in the ink of their progress, a member's in the metal. */
function wordmarkOf(look: CardLook): Pick<CardFace, "wordmark" | "vars"> {
  if (look.stage === "device") return { wordmark: "none", vars: {} };
  if (look.stage === "candidate") {
    const print = candidatePrint(look.progress ?? 0);
    return { wordmark: "printed", vars: { "--c-wordmark": print.colour, "--c-wordmark-o": String(print.amount) } };
  }
  // Raised: the body itself, standing out of it (the CSS card draws the field through it).
  return { wordmark: "raised", vars: {} };
}

/** The overlays' colours: the tab's, and the cut's lit rim and shade (a faint light edge on a black card). */
function overlayVars(overlay: CardOverlay, design: CardDesign): CardFace["vars"] {
  if (overlay === "tab") return { "--c-tab": CAUTION_TAB.colour, "--c-tab-symbol": CAUTION_TAB.symbol };
  if (overlay === "cut") {
    const { rim } = SUSPENDED_PUNCH;
    const shade = punchShadeOf(design);
    return { "--c-rim": rgba(rim.colour, rim.amount), "--c-shade": rgba(shade.colour, shade.amount) };
  }
  return {};
}

/**
 * The CSS card of `look`: every colour from the look's design
 * (`designOf`), the candidate's print ramp, the progress line and the
 * overlays, as `designs.ts` gives them.
 */
export function cardFaceOf(look: CardLook): CardFace {
  const design = designOf(look);
  const wordmark = wordmarkOf(look);
  const progress = look.stage === "candidate" ? Math.min(1, Math.max(0, look.progress ?? 0)) : null;
  return {
    vars: {
      ...bodyVars(design),
      ...wordmark.vars,
      ...(progress === null ? {} : { "--c-progress": PROGRESS_LINE.colour }),
      ...overlayVars(look.overlay, design),
    },
    wordmark: wordmark.wordmark,
    progress,
    stipple: design.stipple > 0,
    overlay: look.overlay,
  };
}

/**
 * Suspended's punch as a CSS mask: the hole and the cut corner taken out of
 * the card, where `SUSPENDED_PUNCH` puts them, on the right of the front and
 * so on the left of the back. The cut runs between the points `cut` dp from
 * the corner along either edge, so it is `cut / sqrt 2` dp in from the corner
 * along the diagonal.
 */
export function punchMask(side: "front" | "back" = "front"): string {
  const { hole, cut } = SUSPENDED_PUNCH;
  const across = side === "front" ? `calc(100% - ${dp(-hole.x)})` : dp(-hole.x);
  const diagonal = Math.round((cut / Math.SQRT2) * 100) / 100;
  return [
    `radial-gradient(circle at ${across} ${dp(hole.y)}, transparent ${dp(hole.radius)}, #000 calc(${dp(hole.radius)} + 0.5px))`,
    `linear-gradient(${side === "front" ? 315 : 45}deg, transparent ${dp(diagonal)}, #000 calc(${dp(diagonal)} + 0.5px))`,
  ].join(", ");
}
