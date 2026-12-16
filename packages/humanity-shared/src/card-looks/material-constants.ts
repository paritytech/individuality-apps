// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * The numbers the materials' shaders are written with, for the surfaces that
 * draw a card without them: the flat card (`flat.ts`), the app's CSS card,
 * and the Pocket images the flat card lays over its body
 * (`apps/humanity-app/scripts/render-pocket-images.mts`). Each copies a
 * shader's look at rest, so each reads the shader's numbers from here rather
 * than writing its own.
 *
 * The shaders cannot import this: the numbers are literals in the `.glsl`
 * files, whose bytes name the materials (`materials.ts`).
 * `tests/card-looks/material-constants.test.ts` checks that each literal there
 * is the value here, so a `.glsl` edit that moves one fails until this file
 * moves with it (README.md, "After editing a .glsl").
 */
import { CARD_RADIUS } from "@humanity/shared/card-looks/card-layout.ts";
import { TILT } from "@humanity/shared/card-looks/designs.ts";

/** The body's field (`materials/card-body.glsl`, `field()`). */
export const BODY_FIELD = {
  /**
   * The field turns from `tint` to `tint2` along this axis, in the card's uv
   * (0 to 1 across its width and down its height, from the top-left):
   * `smoothstep(0, 1, uv.y * 0.8 + uv.x * 0.2)`.
   */
  gradient: { x: 0.2, y: 0.8 },
  /**
   * The one broad sheen: a band whose strength is `exp(-across² / width)`,
   * `across` being the distance from its centre line along `across`, in card
   * heights (x scaled by the card's aspect). It adds `strength * amount` of
   * its colour at its centre line.
   */
  sheen: {
    across: { x: 0.62, y: -0.78 },
    /** Where its centre line passes with the light at rest: x in card heights over the aspect, y in card heights. */
    centre: { x: 0.45, y: 0.5 },
    /** How far the light (`lightFromTilt()`) moves the centre line, per unit of light. */
    follow: { x: 0.35, y: 0.3 },
    width: 0.07,
    strength: 0.3,
  },
  /** The radius of the rounded edge the body lights, in dp: the corners the host clips the card to. */
  radius: CARD_RADIUS,
} as const;

/** The idle drift every material's light takes (`lightFromTilt()`): `(sin(t * x), cos(t * y)) * drift`, `t` in seconds. */
export const DRIFT_RATE = { x: 0.37, y: 0.29 } as const;

/** The progress line's enamel (`materials/card-progress.glsl`): its colour times `base + lit * ndl`. */
export const PROGRESS_ENAMEL = { base: 0.78, lit: 0.26 } as const;

/**
 * A foil mark at rest (`materials/card-ink.glsl`, `metal`): its colour times
 * `gain`, plus `lift` of white (0 to 255), the foil's sweep and sparkle where
 * they lie with the light at rest. Not a literal of the shader but fitted to
 * it in the gallery (`#565C64` shows about `#9DA3AB`, `#9AA0A8` about
 * `#E7EDF6`), so the test of the literals does not cover it: refit it after
 * an edit to the foil.
 */
export const FOIL_AT_REST = { gain: 1.07, lift: 65 } as const;

/** The colour a foil mark of `hex` (`#RRGGBB`) shows at rest, as `#RRGGBB`. */
export function foilAtRest(hex: string): string {
  return `#${[1, 3, 5]
    .map((at) => Number.parseInt(hex.slice(at, at + 2), 16) * FOIL_AT_REST.gain + FOIL_AT_REST.lift)
    .map((v) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, "0"))
    .join("")}`.toUpperCase();
}

/** `smoothstep(0, 1, t)`, as GLSL defines it. */
function smoothstep(t: number): number {
  const x = Math.min(1, Math.max(0, t));
  return x * x * (3 - 2 * x);
}

/** How far the body's field has turned from `tint` to `tint2` at `u`, `v` (0 to 1 across the card). */
export function bodyGradientAt(u: number, v: number): number {
  return smoothstep(v * BODY_FIELD.gradient.y + u * BODY_FIELD.gradient.x);
}

/**
 * The light with the phone at rest and the material clock at 0: no tilt to
 * ease, only the idle drift, which at time 0 is `(0, drift)`.
 */
export const LIGHT_AT_REST = { x: 0, y: TILT.drift } as const;

/**
 * The sheen's band at `u`, `v` (0 to 1 across a card `aspect` wide for its
 * height) with the light at rest: 1 on its centre line, fading either side.
 */
export function bodySheenAt(u: number, v: number, aspect: number): number {
  const { across, centre, follow, width } = BODY_FIELD.sheen;
  const length = Math.hypot(across.x, across.y);
  const cx = aspect * (centre.x - LIGHT_AT_REST.x * follow.x);
  const cy = centre.y - LIGHT_AT_REST.y * follow.y;
  const d = ((u * aspect - cx) * across.x + (v - cy) * across.y) / length;
  return Math.exp((-d * d) / width);
}

/**
 * A direction as a CSS `linear-gradient` angle, in whole degrees: `x` to the
 * right and `y` down, as uv runs. 0 points up and 90 to the right.
 */
export function cssAngleOf({ x, y }: { readonly x: number; readonly y: number }): number {
  return Math.round(((Math.atan2(x, -y) * 180) / Math.PI + 360) % 360);
}
