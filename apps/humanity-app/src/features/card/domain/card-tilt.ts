// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * How the card is tilted, in the materials' terms: `sl_tilt`, the phone's
 * `(gamma / 90, beta / 90)` (`card-looks/webgl.ts`). The card never turns on
 * the screen; what moves is the light across a fixed face, as on the phone,
 * where the host reads the same angles off its own sensor.
 *
 * Three inputs drive it, the first one present winning:
 *
 * - **the device's orientation**, where a page may read it without asking
 *   (`orientationNeedsPrompt`: iOS asks, so there it is never used, rather
 *   than putting a permission prompt in front of a card);
 * - **a pointer**: a mouse or a pen hovering over the card, or a finger
 *   dragged across it, as an offset from the card's centre;
 * - **nothing**: the card rests at the resting pitch and the material's own
 *   idle drift (`TILT.drift`) keeps it alive, unless motion is reduced.
 *
 * A tap is not a drag: a finger moves the light only once it has travelled
 * `TOUCH_SLOP` px, so the card never lurches under a thumb that came to tap
 * the QR glyph. And every change eases (`easeTilt`) rather than jumps.
 */
import { TILT } from "@humanity/shared/card-looks/designs.ts";

/** `sl_tilt`: `(gamma / 90, beta / 90)`. */
export type Tilt = readonly [x: number, y: number];

/** The phone held as it is looked at: level, pitched back to the resting pitch. */
export const REST_TILT: Tilt = [0, TILT.restPitchDegrees / 90];

/** How far a finger travels before it moves the light, in CSS px. */
export const TOUCH_SLOP = 6;

/** How quickly the light follows its input: the share of the way covered in a second's time constant. */
const EASE_PER_SECOND = 9;

/** Close enough to the target to stop drawing, in `sl_tilt` units (about a tenth of a degree). */
const SETTLED = 0.001;

const clampUnit = (v: number): number => (Number.isFinite(v) ? Math.max(-1, Math.min(1, v)) : 0);

/**
 * The tilt a pointer at `(nx, ny)` stands for, each -1..1 from the card's
 * centre: the full tilt range (`TILT.rangeDegrees`) either way about the
 * resting pose, right for a phone rolled right and down for one pitched back.
 */
export function tiltFromOffset(nx: number, ny: number): Tilt {
  const range = TILT.rangeDegrees;
  return [(clampUnit(nx) * range) / 90, (TILT.restPitchDegrees + clampUnit(ny) * range) / 90];
}

/** Where a point sits within the card's box, -1..1 from its centre on each axis. */
export function offsetIn(
  point: { clientX: number; clientY: number },
  rect: { left: number; top: number; width: number; height: number },
): { nx: number; ny: number } {
  if (rect.width <= 0 || rect.height <= 0) return { nx: 0, ny: 0 };
  return {
    nx: ((point.clientX - rect.left) / rect.width) * 2 - 1,
    ny: ((point.clientY - rect.top) / rect.height) * 2 - 1,
  };
}

/**
 * An orientation reading as a tilt, or null when it carries no usable
 * angles: a browser with no sensor either never fires the event or fires it
 * with nulls, and neither may drive the card.
 */
export function tiltFromOrientation(reading: { beta: number | null; gamma: number | null }): Tilt | null {
  const { beta, gamma } = reading;
  if (beta == null || gamma == null || !Number.isFinite(beta) || !Number.isFinite(gamma)) return null;
  return [gamma / 90, beta / 90];
}

/**
 * Whether reading the orientation needs the person's permission (iOS 13 and
 * later, `DeviceOrientationEvent.requestPermission`). The card never asks.
 */
export function orientationNeedsPrompt(constructor: unknown): boolean {
  return typeof (constructor as { requestPermission?: unknown } | undefined)?.requestPermission === "function";
}

/** Whether a pointer of this type hovers: a mouse or a pen moves the light without touching. */
export function pointerHovers(pointerType: string): boolean {
  return pointerType === "mouse" || pointerType === "pen";
}

/** `current` moved towards `target` over `seconds`, eased: quick to start, gentle to land. */
export function easeTilt(current: Tilt, target: Tilt, seconds: number): Tilt {
  const k = 1 - Math.exp(-EASE_PER_SECOND * Math.max(0, Math.min(seconds, 0.25)));
  return [current[0] + (target[0] - current[0]) * k, current[1] + (target[1] - current[1]) * k];
}

/** Whether `a` is close enough to `b` that a frame between them would look the same. */
export function tiltSettled(a: Tilt, b: Tilt): boolean {
  return Math.abs(a[0] - b[0]) < SETTLED && Math.abs(a[1] - b[1]) < SETTLED;
}

/**
 * The light's direction, -1..1 on each axis from the resting pose, for what
 * the card shades with CSS (the etched code on the back, the CSS card's
 * sheen): `--tilt-x` and `--tilt-y`.
 */
export function lightOf(tilt: Tilt): { x: number; y: number } {
  const range = TILT.rangeDegrees;
  const round = (v: number) => Math.round(clampUnit(v) * 1000) / 1000 || 0;
  return { x: round((tilt[0] * 90) / range), y: round((tilt[1] * 90 - TILT.restPitchDegrees) / range) };
}
