// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import {
  BODY_FIELD,
  DRIFT_RATE,
  PROGRESS_ENAMEL,
  bodyGradientAt,
  bodySheenAt,
  cssAngleOf,
} from "@humanity/shared/card-looks/material-constants.ts";

const DIR = fileURLToPath(new URL("../../src/card-looks/materials/", import.meta.url));
const glsl = (file: string) => readFileSync(`${DIR}${file}`, "utf8");

/** A number as the shaders write it: a float literal, with a point. */
const f = (value: number) => (Number.isInteger(value) ? value.toFixed(1) : String(value));

// The shaders cannot import the constants, so each literal is checked where
// it is written. A failure here means a `.glsl` and `material-constants.ts`
// disagree: move the constant with the shader (README.md, "After editing a
// .glsl").
describe("the materials' constants", () => {
  const body = glsl("card-body.glsl");

  it("are card-body.glsl's field: its gradient's axis", () => {
    const { x, y } = BODY_FIELD.gradient;
    expect(body).toContain(`smoothstep(0.0, 1.0, uv.y * ${f(y)} + uv.x * ${f(x)})`);
  });

  it("are card-body.glsl's sheen: its direction, centre, follow, width and strength", () => {
    const { across, centre, follow, width, strength } = BODY_FIELD.sheen;
    expect(body).toContain(`vec2 dir = normalize(vec2(${f(across.x)}, ${f(across.y)}));`);
    expect(body).toContain(
      `dot(p - vec2(aspect * (${f(centre.x)} - light.x * ${f(follow.x)}), ${f(centre.y)} - light.y * ${f(follow.y)}), dir)`,
    );
    expect(body).toContain(`c += p_sheen.rgb * exp(-across * across / ${f(width)}) * ${f(strength)} * p_sheen.a;`);
  });

  it("are card-body.glsl's rounded edge, at the radius the host clips the card to", () => {
    const radius = f(BODY_FIELD.radius);
    expect(body).toContain(`vec2 k = abs(q - card * 0.5) - (card * 0.5 - ${radius});`);
    expect(body).toContain(`float inside = ${radius} - length(max(k, 0.0))`);
  });

  it("are every material's idle drift", () => {
    for (const file of ["card-body.glsl", "card-coat.glsl", "card-ink.glsl", "card-progress.glsl", "card-sticker.glsl", "card-text.glsl"]) {
      expect(glsl(file), file).toContain(`vec2(sin(sl_time * ${f(DRIFT_RATE.x)}), cos(sl_time * ${f(DRIFT_RATE.y)})) * p_drift`);
    }
  });

  it("are card-progress.glsl's enamel", () => {
    expect(glsl("card-progress.glsl")).toContain(`p_colour * (${f(PROGRESS_ENAMEL.base)} + ${f(PROGRESS_ENAMEL.lit)} * ndl)`);
  });
});

describe("the field at rest", () => {
  it("turns from tint at the top-left to tint2 at the bottom-right", () => {
    expect(bodyGradientAt(0, 0)).toBe(0);
    expect(bodyGradientAt(1, 1)).toBe(1);
    expect(bodyGradientAt(0, 0.5)).toBeGreaterThan(bodyGradientAt(0.5, 0));
  });

  it("lays the sheen's band from the top-left towards the bottom-right", () => {
    const aspect = 343 / 234;
    expect(bodySheenAt(0, 0, aspect)).toBeGreaterThan(bodySheenAt(1, 0, aspect));
    expect(bodySheenAt(1, 1, aspect)).toBeGreaterThan(bodySheenAt(0, 1, aspect));
  });

  it("gives CSS the angles of the gradient and the sheen", () => {
    expect(cssAngleOf(BODY_FIELD.gradient)).toBe(166);
    expect(cssAngleOf(BODY_FIELD.sheen.across)).toBe(38);
    expect(cssAngleOf({ x: 0, y: -1 })).toBe(0);
    expect(cssAngleOf({ x: 1, y: 0 })).toBe(90);
  });
});
