// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import type { MaterialInstance, RendererNode } from "@parity/truapi";
import { Blake2256 } from "@polkadot-api/substrate-bindings";
import { describe, expect, it } from "vitest";

import {
  CARD_MATERIAL_IDS,
  cardDesignOf,
  cardLayers,
  materialsFace,
  type CardArt,
} from "@humanity/shared/pocket/card-designs.ts";
import { humanityFace, type PocketFaceState } from "@humanity/shared/pocket/humanity-face.ts";

const MATERIALS = fileURLToPath(new URL("../../src/pocket/materials/", import.meta.url));
const FILES = { glass: "card-glass.glsl", ink: "card-ink.glsl", coat: "card-coat.glsl" } as const;
const text = (name: keyof typeof FILES) => readFileSync(`${MATERIALS}${FILES[name]}`, "utf8");

/** The `type` of each `// @control` line, in order: one argument each, in that order. */
function controlTypes(source: string): string[] {
  return source
    .split("\n")
    .filter((line) => line.startsWith("// @control "))
    .map((line) => (JSON.parse(line.slice("// @control ".length)) as { type: string }).type);
}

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

const ART: CardArt = { art: "0x89504e47", qr: "0x89504e47", stripe: "0x89504e47" };

const STATES: Record<string, PocketFaceState> = {
  "not-enrolled": { kind: "not-enrolled" },
  devicehood: { kind: "devicehood" },
  candidate: { kind: "candidate", score: 6, threshold: 10 },
  "membership-ready": { kind: "membership-ready", weeks: 1 },
  member: { kind: "member", weeks: 60 },
  caution: { kind: "caution", misses: 2, allowedMisses: 3, window: 8 },
  suspended: { kind: "suspended" },
};

describe("card materials", () => {
  it.each(Object.keys(FILES) as (keyof typeof FILES)[])("names %s by the BLAKE2b-256 of its file", (name) => {
    const hash = `0x${Buffer.from(Blake2256(readFileSync(`${MATERIALS}${FILES[name]}`))).toString("hex")}`;
    expect(CARD_MATERIAL_IDS[name]).toBe(hash);
  });

  // The host refuses a material that is not in its one canonical spelling.
  it.each(Object.keys(FILES) as (keyof typeof FILES)[])("keeps %s in the format's canonical shape", (name) => {
    const source = text(name);
    expect(source.startsWith("// @material 1\n")).toBe(true);
    expect(source.endsWith("}\n")).toBe(true);
    expect(source).not.toMatch(/[ \t]\n/);
    expect(source).not.toMatch(/\r/);
  });
});

describe("card designs", () => {
  const byId = Object.fromEntries(
    (Object.keys(FILES) as (keyof typeof FILES)[]).map((name) => [CARD_MATERIAL_IDS[name], controlTypes(text(name))]),
  );

  it.each(["devicehood", "candidate", "member"])("gives a %s layer one argument per control, typed as declared", (key) => {
    const design = cardDesignOf(STATES[key] as PocketFaceState);
    expect(design).not.toBeNull();
    const layers: MaterialInstance[] = cardLayers(design!, ART);
    for (const layer of layers) {
      const declared = byId[layer.material];
      expect(declared, layer.material).toBeDefined();
      expect(layer.args.map((arg) => arg.tag)).toEqual(declared!.map((type) => TAG_OF_TYPE[type]));
    }
  });

  it("dresses each standing in its own design, and leaves caution and suspended plain", () => {
    const devicehood = cardDesignOf({ kind: "devicehood" });
    const candidate = cardDesignOf({ kind: "candidate", score: 1, threshold: 10 });
    const member = cardDesignOf({ kind: "member", weeks: 3 });
    expect(cardDesignOf({ kind: "not-enrolled" })).toBe(devicehood);
    expect(cardDesignOf({ kind: "membership-ready", weeks: 1 })).toBe(member);
    expect(new Set([devicehood, candidate, member]).size).toBe(3);
    expect(cardDesignOf({ kind: "caution", misses: 1, allowedMisses: 3 })).toBeNull();
    expect(cardDesignOf({ kind: "suspended" })).toBeNull();
  });

  it("draws the plain face under the stack, so a host that falls back shows today's card", () => {
    const face = { name: "alice.01", state: STATES.member as PocketFaceState };
    const node = materialsFace(face, ART) as Extract<RendererNode, { tag: "Materials" }>;
    expect(node.tag).toBe("Materials");
    expect(node.value.children).toEqual([humanityFace(face)]);
  });

  it("draws the plain face alone with no design or no art", () => {
    const caution = { name: "alice.01", state: STATES.caution as PocketFaceState };
    expect(materialsFace(caution, ART)).toEqual(humanityFace(caution));
    const member = { name: "alice.01", state: STATES.member as PocketFaceState };
    expect(materialsFace(member, null)).toEqual(humanityFace(member));
  });

  it("places the stripe only when the art carries one", () => {
    const design = cardDesignOf(STATES.candidate as PocketFaceState)!;
    const withStripe = cardLayers(design, ART).length;
    const without = cardLayers(design, { art: ART.art, qr: ART.qr }).length;
    expect(withStripe).toBe(without + 1);
  });
});
