// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import type { RendererNode } from "@parity/truapi";
import { describe, expect, it } from "vitest";

import { blueprintFace } from "@humanity/shared/pocket/card-blueprint.ts";
import { cardLook, materialsFace } from "@humanity/shared/pocket/card-face.ts";
import type { CardArt } from "@humanity/shared/pocket/card-designs.ts";
import { humanityFace, type PocketFace } from "@humanity/shared/pocket/humanity-face.ts";

const ART: CardArt = { art: "0x89504e47", qr: "0x89504e47" };
const member: PocketFace = { name: "alice.01", state: { kind: "member", weeks: 3 } };
const caution: PocketFace = { name: "alice.01", state: { kind: "caution", misses: 1, allowedMisses: 3 } };

describe("cardLook", () => {
  const look = (face: PocketFace | null, hostDrawsMaterials: boolean, materialsFailed = false) =>
    cardLook({ face, hostDrawsMaterials, materialsFailed });

  it("draws the blueprint while the card is not set up, on every host", () => {
    expect(look(null, true)).toBe("blueprint");
    expect(look(null, false)).toBe("blueprint");
    expect(look(null, true, true)).toBe("blueprint");
  });

  it("draws the materials card where the host draws materials", () => {
    expect(look(member, true)).toBe("materials");
  });

  it("draws the flat card where the host draws none, or reported them failing", () => {
    expect(look(member, false)).toBe("flat");
    expect(look(member, true, true)).toBe("flat");
  });

  it("draws a standing with no design flat everywhere", () => {
    expect(look(caution, true)).toBe("flat");
  });
});

describe("materialsFace", () => {
  it("lays the design's stack over the blueprint, which the host draws while the materials load", () => {
    const node = materialsFace(member, ART) as Extract<RendererNode, { tag: "Materials" }>;
    expect(node.tag).toBe("Materials");
    expect(node.value.children).toEqual([blueprintFace()]);
  });

  it("draws a standing with no design as its flat face", () => {
    expect(materialsFace(caution, ART)).toEqual(humanityFace(caution));
  });

  it("adds little to the shader card: the blueprint under it is a small, fixed size", () => {
    // The shader card carries its art inline; the blueprint must stay a rounding error next to it.
    expect(JSON.stringify(blueprintFace()).length).toBeLessThan(16 * 1024);
  });
});
