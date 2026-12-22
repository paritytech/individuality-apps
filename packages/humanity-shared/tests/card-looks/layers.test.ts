// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import type { MaterialInstance, Parameter } from "@parity/truapi";
import { describe, expect, it } from "vitest";

import { CARD_HEIGHT } from "@humanity/shared/card-looks/card-layout.ts";
import {
  CAUTION_TAB,
  candidatePrint,
  designOf,
  FAMILY_DESIGNS,
  RANK_DESIGNS,
  RANK_STYLES,
  SUSPENDED_PUNCH,
  type OverlayBox,
} from "@humanity/shared/card-looks/designs.ts";
import { cardLayers, OVERLAY_BOX, type CardArt } from "@humanity/shared/card-looks/layers.ts";
import type { CardLook } from "@humanity/shared/card-looks/look.ts";
import { CARD_MATERIALS, type CardMaterialName } from "@humanity/shared/card-looks/materials.ts";
import { FIRST_RANK, TENURE_RANKS, type TenureFamily, type TenureRank } from "@humanity/shared/card-looks/tenure.ts";
import { controlsOf, type Control } from "@humanity/shared/card-looks/webgl.ts";

const DIR = fileURLToPath(new URL("../../src/card-looks/materials/", import.meta.url));
const NAMES = Object.keys(CARD_MATERIALS) as CardMaterialName[];
/** Each material's controls, read from its file: what the host lays a layer's arguments out by. */
const CONTROLS: Record<string, Control[]> = Object.fromEntries(
  NAMES.map((name) => [CARD_MATERIALS[name].id, controlsOf(readFileSync(`${DIR}${CARD_MATERIALS[name].file}`, "utf8"))]),
);
const NAME_OF = Object.fromEntries(NAMES.map((name) => [CARD_MATERIALS[name].id, name]));

const TAG_OF_TYPE: Record<Control["type"], Parameter["tag"]> = {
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
const member = (rank: TenureRank | null, overlay: CardLook["overlay"] = "none"): CardLook => ({
  stage: "member",
  rank,
  progress: null,
  status: `${rank?.label ?? ""} Member`.trim(),
  overlay,
});

const LOOKS: Record<string, CardLook> = {
  device,
  "candidate 0": candidate(0),
  "candidate 0.5": candidate(0.5),
  "candidate 1": candidate(1),
  ...Object.fromEntries(TENURE_RANKS.map((rank) => [rank.id, member(rank)])),
  ...Object.fromEntries(TENURE_RANKS.map((rank) => [`${rank.id}, caution`, member(rank, "caution")])),
  ...Object.fromEntries(TENURE_RANKS.map((rank) => [`${rank.id}, suspended`, member(rank, "suspended")])),
  "tenure not known": member(null),
};

/** A number argument back from its bit pattern. */
const number = (bits: number) => new Float32Array(new Uint32Array([bits]).buffer)[0]!;

/** A layer's arguments by its controls' names, as the material's file declares them. */
function named(layer: MaterialInstance): Record<string, number | number[] | Parameter> {
  const controls = CONTROLS[layer.material]!;
  return Object.fromEntries(
    controls.map(({ name }, i) => {
      const arg = layer.args[i]!;
      if (arg.tag === "Float") return [name, number(arg.value)];
      if (arg.tag === "Vec2" || arg.tag === "Vec3" || arg.tag === "Vec4") return [name, arg.value.map(number)];
      return [name, arg];
    }),
  );
}

const materialsOf = (layers: MaterialInstance[]) => layers.map((layer) => NAME_OF[layer.material]);

describe("CARD_MATERIALS' controls", () => {
  it.each(NAMES)("are %s's `// @control` lines: their names and types, in order", (name) => {
    const fromFile = CONTROLS[CARD_MATERIALS[name].id]!.map(({ name, type }) => [name, type]);
    expect(CARD_MATERIALS[name].controls).toEqual(fromFile);
  });
});

describe("cardLayers", () => {
  it.each(Object.entries(LOOKS))("gives %s's layers one argument per control, of its type, within its limits", (_, look) => {
    for (const layer of cardLayers(look, ART)) {
      const controls = CONTROLS[layer.material];
      expect(controls, layer.material).toBeDefined();
      expect(layer.args.map((arg) => arg.tag)).toEqual(controls!.map(({ type }) => TAG_OF_TYPE[type]));
      const args = named(layer);
      for (const { name, min, max } of controls!) {
        const value = args[name];
        if (typeof value !== "number") continue;
        expect(Number.isFinite(value), `${NAME_OF[layer.material]}.${name}`).toBe(true);
        if (min !== undefined) expect(value, `${NAME_OF[layer.material]}.${name}`).toBeGreaterThanOrEqual(min);
        if (max !== undefined) expect(value, `${NAME_OF[layer.material]}.${name}`).toBeLessThanOrEqual(max);
      }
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
    expect(named(progress)["fill"]).toBe(0.25);
  });

  it("darkens a candidate's wordmark print with progress", () => {
    expect(candidatePrint(0)).toMatchObject({ colour: "#C3C6CA", amount: 0.55 });
    expect(candidatePrint(1)).toMatchObject({ colour: "#62666E", amount: 0.9 });
    expect(candidatePrint(2)).toEqual(candidatePrint(1));
  });

  it("raises a member's wordmark out of the metal, with no print and no progress line", () => {
    for (const rank of TENURE_RANKS) {
      const layers = cardLayers(member(rank), ART);
      expect(materialsOf(layers)).toEqual(["body", "ink", "ink", "ink", "coat"]);
      expect(named(layers[0]!)["relief"]).toBeCloseTo(RANK_DESIGNS[rank.id].body.relief, 5);
    }
  });

  it("foils a member's mark, catching the rank's colour where the rank has one", () => {
    for (const rank of TENURE_RANKS) {
      // The mark is the art's blue channel, in ink.
      const layer = cardLayers(member(rank), ART).find((l) => NAME_OF[l.material] === "ink" && named(l)["channel"] === 2);
      const mark = named(layer!);
      expect(mark["foil"]).toBe(1);
      expect((mark["catch"] as number[])[3], rank.id).toBe(RANK_DESIGNS[rank.id].mark.catch === null ? 0 : 1);
    }
  });

  it("draws a member whose tenure is not known in the first rank's metal", () => {
    expect(cardLayers(member(null), ART)).toEqual(cardLayers(member(FIRST_RANK), ART));
  });

  it("tabs a Caution card over its right edge, on top of everything", () => {
    for (const rank of TENURE_RANKS) {
      const layers = cardLayers(member(rank, "caution"), ART);
      expect(materialsOf(layers).at(-1)).toBe("sticker");
      expect(layers.slice(0, -1)).toEqual(cardLayers(member(rank), ART));
    }
  });

  it("punches a Suspended card's hole and cuts its corner through the card, last", () => {
    for (const rank of TENURE_RANKS) {
      const layers = cardLayers(member(rank, "suspended"), ART);
      expect(materialsOf(layers).slice(-4)).toEqual(["coat", "ink", "ink", "ink"]);
      expect(layers.slice(-3).map((layer) => named(layer)["cut"])).toEqual([0, 0, 1]);
      expect(layers.slice(0, -3)).toEqual(cardLayers(member(rank), ART));
    }
  });

  it("shades the hole's upper rim, but edges it in a faint light on the black card, where a shade would not show", () => {
    for (const rank of TENURE_RANKS) {
      const upper = named(cardLayers(member(rank, "suspended"), ART).at(-2)!);
      const light = rank.family === "black";
      const expected = light ? SUSPENDED_PUNCH.edge : SUSPENDED_PUNCH.shade;
      expect(upper["amount"], rank.id).toBeCloseTo(expected.amount, 5);
      expect((upper["colour"] as number[])[0], rank.id).toBe(light ? 1 : 0);
    }
  });

  it("draws no overlay without its mask", () => {
    const { overlay: _, ...plain } = ART;
    expect(cardLayers(member(FIRST_RANK, "caution"), plain)).toEqual(cardLayers(member(FIRST_RANK), plain));
  });
});

/** A rectangle in dp, `left` and `right` from the card's right edge (negative: inside the card). */
interface Extent {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

const boxExtent = (box: OverlayBox): Extent => ({ left: -box.x, right: -box.x + box.width, top: box.y, bottom: box.y + box.height });

/** Room the box leaves round what is drawn in it, for soft edges and the tab's shadow. */
const ROOM = 2;

/** `inner` fits in `box` with `ROOM` to spare on every side but the card's edges, which clip anyway. */
function expectFits(inner: Extent, box: Extent, what: string) {
  expect(box.left, `${what}: left`).toBeLessThanOrEqual(inner.left - ROOM);
  expect(box.top, `${what}: top`).toBeLessThanOrEqual(inner.top - ROOM);
  expect(box.right, `${what}: right`).toBeGreaterThanOrEqual(Math.min(0, inner.right + ROOM));
  expect(box.bottom, `${what}: bottom`).toBeGreaterThanOrEqual(Math.min(CARD_HEIGHT, inner.bottom + ROOM));
}

describe("the overlays' boxes", () => {
  it("are the designs' own", () => {
    expect(OVERLAY_BOX).toEqual({ caution: CAUTION_TAB.box, suspended: SUSPENDED_PUNCH.box });
  });

  it("hold Caution's tab, its field and its \"!\" (as art.ts draws them)", () => {
    const box = boxExtent(CAUTION_TAB.box);
    const { shape, field, glyph } = CAUTION_TAB;
    const rect = (r: { x: number; y: number; width: number; height: number }): Extent => ({
      left: r.x,
      right: Math.min(0, r.x + r.width),
      top: r.y,
      bottom: r.y + r.height,
    });
    expectFits(rect(shape), box, "shape");
    expectFits(rect(field), box, "field");
    const r = glyph.size;
    expectFits({ left: glyph.x - r * 0.18, right: glyph.x + r * 0.18, top: glyph.y - r * 0.62, bottom: glyph.y + r * 0.68 }, box, "glyph");
  });

  it("hold Suspended's hole with its rims, and the cut corner with its lit edge (as art.ts draws them)", () => {
    const box = boxExtent(SUSPENDED_PUNCH.box);
    const { hole, cut, rim, shade } = SUSPENDED_PUNCH;
    const ring = hole.radius + 0.6 + Math.max(rim.width, shade.width) / 2;
    expectFits({ left: hole.x - ring, right: hole.x + ring, top: hole.y - ring, bottom: hole.y + ring }, box, "hole");
    // The lit edge runs from 1.2dp past the cut along the bottom to 1.2dp past it up the right edge.
    const reach = cut + 1.2 + rim.width / 2;
    expectFits({ left: -reach, right: 0, top: CARD_HEIGHT - reach, bottom: CARD_HEIGHT }, box, "cut");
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
    const tints = (family: TenureFamily) =>
      TENURE_RANKS.filter((rank) => rank.family === family).map((rank) => lightness(RANK_DESIGNS[rank.id].body.tint2));
    expect(Math.min(...tints("silver"))).toBeGreaterThan(Math.max(...tints("dark-silver")));
    expect(Math.min(...tints("dark-silver"))).toBeGreaterThan(Math.max(...tints("black")));
  });

  it("keeps Reliable a step lighter than the dark silvers after it, and every dark silver lighter than black", () => {
    const luma = (hex: string) => {
      const [r, g, b] = [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16)) as [number, number, number];
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const top = (id: keyof typeof RANK_DESIGNS) => luma(RANK_DESIGNS[id].body.tint);
    expect(RANK_STYLES.reliable.base).toBeDefined();
    expect(luma(RANK_STYLES.reliable.base!.tint)).toBeGreaterThan(luma(FAMILY_DESIGNS["dark-silver"]({ sheen: ["#FFFFFF", 0] }).body.tint));
    for (const id of ["reliable", "strong", "enduring"] as const) expect(top(id), id).toBeGreaterThan(top("veteran"));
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
