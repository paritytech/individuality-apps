// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import { describe, expect, it } from "vitest";

import { TILT } from "@humanity/shared/card-looks/designs.ts";
import {
  REST_TILT,
  easeTilt,
  lightOf,
  offsetIn,
  orientationNeedsPrompt,
  pointerHovers,
  tiltFromOffset,
  tiltFromOrientation,
  tiltSettled,
} from "@features/card/domain/card-tilt.ts";

describe("tilt inputs", () => {
  it("rests level, pitched back to the material's resting pitch", () => {
    expect(REST_TILT).toEqual([0, TILT.restPitchDegrees / 90]);
    expect(tiltFromOffset(0, 0)).toEqual(REST_TILT);
  });

  it("turns a pointer's offset into the tilt range about the resting pose, clamped", () => {
    const range = TILT.rangeDegrees / 90;
    expect(tiltFromOffset(1, 0)[0]).toBeCloseTo(range);
    expect(tiltFromOffset(-1, 1)).toEqual([-range, REST_TILT[1] + range]);
    expect(tiltFromOffset(5, -5)).toEqual(tiltFromOffset(1, -1));
    expect(tiltFromOffset(Number.NaN, 0)).toEqual(REST_TILT);
  });

  it("finds a point in the card's box, from its centre", () => {
    const rect = { left: 20, top: 100, width: 200, height: 100 };
    expect(offsetIn({ clientX: 120, clientY: 150 }, rect)).toEqual({ nx: 0, ny: 0 });
    expect(offsetIn({ clientX: 220, clientY: 100 }, rect)).toEqual({ nx: 1, ny: -1 });
    expect(offsetIn({ clientX: 5, clientY: 5 }, { left: 0, top: 0, width: 0, height: 0 })).toEqual({ nx: 0, ny: 0 });
  });

  it("reads the orientation as sl_tilt, and nothing from a reading without angles", () => {
    expect(tiltFromOrientation({ beta: 40, gamma: 9 })).toEqual([0.1, 40 / 90]);
    expect(tiltFromOrientation({ beta: null, gamma: 3 })).toBeNull();
    expect(tiltFromOrientation({ beta: Number.NaN, gamma: 3 })).toBeNull();
  });

  it("never reads an orientation that would need a prompt", () => {
    expect(orientationNeedsPrompt(class {})).toBe(false);
    expect(orientationNeedsPrompt(Object.assign(class {}, { requestPermission: async () => "granted" }))).toBe(true);
    expect(orientationNeedsPrompt(undefined)).toBe(false);
  });

  it("lets hovering pointers move the light without a touch", () => {
    expect(pointerHovers("mouse")).toBe(true);
    expect(pointerHovers("pen")).toBe(true);
    expect(pointerHovers("touch")).toBe(false);
  });
});

describe("easeTilt", () => {
  it("moves part of the way each frame and settles on the target", () => {
    let tilt = REST_TILT;
    const target = tiltFromOffset(1, 1);
    tilt = easeTilt(tilt, target, 1 / 60);
    expect(tilt[0]).toBeGreaterThan(0);
    expect(tilt[0]).toBeLessThan(target[0]);
    expect(tiltSettled(tilt, target)).toBe(false);
    for (let i = 0; i < 120; i++) tilt = easeTilt(tilt, target, 1 / 60);
    expect(tiltSettled(tilt, target)).toBe(true);
  });

  it("stands still for no time, and never overshoots after a long pause", () => {
    const target = tiltFromOffset(1, 0);
    expect(easeTilt(REST_TILT, target, 0)).toEqual(REST_TILT);
    expect(easeTilt(REST_TILT, target, 30)[0]).toBeLessThanOrEqual(target[0]);
  });
});

describe("lightOf", () => {
  it("is the light's direction from the resting pose, -1..1", () => {
    expect(lightOf(REST_TILT)).toEqual({ x: 0, y: 0 });
    expect(lightOf(tiltFromOffset(1, -1))).toEqual({ x: 1, y: -1 });
    expect(lightOf(tiltFromOrientation({ beta: 90, gamma: -90 })!)).toEqual({ x: -1, y: 1 });
  });
});
