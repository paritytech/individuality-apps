// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * What every Pocket face must hold to, whichever of the card's faces it is:
 * checks the flat card's and the blueprint's tests share.
 */
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { androidLimits, validateFace, type RendererNode } from "@parity/product-sdk/renderer";

/** The worker's `public/`, which Vite copies into the archive an `Archive` source resolves in. */
const WORKER_PUBLIC = fileURLToPath(new URL("../../../../apps/humanity-worker/public/", import.meta.url));

type Node = {
  tag: string;
  value?: { modifiers?: { tag: string; value: unknown }[]; props?: Record<string, unknown>; children?: Node[] };
};

/** Every image in a face: its archive path, and the padding that places it. */
export function imagesIn(node: RendererNode, padding: unknown = null): { path: string; padding: unknown }[] {
  const { tag, value } = node as { tag: string; value?: Record<string, unknown> };
  const modifiers = (value?.["modifiers"] ?? []) as { tag: string; value: unknown }[];
  const own = modifiers.find((m) => m.tag === "Padding")?.value ?? padding;
  if (tag === "Image") {
    const source = (value?.["props"] as { source: { tag: string; value: string } }).source;
    return [{ path: source.tag === "Archive" ? source.value : `bulletin:${source.value}`, padding: own }];
  }
  return ((value?.["children"] ?? []) as RendererNode[]).flatMap((child) => imagesIn(child, own));
}

/** What the Android host's validator says of `face`, measured pretty-printed, as `write-pocket-faces.mts` ships the preview. */
export function androidVerdict(face: RendererNode): { errors: unknown[]; warnings: unknown[] } {
  const verdict = validateFace(JSON.stringify(face, null, 2), { host: androidLimits });
  return { errors: verdict.errors, warnings: verdict.warnings };
}

/** The images of `face` that are not a PNG or WebP in the worker archive (iOS decodes no SVG). */
export function missingImages(face: RendererNode): string[] {
  return imagesIn(face)
    .map(({ path }) => path)
    .filter((path) => !/^pocket\/.+\.(png|webp)$/.test(path) || !existsSync(WORKER_PUBLIC + path));
}

/**
 * Where `face` leaves a choice the Android (Compose) and iOS (SwiftUI) hosts
 * make differently: a node that pads along an axis it has a fixed size on
 * (Android pads outside a fixed size, iOS inside), a Box of several children
 * that names no alignment (iOS centres by default, Android starts top-left),
 * and a Row or Column of several children that does not spread them (iOS adds
 * its own gap otherwise).
 */
export function hostLayoutProblems(face: RendererNode, name = "face"): string[] {
  const problems: string[] = [];
  const walk = (node: Node, where: string) => {
    const mods = node.value?.modifiers ?? [];
    const padding = mods.find((m) => m.tag === "Padding")?.value as
      | { top: number; end: number; bottom?: number; start?: number }
      | undefined;
    if (padding) {
      const vertical = padding.top + (padding.bottom ?? padding.top);
      const horizontal = padding.end + (padding.start ?? padding.end);
      if (vertical > 0 && mods.some((m) => m.tag === "Height")) problems.push(`${where}: ${node.tag} pads a fixed height`);
      if (horizontal > 0 && mods.some((m) => m.tag === "Width")) problems.push(`${where}: ${node.tag} pads a fixed width`);
    }
    const children = node.value?.children ?? [];
    const props = node.value?.props ?? {};
    if (node.tag === "Box" && children.length > 1 && props["contentAlignment"] === undefined) {
      problems.push(`${where}: a Box of ${children.length} without a contentAlignment`);
    }
    const arrangement = node.tag === "Row" ? props["horizontalArrangement"] : props["verticalArrangement"];
    if ((node.tag === "Row" || node.tag === "Column") && children.length > 1 && !/^Space/.test(String(arrangement))) {
      problems.push(`${where}: a ${node.tag} of ${children.length} children without a spaced arrangement`);
    }
    children.forEach((child, i) => walk(child, `${where}/${i}`));
  };
  walk(face as Node, name);
  return problems;
}
