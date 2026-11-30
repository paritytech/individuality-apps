// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/** Native Pocket paper, relief, printed border and foil for the two authored finishes. */
import { candidateProgressLayer, faceStatusLabel, type PocketFace } from "@humanity/shared/pocket/humanity-face.ts";
import { archive, background, box, column, fillHeight, fillWidth, height, image, paddingEach, width, text,
  type ColorToken, type RendererNode } from "@humanity/shared/renderer/index.ts";
import candidateInk from "../assets/materials/candidate-ink.png?inline";
import candidateWordmark from "../assets/materials/candidate-wordmark.png?inline";
import devicehoodInk from "../assets/materials/devicehood-ink.png?inline";
import devicehoodWordmark from "../assets/materials/devicehood-wordmark.png?inline";
import emptyMask from "../assets/materials/empty-mask.png?inline";
import flame from "../assets/materials/flame.png?inline";
import flameRegions from "../assets/materials/flame-regions.png?inline";
import { MATERIAL_IDS } from "./material-ids.ts";

type Layer = Extract<RendererNode, { tag: "Materials" }>["value"]["props"]["layers"][number];
type Arg = Layer["args"][number];

// TruAPI encodes each f32 by its unsigned IEEE-754 bits.
const bits = new DataView(new ArrayBuffer(4));
function f32(n: number): number {
  bits.setFloat32(0, n);
  return bits.getUint32(0);
}
const scalar = (n: number): Arg => ({ tag: "Float", value: f32(n) });
const vec2 = (x: number, y: number): Arg => ({ tag: "Vec2", value: [x, y].map(f32) });
const vec3 = (x: number, y: number, z: number): Arg => ({ tag: "Vec3", value: [x, y, z].map(f32) });

function sampler(tag: "SamplerFloat" | "SamplerVec2" | "SamplerVec4", png: string): Arg {
  const bytes = atob(png.slice(png.indexOf(",") + 1));
  const hex = Array.from(bytes, (b) => b.charCodeAt(0).toString(16).padStart(2, "0")).join("");
  return { tag, value: { tag: "Source", value: { tag: "Inline", value: `0x${hex}` } } };
}

function paperLayers(candidate: boolean): Layer[] {
  const grain = candidate ? 0.85 : 1;
  const scale = candidate ? 0.95 : 1.25;
  const speckle = candidate ? 0.12 : 0;
  const empty = sampler("SamplerFloat", emptyMask);
  // Paper takes the logical card size, bloom bounds, base tint and finish controls.
  const paper: Layer = { material: MATERIAL_IDS.paper, args: [
    vec2(372, 234), vec2(0.56, 0.17), vec2(0.55, 0.8), candidate ? vec3(0.9, 0.903, 0.935) : vec3(0.88, 0.885, 0.915),
    ...[0.095, candidate ? 0.06 : 0.05, grain, scale, 0.32, speckle, candidate ? 0.7 : 0].map(scalar),
  ] };
  // Raised layers take coverage and region masks, followed by the relief and paper controls.
  const wordmark: Layer = { material: MATERIAL_IDS.raised, args: [
    sampler("SamplerFloat", candidate ? candidateWordmark : devicehoodWordmark), sampler("SamplerVec2", emptyMask),
    ...[0.85, 0.65, 234, candidate ? 0.4 : 0.32, 0.14, 0, 0, scale, 0.32, 0].map(scalar), vec2(0, 0),
  ] };
  // The raster contains border lettering and the generic profile icon, with a clear name field.
  const ink: Layer = { material: MATERIAL_IDS.print, args: [
    sampler("SamplerVec4", candidate ? candidateInk : devicehoodInk), scalar(0), scalar(1),
    { tag: "Vec4", value: [0, 0, 1, 1].map(f32) }, empty,
    ...[3.5, 0.5, 0.2, 1, 0, 10, 0, 0, 1.8, 0].map(scalar),
  ] };
  if (!candidate) return [paper, wordmark, ink];
  const relief: Layer = { material: MATERIAL_IDS.raised, args: [
    sampler("SamplerFloat", flame), sampler("SamplerVec2", flameRegions),
    ...[0.45, 0.65, 234, 0.14, 0.14, 1, grain, scale, 0.26, speckle].map(scalar), vec2(0, 0),
  ] };
  return [paper, relief, wordmark, ink];
}

function materials(layers: Layer[], child: RendererNode): RendererNode {
  return { tag: "Materials", value: { props: { layers }, children: [child] } };
}

const foil = materials([{ material: MATERIAL_IDS.strip, args: [
  vec2(372, 18), ...[0.32, 6, 9, 0.35].map(scalar), vec3(0.69, 0.71, 0.78),
] }], box([], { modifiers: [fillWidth(), height(18)] }));
const foilLayer = box([foil], { modifiers: [fillWidth(), paddingEach({ top: 197, end: 0, bottom: 0, start: 0 })] });

// Decode the immutable samplers once per finish and only on a host that draws them.
const finishes = new Map<boolean, Layer[]>();

export function materialFace({ name, state }: PocketFace, darkInk: ColorToken): RendererNode | null {
  if (state.kind !== "devicehood" && state.kind !== "candidate") return null;
  const candidate = state.kind === "candidate";
  let layers = finishes.get(candidate);
  if (!layers) {
    layers = paperLayers(candidate);
    finishes.set(candidate, layers);
  }
  const ground = darkInk === "FgPrimary" ? "BgSurfaceMain" : "FgPrimary";
  const identity = column([
    text(name, { style: "TitleMediumRegular", color: darkInk }),
    text(faceStatusLabel(state), { style: "BodyMediumRegular", color: darkInk }),
  ], { modifiers: [paddingEach({ start: 83, top: 18, end: 50, bottom: 0 })] });
  const qr = box([image(archive("pocket/qr-code.png"), { modifiers: [width(24), height(24)], fit: "Contain" })], {
    contentAlignment: "TopEnd", modifiers: [fillWidth(), paddingEach({ start: 0, top: 22, end: 22, bottom: 0 })],
  });
  return box([
    materials(layers, box([], { modifiers: [fillWidth(), fillHeight(), background(ground)] })),
    ...(state.kind === "candidate" ? [foilLayer, candidateProgressLayer(state)] : []),
    identity, qr,
  ], { contentAlignment: "TopStart", modifiers: [fillWidth(), fillHeight()] });
}
