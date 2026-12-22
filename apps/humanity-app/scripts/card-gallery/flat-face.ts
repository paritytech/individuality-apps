// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * A renderer tree drawn as the DOM, the way the Android host lays it out in
 * Compose, so the gallery can show the flat card beside the materials card.
 *
 * Only what the flat face uses: Box, Row, Column, Text and Image, and the
 * modifiers in Compose's order (`JsModifierExt.kt` in `trinity-user-agents`):
 * opacity, then the background and border, then the padding, then the size,
 * so a padding sits outside a fixed size and a fill takes what is left. Tokens
 * are the dark theme's (`DARK_THEME`), text is the phone's in the SDK's presets, and
 * images come from the worker's `public/` (the archive the host reads them
 * from), the PNGs `npm run humanity:pocket:images` renders. It is a preview,
 * not the host: what it shows is right where the face rules (`face-rules.ts`)
 * keep both hosts alike.
 */
import { DARK_THEME } from "@humanity/shared/card-looks/flat.ts";
import type { ColorToken, Modifier, RendererNode, Shape, TypographyStyle } from "@humanity/shared/renderer/index.ts";

/** The SDK's text presets as the host sets them: size and line height in sp, weight, family. */
const TYPE: Record<TypographyStyle, [number, number, number, string]> = {
  HeadlineLarge: [32, 40, 700, "Manrope"],
  TitleMediumRegular: [16, 24, 600, "Manrope"],
  BodyLargeRegular: [16, 24, 400, "Inter"],
  BodyMediumRegular: [14, 20, 400, "Inter"],
  BodySmallRegular: [12, 16, 400, "Inter"],
};

const SELF: Record<string, string> = { Start: "start", Top: "start", Center: "center", End: "end", Bottom: "end" };
const ARRANGE: Record<string, string> = {
  Start: "flex-start",
  End: "flex-end",
  Center: "center",
  SpaceBetween: "space-between",
  SpaceAround: "space-around",
  SpaceEvenly: "space-evenly",
};
const FIT: Record<string, string> = { None: "none", Fill: "fill", Cover: "cover", Contain: "contain", ScaleDown: "scale-down" };

type Value = { modifiers?: Modifier[]; props?: Record<string, unknown>; children?: RendererNode[] };

const colour = (token: ColorToken) => DARK_THEME[token];
const radius = (shape: Shape | undefined) =>
  shape === undefined || shape.tag === "Square" ? "0" : shape.tag === "Circle" ? "50%" : `${shape.value}px`;

/** Applies `modifiers` to `el` in Compose's order. */
function modify(el: HTMLElement, modifiers: Modifier[]): void {
  const style = el.style;
  // Positioned, so every node paints in tree order as the host's do: CSS
  // otherwise paints a faded node (a stacking context) over a later solid one.
  style.position = "relative";
  style.boxSizing = "content-box";
  style.flexShrink = "0";
  style.minWidth = "0";
  style.minHeight = "0";
  let fixedWidth = false;
  for (const modifier of modifiers) {
    switch (modifier.tag) {
      case "Opacity":
        style.opacity = String(modifier.value / 255);
        break;
      case "Background":
        style.background = colour(modifier.value.color);
        style.borderRadius = radius(modifier.value.shape);
        if (modifier.value.shape !== undefined) style.overflow = "hidden";
        break;
      case "Border":
        style.boxShadow = `inset 0 0 0 ${modifier.value.width}px ${colour(modifier.value.color)}`;
        style.borderRadius = radius(modifier.value.shape);
        break;
      case "Padding":
      case "Margin": {
        const { top, end, bottom, start } = modifier.value;
        const box = [top, end, bottom ?? top, start ?? end].map((v) => `${v}px`).join(" ");
        if (modifier.tag === "Padding") style.padding = box;
        else style.margin = box;
        break;
      }
      case "Width":
        style.width = `${modifier.value}px`;
        fixedWidth = true;
        break;
      case "Height":
        style.height = `${modifier.value}px`;
        break;
      case "MinWidth":
        style.minWidth = `${modifier.value}px`;
        break;
      case "MinHeight":
        style.minHeight = `${modifier.value}px`;
        break;
      case "FillWidth":
        if (modifier.value) {
          style.width = "100%";
          style.boxSizing = "border-box";
        }
        break;
      case "FillHeight":
        if (modifier.value) {
          style.height = "100%";
          style.boxSizing = "border-box";
        }
        break;
      case "BlendingMode":
        style.mixBlendMode = modifier.value.replaceAll(/([a-z])([A-Z])/g, "$1-$2").toLowerCase();
        break;
    }
  }
  if (fixedWidth && style.boxSizing === "border-box") style.boxSizing = "content-box";
}

/** Places a Box's child by the Box's `contentAlignment`. */
function align(child: HTMLElement, alignment: string): void {
  const [, vertical = "Top", horizontal = "Start"] = /^(Top|Center|Bottom)(Start|Center|End)?$/.exec(alignment) ?? [];
  child.style.gridArea = "1 / 1";
  child.style.alignSelf = SELF[vertical] ?? "start";
  child.style.justifySelf = SELF[horizontal ?? "Center"] ?? "center";
}

/** The DOM of `node`. */
export function domOf(node: RendererNode): HTMLElement {
  const value = (node as { value?: Value }).value ?? {};
  const props = value.props ?? {};
  const children = value.children ?? [];
  switch (node.tag) {
    case "Box": {
      const el = document.createElement("div");
      el.style.display = "grid";
      el.style.gridTemplate = "minmax(0, auto) / minmax(0, auto)";
      modify(el, value.modifiers ?? []);
      if (el.style.width === "100%" || el.style.width.endsWith("px")) el.style.gridTemplateColumns = "100%";
      if (el.style.height === "100%" || el.style.height.endsWith("px")) el.style.gridTemplateRows = "100%";
      for (const child of children) {
        const dom = domOf(child);
        align(dom, String(props["contentAlignment"] ?? "TopStart"));
        el.append(dom);
      }
      return el;
    }
    case "Row":
    case "Column": {
      const el = document.createElement("div");
      el.style.display = "flex";
      el.style.flexDirection = node.tag === "Row" ? "row" : "column";
      const across = node.tag === "Row" ? props["verticalAlignment"] : props["horizontalAlignment"];
      const along = node.tag === "Row" ? props["horizontalArrangement"] : props["verticalArrangement"];
      el.style.alignItems = { start: "flex-start", center: "center", end: "flex-end" }[SELF[String(across ?? "Start")] ?? "start"] ?? "flex-start";
      el.style.justifyContent = ARRANGE[String(along ?? "Start")] ?? "flex-start";
      modify(el, value.modifiers ?? []);
      for (const child of children) el.append(domOf(child));
      return el;
    }
    case "Text": {
      const el = document.createElement("div");
      const [size, line, weight, family] = TYPE[(props["style"] as TypographyStyle | undefined) ?? "BodyMediumRegular"];
      el.style.font = `${weight} ${size}px/${line}px "${family}", sans-serif`;
      el.style.whiteSpace = "nowrap";
      el.style.color = colour((props["color"] as ColorToken | undefined) ?? "FgPrimary");
      el.textContent = children.map((child) => (child as { value?: { text?: string } }).value?.text ?? "").join("");
      modify(el, value.modifiers ?? []);
      return el;
    }
    case "Image": {
      const el = document.createElement("img");
      const source = props["source"] as { tag: string; value: string };
      el.src = source.tag === "Archive" ? `/${source.value}` : "";
      el.style.display = "block";
      el.style.objectFit = FIT[String(props["fit"] ?? "Fill")] ?? "fill";
      modify(el, value.modifiers ?? []);
      return el;
    }
    default:
      return document.createElement("div");
  }
}

/** Waits until every image under `el` has loaded; rejects, naming it, if one does not. */
export async function imagesLoaded(el: HTMLElement): Promise<void> {
  await Promise.all(
    [...el.querySelectorAll("img")].map(async (img) => {
      if (!img.complete) {
        await new Promise<void>((resolve, reject) => {
          img.addEventListener("load", () => resolve(), { once: true });
          img.addEventListener("error", () => reject(new Error(`no image at ${img.src}`)), { once: true });
        });
      }
      if (img.naturalWidth === 0) throw new Error(`no image at ${img.src}`);
      await img.decode();
    }),
  );
}
