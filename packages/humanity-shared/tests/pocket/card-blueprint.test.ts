// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import type { RendererNode } from "@parity/product-sdk/renderer";
import { describe, expect, it } from "vitest";

import { blueprintFace } from "@humanity/shared/pocket/card-blueprint.ts";
import { MARK, QR_BOX, WORDMARK_CROP, WORDMARK_SLICES } from "@humanity/shared/card-looks/card-layout.ts";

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
    expect(imagesIn(face).map(({ path }) => path)).toContain("pocket/blueprint-wordmark.png");
  });

  it("traces the whole wordmark, its rest in slices past the narrowest card", () => {
    const slices = imagesIn(face).filter(({ path }) => path.startsWith("pocket/blueprint-wordmark-slices/"));
    expect(slices.map(({ path }) => path.split("/").pop())).toEqual(WORDMARK_SLICES.map(({ file }) => file));
    expect(slices.map(({ padding }) => (padding as { start: number }).start)).toEqual(
      WORDMARK_SLICES.map(() => WORDMARK_CROP.width),
    );
  });

  it("is the same every time, so a host can be sent it once", () => {
    expect(JSON.stringify(blueprintFace())).toBe(JSON.stringify(face));
  });
});
