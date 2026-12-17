// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { Blake2256 } from "@polkadot-api/substrate-bindings";
import { describe, expect, it } from "vitest";

import { CARD_MATERIAL_SOURCES } from "@humanity/shared/card-looks/material-sources.ts";
import { CARD_MATERIALS, type CardMaterialName } from "@humanity/shared/card-looks/materials.ts";
import {
  NOISE_SLICE,
  controlsOf,
  fragmentOf,
  noiseImage,
  noiseImageSoon,
  noiseSeedOf,
} from "@humanity/shared/card-looks/webgl.ts";

const DIR = fileURLToPath(new URL("../../src/card-looks/materials/", import.meta.url));
const NAMES = Object.keys(CARD_MATERIALS) as CardMaterialName[];
const bytesOf = (name: CardMaterialName) => readFileSync(`${DIR}${CARD_MATERIALS[name].file}`);
const hex = (bytes: Uint8Array) => `0x${Buffer.from(bytes).toString("hex")}`;

describe("card materials", () => {
  it.each(NAMES)("names %s by the BLAKE2b-256 of its file", (name) => {
    expect(CARD_MATERIALS[name].id).toBe(hex(Blake2256(bytesOf(name))));
  });

  // The host refuses a material that is not in its one canonical spelling.
  it.each(NAMES)("keeps %s in the format's canonical shape", (name) => {
    const source = bytesOf(name).toString("utf8");
    expect(source.startsWith("// @material 1\n")).toBe(true);
    expect(source.endsWith("}\n")).toBe(true);
    expect(source).not.toMatch(/[ \t]\n/);
    expect(source).not.toMatch(/\r/);
    expect(source).toMatch(/^[\t\n -~]*$/);
    expect(source).toContain("vec4 material(vec2 uv)");
    for (const line of source.split("\n").filter((l) => l.startsWith("// @"))) {
      expect(line).toMatch(/^\/\/ @(material 1|control \{.*\})$/);
    }
  });

  it.each(NAMES)("carries %s's text, unchanged, for the app's renderer", (name) => {
    expect(CARD_MATERIAL_SOURCES[CARD_MATERIALS[name].id]).toBe(bytesOf(name).toString("utf8"));
  });

  it("is a small set: every file is a publish per network", () => {
    expect(NAMES.length).toBeLessThanOrEqual(5);
  });
});

describe("the WebGL renderer's reading of a material", () => {
  const ink = bytesOf("ink").toString("utf8");

  it("declares one uniform per control, in order", () => {
    const fragment = fragmentOf(ink);
    const declared = [...fragment.matchAll(/uniform (?:highp )?\w+ ((?:p|sp)_\w+);/g)].map((m) => m[1]);
    expect(declared).toEqual(controlsOf(ink).map(({ name, type }) => (type.startsWith("sampler") ? `sp_${name}` : `p_${name}`)));
  });

  it("reads the noise image as one channel, and a four-channel image whole", () => {
    const fragment = fragmentOf(ink);
    expect(fragment).toContain("(texture(r_noise, floor(q * 2.0) / 1024.0).r)");
    expect(fragment).toContain("vec4 art = texture(sp_art, at);");
  });

  it("reads a samplerFloat parameter as a float", () => {
    const source = [
      "// @material 1",
      '// @control {"name":"height","label":"Height","type":"samplerFloat"}',
      "vec4 material(vec2 uv) {",
      "  return vec4(vec3(texture(sp_height, vec2(uv.x, clamp(uv.y, 0.0, 1.0)))), 1.0);",
      "}",
      "",
    ].join("\n");
    expect(fragmentOf(source)).toContain("vec3((texture(sp_height, vec2(uv.x, clamp(uv.y, 0.0, 1.0))).r))");
  });

  it("seeds the noise as the host does: FNV-1a of the card's id", () => {
    expect(noiseSeedOf("")).toBe(0x811c9dc5);
    expect(noiseSeedOf("a")).toBe(0xe40c292c);
  });

  it("makes the noise image from BLAKE2b-256 chunks of the seed and the chunk's index", () => {
    const seed = noiseSeedOf("humanity");
    const image = noiseImage(seed);
    expect(image.length).toBe(1024 * 1024);
    const chunk = (index: number) => {
      const input = new Uint8Array(8);
      new DataView(input.buffer).setUint32(0, seed, true);
      new DataView(input.buffer).setUint32(4, index, true);
      return Blake2256(input);
    };
    expect(image.slice(0, 32)).toEqual(chunk(0));
    expect(image.slice(32 * 32767)).toEqual(chunk(32767));
  });

  it("makes the same noise a slice at a time, pausing between, and keeps it for every caller", async () => {
    const seed = noiseSeedOf("humanity, soon");
    let pauses = 0;
    const wait = async () => void pauses++;
    const [soon, again] = await Promise.all([noiseImageSoon(seed, wait), noiseImageSoon(seed, wait)]);
    expect(pauses).toBe((1024 * 1024) / 32 / NOISE_SLICE);
    expect(again).toBe(soon);
    expect(noiseImage(seed)).toBe(soon);
    const input = new Uint8Array(8);
    const view = new DataView(input.buffer);
    view.setUint32(0, seed, true);
    const expected = new Uint8Array(1024 * 1024);
    for (let index = 0; index < expected.length / 32; index++) {
      view.setUint32(4, index, true);
      expected.set(Blake2256(input), index * 32);
    }
    expect(hex(soon) === hex(expected)).toBe(true);
  });
});
