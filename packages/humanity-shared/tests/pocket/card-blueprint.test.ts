// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import type { RendererNode } from "@parity/product-sdk/renderer";
import { describe, expect, it } from "vitest";

import { blueprintFace } from "@humanity/shared/pocket/card-blueprint.ts";
import { BLUEPRINT_WORDMARK, MARK, QR_BOX } from "@humanity/shared/card-looks/card-layout.ts";

import { androidVerdict, hostLayoutProblems, imagesIn, missingImages } from "./face-rules.ts";

describe("blueprintFace", () => {
  const face = blueprintFace() as RendererNode;

  it("is a face the Android host can draw", () => {
    expect(androidVerdict(face)).toEqual({ errors: [], warnings: [] });
  });

  it("draws only PNG images the worker archive carries", () => {
    expect(missingImages(face)).toEqual([]);
  });

  it("uses only layouts both hosts draw alike", () => {
    expect(hostLayoutProblems(face, "blueprint")).toEqual([]);
  });

  it("says nothing about anyone: no text at all", () => {
    expect(JSON.stringify(face)).not.toMatch(/"tag":"(Text|String)"/);
  });

  it("traces the mark and the QR glyph where the card draws them", () => {
    const padding = (path: string) => imagesIn(face).find((image) => image.path === path)?.padding;
    expect(padding("pocket/blueprint-mark.png")).toEqual({ top: MARK.top, end: 0, bottom: 0, start: MARK.left });
    expect(padding("pocket/blueprint-qr.png")).toEqual({ top: QR_BOX.top, end: QR_BOX.right, bottom: 0, start: 0 });
  });

  it("traces the wordmark in one image as wide as the card, its height left to its proportions", () => {
    const wordmarks = imagesIn(face).filter(({ path }) => path.includes("wordmark"));
    expect(wordmarks.map(({ path }) => path)).toEqual([`pocket/${BLUEPRINT_WORDMARK.file}`]);

    const nodes: { modifiers: { tag: string }[] }[] = [];
    JSON.stringify(face, (_, value) => {
      if (value?.props?.source?.value === `pocket/${BLUEPRINT_WORDMARK.file}`) nodes.push(value);
      return value;
    });
    expect(nodes.map(({ modifiers }) => modifiers.map(({ tag }) => tag))).toEqual([["FillWidth", "Opacity"]]);
  });

  it("is the same every time, so a host can be sent it once", () => {
    expect(JSON.stringify(blueprintFace())).toBe(JSON.stringify(face));
  });
});
