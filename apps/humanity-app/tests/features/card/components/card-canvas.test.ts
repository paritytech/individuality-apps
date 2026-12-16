// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import { describe, expect, it } from "vitest";

import { cardLayers, type CardArt, type PngHex } from "@humanity/shared/card-looks/layers.ts";
import { CARD_MATERIALS, type CardMaterialName } from "@humanity/shared/card-looks/materials.ts";
import {
  MAX_CANVAS_SIDE,
  MAX_PIXEL_RATIO,
  backLayers,
  canvasPixels,
  materialsAvailable,
} from "@features/card/components/card-canvas.ts";
import { cardLookOf } from "@features/card/domain/card-look.ts";
import type { HumanityCardState } from "@humanity/shared/card/humanity-card-state.ts";

const ART: CardArt = { art: "0x01", qr: "0x02", overlay: "0x03" };
const NOTHING: PngHex = "0x00";
const NAME_OF = Object.fromEntries(
  (Object.keys(CARD_MATERIALS) as CardMaterialName[]).map((name) => [CARD_MATERIALS[name].id, name]),
);
const member = (kind: "member" | "caution" | "suspended"): HumanityCardState =>
  kind === "suspended"
    ? { kind, reason: "attendance", tenureGames: 26 }
    : kind === "caution"
      ? { kind, activeWeeks: 1, misses: 1, allowedMisses: 1, window: 4, lastAttendedGame: 1, attendanceHistory: 0, tenureGames: 26 }
      : { kind, activeWeeks: 1, lastAttendedGame: 1, attendanceHistory: 0, window: 8, tenureGames: 26 };

describe("materialsAvailable", () => {
  it("is false where there is no WebGL2, so no context is ever asked for", () => {
    expect(materialsAvailable()).toBe(false);
  });
});

describe("canvasPixels", () => {
  it("draws at the device's pixel ratio, capped", () => {
    expect(canvasPixels(343, 199, 1)).toEqual({ width: 343, height: 199 });
    expect(canvasPixels(343, 199, 2)).toEqual({ width: 686, height: 398 });
    expect(canvasPixels(343, 199, 3)).toEqual({ width: 343 * MAX_PIXEL_RATIO, height: 199 * MAX_PIXEL_RATIO });
    expect(canvasPixels(343, 199, 0.5)).toEqual({ width: 343, height: 199 });
  });

  it("never draws a side longer than the cap", () => {
    const { width, height } = canvasPixels(1000, 580, 2);
    expect(width).toBe(MAX_CANVAS_SIDE);
    expect(height).toBe(Math.round(580 * (MAX_CANVAS_SIDE / 1000)));
  });
});

describe("backLayers", () => {
  const names = (state: HumanityCardState) => backLayers(cardLookOf(state), ART, NOTHING).map((l) => NAME_OF[l.material]);

  it("is the front's body and coat with nothing printed, the punch going through", () => {
    expect(names(member("member"))).toEqual(["body", "coat"]);
    expect(names(member("caution"))).toEqual(["body", "coat"]);
    expect(names(member("suspended"))).toEqual(["body", "coat", "ink", "ink", "ink"]);
  });

  it("lays the body over blank art, in the front's materials", () => {
    const look = cardLookOf(member("member"));
    const [body] = backLayers(look, ART, NOTHING);
    const [front] = cardLayers(look, ART);
    expect(body?.args[0]).toEqual({ tag: "SamplerVec4", value: { tag: "Source", value: { tag: "Inline", value: NOTHING } } });
    expect(body?.args.slice(1)).toEqual(front?.args.slice(1));
  });
});
