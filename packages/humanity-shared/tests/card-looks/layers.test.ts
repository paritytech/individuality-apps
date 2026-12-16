// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import type { MaterialInstance, Parameter } from "@parity/truapi";
import { describe, expect, it } from "vitest";

import { candidatePrint, designOf, FAMILY_DESIGNS, RANK_DESIGNS, RANK_STYLES } from "@humanity/shared/card-looks/designs.ts";
import { cardLayers, type CardArt } from "@humanity/shared/card-looks/layers.ts";
import type { CardLook } from "@humanity/shared/card-looks/look.ts";
import { CARD_MATERIALS, type CardMaterialName } from "@humanity/shared/card-looks/materials.ts";
import { TENURE_RANKS, type TenureFamily } from "@humanity/shared/card-looks/tenure.ts";
import { controlsOf } from "@humanity/shared/card-looks/webgl.ts";

const DIR = fileURLToPath(new URL("../../src/card-looks/materials/", import.meta.url));
const NAMES = Object.keys(CARD_MATERIALS) as CardMaterialName[];
const CONTROLS = Object.fromEntries(
  NAMES.map((name) => [CARD_MATERIALS[name].id, controlsOf(readFileSync(`${DIR}${CARD_MATERIALS[name].file}`, "utf8"))]),
);
const NAME_OF = Object.fromEntries(NAMES.map((name) => [CARD_MATERIALS[name].id, name]));

const TAG_OF_TYPE: Record<string, string> = {
  float: "Float",
  vec2: "Vec2",
  vec3: "Vec3",
  vec4: "Vec4",
  samplerFloat: "SamplerFloat",
  samplerVec2: "SamplerVec2",
  samplerVec3: "SamplerVec3",
  samplerVec4: "SamplerVec4",
};

const ART: CardArt = { art: "0x01", qr: "0x02", overlay: "0x03" };

const device: CardLook = { stage: "device", rank: null, progress: null, status: null, overlay: "none" };
const candidate = (progress: number): CardLook => ({ stage: "candidate", rank: null, progress, status: "Candidate", overlay: "none" });
const member = (index: number, overlay: CardLook["overlay"] = "none"): CardLook => {
  const rank = TENURE_RANKS[index]!;
  return { stage: "member", rank, progress: null, status: `${rank.label} Member`, overlay };
};

const LOOKS: Record<string, CardLook> = {
  device,
  "candidate 0": candidate(0),
  "candidate 0.5": candidate(0.5),
  "candidate 1": candidate(1),
  ...Object.fromEntries(TENURE_RANKS.map((rank, i) => [rank.id, member(i)])),
  "fresh, caution": member(0, "caution"),
  "veteran, suspended": member(TENURE_RANKS.length - 1, "suspended"),
};

const float = (arg: Parameter | undefined) => new Float32Array(new Uint32Array([arg?.value as number]).buffer)[0];
const materialsOf = (layers: MaterialInstance[]) => layers.map((layer) => NAME_OF[layer.material]);

describe("cardLayers", () => {
  it.each(Object.entries(LOOKS))("gives %s one argument per control, typed as declared", (_, look) => {
    const layers = cardLayers(look, ART);
    for (const layer of layers) {
      const declared = CONTROLS[layer.material];
      expect(declared, layer.material).toBeDefined();
      expect(layer.args.map((arg) => arg.tag)).toEqual(declared!.map(({ type }) => TAG_OF_TYPE[type]));
    }
  });

  it.each(Object.entries(LOOKS))("keeps %s within the host's limits", (_, look) => {
    const layers = cardLayers(look, ART);
    expect(layers.length).toBeLessThanOrEqual(16);
    expect(new Set(layers.map((layer) => layer.material)).size).toBeLessThanOrEqual(16);
  });

  it("draws the device card plain: body, name, mark, QR glyph, coat", () => {
    expect(materialsOf(cardLayers(device, ART))).toEqual(["body", "ink", "ink", "ink", "coat"]);
  });

  it("prints a candidate's wordmark and inlays the progress line, filled to their progress", () => {
    const layers = cardLayers(candidate(0.25), ART);
    expect(materialsOf(layers)).toEqual(["body", "ink", "ink", "ink", "ink", "progress", "coat"]);
    const progress = layers.find((layer) => layer.material === CARD_MATERIALS.progress.id)!;
    expect(float(progress.args[1])).toBe(0.25);
  });

  it("darkens a candidate's wordmark print with progress", () => {
    expect(candidatePrint(0)).toMatchObject({ colour: "#C3C6CA", amount: 0.55 });
    expect(candidatePrint(1)).toMatchObject({ colour: "#62666E", amount: 0.9 });
    expect(candidatePrint(2)).toEqual(candidatePrint(1));
  });

  it("raises a member's wordmark out of the metal, with no print and no progress line", () => {
    const layers = cardLayers(member(2), ART);
    expect(materialsOf(layers)).toEqual(["body", "ink", "ink", "ink", "coat"]);
    expect(float(layers[0]!.args[8])).toBeGreaterThan(0);
  });

  it("foils a member's mark, catching the rank's colour where the rank has one", () => {
    const catchOf = (look: CardLook) => {
      const mark = cardLayers(look, ART)[2]!;
      expect(float(mark.args[7])).toBe(1);
      return float({ tag: "Float", value: (mark.args[8]!.value as number[])[3]! });
    };
    expect(catchOf(member(0))).toBe(0);
    expect(catchOf(member(1))).toBe(1);
    expect(catchOf(member(TENURE_RANKS.length - 1))).toBe(0);
  });

  it("tabs a Caution card over its right edge, on top of everything", () => {
    const layers = cardLayers(member(0, "caution"), ART);
    expect(materialsOf(layers).at(-1)).toBe("sticker");
    expect(materialsOf(layers).slice(0, -1)).toEqual(materialsOf(cardLayers(member(0), ART)));
  });

  it("punches a Suspended card's hole and cuts its corner through the card, last", () => {
    const layers = cardLayers(member(3, "suspended"), ART);
    expect(materialsOf(layers).slice(-4)).toEqual(["coat", "ink", "ink", "ink"]);
    const cut = (layer: MaterialInstance) => float(layer.args[10]);
    expect(layers.slice(-3).map(cut)).toEqual([0, 0, 1]);
  });

  it("draws no overlay without its mask", () => {
    const { overlay: _, ...plain } = ART;
    expect(cardLayers(member(0, "caution"), plain)).toEqual(cardLayers(member(0), plain));
  });
});

describe("designs", () => {
  it("has a design for every rank on the ladder", () => {
    expect(Object.keys(RANK_DESIGNS).sort()).toEqual(TENURE_RANKS.map((rank) => rank.id).sort());
  });

  it("puts every card before membership on the same plastic", () => {
    expect(designOf(device)).toBe(designOf(candidate(0.7)));
    expect(designOf(device).mark.foil).toBe(false);
    expect(designOf(device).body.relief).toBe(0);
  });

  it("darkens the metal family by family", () => {
    const lightness = (hex: string) => Number.parseInt(hex.slice(1, 3), 16);
    const darkest = (family: TenureFamily) =>
      Math.min(...TENURE_RANKS.filter((rank) => rank.family === family).map((rank) => lightness(RANK_DESIGNS[rank.id].body.tint2)));
    const lightest = (family: TenureFamily) =>
      Math.max(...TENURE_RANKS.filter((rank) => rank.family === family).map((rank) => lightness(RANK_DESIGNS[rank.id].body.tint2)));
    expect(darkest("silver")).toBeGreaterThan(lightest("dark-silver"));
    expect(darkest("dark-silver")).toBeGreaterThan(lightest("black"));
  });

  it("draws each rank in its family's metal, in the rank's own style", () => {
    for (const rank of TENURE_RANKS) {
      const style = RANK_STYLES[rank.id];
      expect(RANK_DESIGNS[rank.id], rank.id).toEqual({ ...FAMILY_DESIGNS[rank.family](style), ...style.overrides });
      expect(RANK_DESIGNS[rank.id].body.sheen, rank.id).toEqual(style.sheen);
      expect(RANK_DESIGNS[rank.id].mark.catch, rank.id).toBe(style.colour ?? null);
    }
  });
});
