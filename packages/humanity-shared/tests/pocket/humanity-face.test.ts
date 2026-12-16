// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import type { RendererNode } from "@parity/product-sdk/renderer";
import { describe, expect, it } from "vitest";

import { cardDesignOf } from "@humanity/shared/pocket/flat-designs.ts";
import { MARK, NAME, QR_BOX, STATUS, STRIPE_BOX, WORDMARK_CROP, WORDMARK_SLICES } from "@humanity/shared/pocket/card-layout.ts";
import { humanityFace, type PocketFaceState } from "@humanity/shared/pocket/humanity-face.ts";

import { androidVerdict, hostLayoutProblems, imagesIn, missingImages } from "./face-rules.ts";

/** Every state the face distinguishes. */
const STATES: Record<string, PocketFaceState> = {
  "not-enrolled": { kind: "not-enrolled" },
  devicehood: { kind: "devicehood" },
  "candidate-low": { kind: "candidate", score: 1, threshold: 10 },
  "candidate-full": { kind: "candidate", score: 10, threshold: 10 },
  "candidate-shares": { kind: "candidate", score: 30, threshold: 50 },
  "membership-ready": { kind: "membership-ready", weeks: 1 },
  member: { kind: "member", weeks: 3 },
  "member-long": { kind: "member", weeks: 500 },
  caution: { kind: "caution", misses: 2, allowedMisses: 3, window: 8 },
  suspended: { kind: "suspended" },
};

type Node = {
  tag: string;
  value?: { modifiers?: { tag: string; value: unknown }[]; props?: Record<string, unknown>; children?: Node[] };
};

const faceOf = (state: PocketFaceState) => humanityFace({ name: "alice.01", state }) as Node;
const imagesOf = (state: PocketFaceState) => imagesIn(faceOf(state) as RendererNode);

/** The layers directly under the face's root. */
const layersOf = (state: PocketFaceState) => faceOf(state).value?.children ?? [];
const modifier = (node: Node | undefined, tag: string) => node?.value?.modifiers?.find((m) => m.tag === tag)?.value;

/** The padding of the layer holding the Text `content`. */
function textAt(state: PocketFaceState, content: string): unknown {
  const holds = (node: Node): boolean =>
    (node.tag === "String" && (node.value as { text?: string } | undefined)?.text === content) || (node.value?.children ?? []).some(holds);
  return modifier(
    layersOf(state).find((layer) => holds(layer)),
    "Padding",
  );
}

/** The opacity, 0 to 1, of the root's full-card fill in `color`. */
function fillOf(state: PocketFaceState, color: string): number {
  const fill = layersOf(state).find(
    (layer) =>
      (layer.value?.children ?? []).length === 0 &&
      (modifier(layer, "Background") as { color?: string } | undefined)?.color === color &&
      modifier(layer, "FillHeight") === true,
  );
  return fill === undefined ? 0 : ((modifier(fill, "Opacity") as number | undefined) ?? 255) / 255;
}

const hex = (value: string) => [1, 3, 5].map((at) => Number.parseInt(value.slice(at, at + 2), 16));

describe("humanityFace", () => {
  for (const [name, state] of Object.entries(STATES)) {
    it(`${name} is a face the Android host can draw`, () => {
      expect(androidVerdict(faceOf(state) as RendererNode)).toEqual({ errors: [], warnings: [] });
    });
  }

  it("stays ASCII, since the host reads worker JS as Latin-1", () => {
    for (const state of Object.values(STATES)) {
      expect(JSON.stringify(faceOf(state))).toMatch(/^[\x20-\x7e]*$/);
    }
  });

  it("draws only PNG or WebP images the worker archive carries", () => {
    for (const state of Object.values(STATES)) expect(missingImages(faceOf(state) as RendererNode)).toEqual([]);
  });

  it("uses only layouts both hosts draw alike", () => {
    const problems = Object.entries(STATES).flatMap(([name, state]) =>
      hostLayoutProblems(faceOf(state) as RendererNode, name),
    );
    expect(problems).toEqual([]);
  });

  it("puts the mark, the name, the status word and the QR glyph where the materials card does", () => {
    const state: PocketFaceState = { kind: "member", weeks: 3 };
    const padding = (path: string) => imagesOf(state).find((image) => image.path === path)?.padding;

    expect(padding("pocket/mark.png")).toEqual({ top: MARK.top, end: 0, bottom: 0, start: MARK.left });
    expect(padding("pocket/qr.png")).toEqual({ top: QR_BOX.top, end: QR_BOX.right, bottom: 0, start: 0 });
    expect(textAt(state, "alice.01")).toEqual({ top: NAME.top, end: 0, bottom: 0, start: NAME.left });
    expect(textAt(state, "MEMBER")).toEqual({ top: STATUS.top, end: 0, bottom: 0, start: STATUS.left });
  });

  it("keeps the QR glyph just under the ribbon on a caution or suspended card", () => {
    const qrTop = (state: PocketFaceState) =>
      (imagesOf(state).find(({ path }) => path === "pocket/qr.png")?.padding as { top: number } | null)?.top;

    expect(qrTop({ kind: "devicehood" })).toBe(QR_BOX.top);
    expect(qrTop({ kind: "caution", misses: 2, allowedMisses: 3 })).toBe(56);
    expect(qrTop({ kind: "suspended" })).toBe(56);
  });

  it("draws the wordmark on every card, from the same image", () => {
    for (const state of Object.values(STATES)) {
      expect(imagesOf(state).filter(({ path }) => path === "pocket/wordmark.png")).toHaveLength(1);
    }
  });

  it("draws the rest of the wordmark past the narrowest card, in a row of slices", () => {
    const slices = imagesOf({ kind: "devicehood" }).filter(({ path }) => path.startsWith("pocket/wordmark-slices/"));
    expect(slices.map(({ path }) => path.split("/").pop())).toEqual(WORDMARK_SLICES.map(({ file }) => file));
    expect(slices.map(({ padding }) => (padding as { start: number }).start)).toEqual(
      WORDMARK_SLICES.map(() => WORDMARK_CROP.width),
    );
  });

  it("keeps the slices' layer from widening the card on iOS", () => {
    const layer = layersOf({ kind: "devicehood" }).find((node) =>
      JSON.stringify(node).includes("pocket/wordmark-slices/"),
    );
    expect(modifier(layer, "MinWidth")).toBe(0);
  });

  it.each(["devicehood", "candidate-low", "member"])("paints a %s card in its design's colour", (name) => {
    const state = STATES[name] as PocketFaceState;
    const design = cardDesignOf(state)!;
    const target = hex(design.body.tint).map((channel, i) => (channel + (hex(design.body.tint2)[i] ?? 0)) / 2);
    // The ground, FgPrimary over it, and FgSuccess over that, as the dark theme draws them.
    const grey = [11, 12, 15].map((ground, i) => ground + ([244, 244, 245][i]! - ground) * fillOf(state, "FgPrimary"));
    const drawn = grey.map((channel, i) => channel + ([34, 197, 94][i]! - channel) * fillOf(state, "FgSuccess"));
    for (const [i, channel] of drawn.entries()) expect(Math.abs(channel - target[i]!)).toBeLessThan(12);
  });

  it("tints a member's card green, and leaves the plastics grey", () => {
    expect(fillOf({ kind: "member", weeks: 3 }, "FgSuccess")).toBeGreaterThan(0);
    expect(fillOf({ kind: "devicehood" }, "FgSuccess")).toBe(0);
    expect(fillOf({ kind: "candidate", score: 1, threshold: 10 }, "FgSuccess")).toBe(0);
  });

  it("edges the caution and suspended cards, and only those", () => {
    const edges = (state: PocketFaceState) =>
      [
        ...JSON.stringify(faceOf(state)).matchAll(
          /"tag":"Border","value":\{"width":(\d+),"color":"(\w+)","shape":\{"tag":"Rounded","value":24\}/g,
        ),
      ].map(([, w, c]) => `${w} ${c}`);

    expect(edges({ kind: "caution", misses: 1, allowedMisses: 1 })).toEqual(["3 FgWarning"]);
    expect(edges({ kind: "suspended" })).toEqual(["3 FgError"]);
    expect(edges({ kind: "devicehood" })).toEqual([]);
    expect(edges({ kind: "member", weeks: 3 })).toEqual([]);
  });

  it("puts a candidate's stripe where the materials card does, and only a candidate's", () => {
    // The one Row that is not the wordmark's slices.
    const stripeLayer = (state: PocketFaceState) =>
      layersOf(state).find(
        (layer) => layer.value?.children?.[0]?.tag === "Row" && layer.value.children[0].value?.children?.[0]?.tag !== "Image",
      );

    expect(modifier(stripeLayer({ kind: "candidate", score: 4, threshold: 10 }), "Padding")).toEqual({
      top: STRIPE_BOX.top,
      end: STRIPE_BOX.right,
      bottom: 0,
      start: STRIPE_BOX.left,
    });
    expect(stripeLayer({ kind: "member", weeks: 3 })).toBeUndefined();
  });

  it("draws the same stripe for the same share of any threshold", () => {
    const at = (score: number, threshold: number) =>
      JSON.stringify(humanityFace({ name: "x", state: { kind: "candidate", score, threshold } }));

    expect(at(3, 10)).toBe(at(9, 30));
    expect(at(3, 10)).not.toBe(at(4, 10));
  });

  it("draws the worker's fill in place of the standing's while it eases", () => {
    const state: PocketFaceState = { kind: "candidate", score: 8, threshold: 10 };
    const standing = JSON.stringify(humanityFace({ name: "x", state }));

    expect(JSON.stringify(humanityFace({ name: "x", state, fill: 0.8 }))).toBe(standing);
    expect(JSON.stringify(humanityFace({ name: "x", state, fill: 0.2 }))).not.toBe(standing);
  });
});
