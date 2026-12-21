// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import type { RendererNode } from "@parity/truapi";
import { describe, expect, it } from "vitest";

import { blueprintFace } from "@humanity/shared/pocket/card-blueprint.ts";
import type { CardArt } from "@humanity/shared/card-looks/layers.ts";
import { cardFaceKind, materialsFace } from "@humanity/shared/pocket/card-face.ts";
import type { PocketFace } from "@humanity/shared/pocket/humanity-face.ts";

const ART: CardArt = { art: "0x89504e47", qr: "0x89504e47" };
const member: PocketFace = { name: "alice.01", state: { stage: "member", mark: null, tenureGames: null } };
const caution: PocketFace = { name: "alice.01", state: { stage: "member", mark: "at-risk", tenureGames: null } };
const suspended: PocketFace = { name: "alice.01", state: { stage: "suspended", restoring: false, tenureGames: null } };

describe("cardFaceKind", () => {
  const look = (face: PocketFace | null, hostDrawsMaterials: boolean, materialsFailed = false) =>
    cardFaceKind({ face, hostDrawsMaterials, materialsFailed });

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

  it("draws Caution and Suspended with materials too", () => {
    expect(look(caution, true)).toBe("materials");
    expect(look(suspended, true)).toBe("materials");
  });
});

describe("materialsFace", () => {
  it("lays the design's stack over the blueprint, which the host draws while the materials load", () => {
    const node = materialsFace(member, ART) as Extract<RendererNode, { tag: "Materials" }>;
    expect(node.tag).toBe("Materials");
    expect(node.value.children).toEqual([blueprintFace()]);
  });

  it("draws Caution's look, the member's card with its tab on top", () => {
    const node = materialsFace(caution, { ...ART, overlay: "0x89504e47" }) as Extract<RendererNode, { tag: "Materials" }>;
    expect(node.tag).toBe("Materials");
    expect(node.value.props.layers.length).toBe((materialsFace(member, ART) as typeof node).value.props.layers.length + 1);
  });

  it("adds little to the shader card: the blueprint under it is a small, fixed size", () => {
    // The shader card carries its art inline; the blueprint must stay a rounding error next to it.
    expect(JSON.stringify(blueprintFace()).length).toBeLessThan(16 * 1024);
  });
});
