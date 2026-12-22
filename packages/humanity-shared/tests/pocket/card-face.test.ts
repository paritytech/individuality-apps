// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import { RendererNode } from "@parity/truapi";
import { describe, expect, it } from "vitest";

import { blueprintFace } from "@humanity/shared/pocket/card-blueprint.ts";
import { cardFaceKind, materialsFace } from "@humanity/shared/pocket/card-face.ts";
import type { PocketFace } from "@humanity/shared/pocket/humanity-face.ts";

const member: PocketFace = { name: "alice.01", state: { kind: "member", weeks: 3, tenureGames: null } };
const caution: PocketFace = { name: "alice.01", state: { kind: "caution", misses: 1, allowedMisses: 3, tenureGames: null } };
const suspended: PocketFace = { name: "alice.01", state: { kind: "suspended", tenureGames: null } };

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
  it("lays the design's stack over the blueprint with the person's words, which the host draws while the materials load", () => {
    const node = materialsFace(member) as Extract<RendererNode, { tag: "Materials" }>;
    expect(node.tag).toBe("Materials");
    expect(node.value.children).toEqual([blueprintFace({ name: "alice.01", status: "Member" })]);
  });

  it("draws Caution's look, the member's card with its tab on top", () => {
    const node = materialsFace(caution) as Extract<RendererNode, { tag: "Materials" }>;
    expect(node.tag).toBe("Materials");
    expect(node.value.props.layers.length).toBe((materialsFace(member) as typeof node).value.props.layers.length + 1);
  });

  it("is small: every face is sent whole, and the host stores each one", () => {
    for (const face of [member, caution, suspended]) expect(RendererNode.enc(materialsFace(face)).length).toBeLessThan(4 * 1024);
  });
});
