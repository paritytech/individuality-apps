// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import type { RendererNode } from "@parity/product-sdk/renderer";
import { describe, expect, it } from "vitest";

import { blueprintFace } from "@humanity/shared/pocket/card-blueprint.ts";
import { flatNameWidth } from "@humanity/shared/pocket/flat-name.ts";
import { MARK, NAME, NAME_ROOM, QR_BOX, STATUS, TEXT_BOX, WORDMARK_CROP, WORDMARK_SLICES } from "@humanity/shared/card-looks/card-layout.ts";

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

describe("blueprintFace with a person's words", () => {
  const face = blueprintFace({ name: "alice.01", status: "Fresh Member" }) as RendererNode;
  const layers = (node: RendererNode) => (node as Extract<RendererNode, { tag: "Box" }>).value.children;
  /** The layers the words add, in drawing order. */
  const added = layers(face).slice(layers(blueprintFace() as RendererNode).length - 1, -1);
  const texts = (node: unknown): string[] => [...JSON.stringify(node).matchAll(/"text":"([^"]*)"/g)].map((m) => m[1]!);

  it("is a face both hosts draw alike", () => {
    expect(androidVerdict(face)).toEqual({ errors: [], warnings: [] });
    expect(hostLayoutProblems(face, "blueprint with words")).toEqual([]);
  });

  it("adds a solid ground, then the name and the status over it, and nothing after them but the card's edge", () => {
    expect(added).toHaveLength(3);
    expect(JSON.stringify(added[0])).toContain('"color":"BgSurfaceMain"');
    expect(JSON.stringify(added[0])).not.toContain("Opacity");
    expect(added.map(texts)).toEqual([[], ["alice.01"], ["FRESH MEMBER"]]);
  });

  it("puts the ground where the text material reads, and the words inside it", () => {
    const paddingOf = (node: unknown) => /"Padding","value":(\{[^}]*\})/.exec(JSON.stringify(node))![1]!;
    expect(JSON.parse(paddingOf(added[0]))).toEqual({ top: TEXT_BOX.top, end: TEXT_BOX.right, bottom: 0, start: TEXT_BOX.left });
    expect(JSON.parse(paddingOf(added[1]))).toEqual({ top: NAME.top, end: 0, bottom: 0, start: NAME.left });
    expect(JSON.parse(paddingOf(added[2]))).toEqual({ top: STATUS.top, end: 0, bottom: 0, start: STATUS.left });
  });

  it("has no status line where the card has none, and cuts a long name short of the QR glyph", () => {
    expect(texts(blueprintFace({ name: "alice.01", status: null }))).toEqual(["alice.01"]);
    const [name] = texts(blueprintFace({ name: "wolfeschlegelsteinhausen.9999", status: null }));
    expect(name).toMatch(/^wolfe.*\.\.\.$/);
    expect(flatNameWidth(name!)).toBeLessThanOrEqual(NAME_ROOM);
  });
});
