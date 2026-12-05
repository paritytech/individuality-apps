// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * The Pocket card as a materials stack, for a host that draws materials.
 *
 * A material is a small shader in the Shaderlab format (`materials/*.glsl`),
 * published to Bulletin and named by the BLAKE2b-256 hash of its file. The
 * host fetches each one by that ID, checks it, and runs the stack over the
 * card on the phone's GPU, following the phone's tilt. Here the stack is one
 * `Materials` node over the whole face, with the plain `humanityFace` as its
 * children: a host that cannot draw a layer, or loses the material, draws
 * exactly the card it would draw without materials.
 *
 * Each standing has a design: frosted white plastic for Devicehood, smoky
 * plastic for a Candidate, emerald glass with an inner glow for a member.
 * Caution and Suspended stay plain. The card's art (name, mark, wordmark,
 * stripe, QR glyph) is drawn by the worker as mask images (`CardArt`), since
 * only it has a canvas; this module only places them.
 */
import type { MaterialInstance, Parameter, RendererNode } from "@parity/truapi";

import { humanityFace, type PocketFace, type PocketFaceState } from "@humanity/shared/pocket/humanity-face.ts";

/** BLAKE2b-256 of each file in `materials/`; `card-designs.test.ts` hashes the files. */
export const CARD_MATERIAL_IDS = {
  glass: "0x26ebb704803ed09e652b0a652c33a79a232604920e86a7c7c8e2265fe59df7aa",
  ink: "0x2d1b47f136b12dcbe88d4e55a73cf1acba8c11aa4436f09eba83edb54e7fc28b",
  coat: "0x1703628b7e362454a431cd82e449baf6d4abe6b027fbade18b813dd3f6276b8f",
} as const;

/** Pocket cards are this tall in dp; materials place art from the height. */
export const CARD_HEIGHT = 234;
/** The card art's canvas, in dp: wider than any Pocket column, drawn from the card's top-left. */
export const ART_WIDTH = 420;
/** The QR glyph's box, anchored to the card's top-right corner. */
export const QR_BOX = { right: 16, top: 16, size: 26 } as const;
/** The candidate's stripe, stretched between these insets above the wordmark. */
export const STRIPE_BOX = { left: 16, right: 16, top: 188, height: 7 } as const;

/**
 * The mask images a design reads, as `0x`-prefixed PNG hex, each at most
 * 64 KiB (the host's inline image limit).
 *
 * - `art`: `ART_WIDTH` x `CARD_HEIGHT` dp. Red is the name and status ink,
 *   green the wordmark's raised relief, blue the Polkadot mark.
 * - `qr`: the QR glyph in red, `QR_BOX.size` dp square.
 * - `stripe`: the candidate's ten segments in red, the lit ones full and the
 *   rest faint, drawn `STRIPE_BOX.height` dp tall and stretched to the card.
 */
export interface CardArt {
  art: string;
  qr: string;
  stripe?: string;
}

/** Light follows tilt eased in around the resting pose, never flat, with a slow idle drift. */
const TILT = { amount: 0.7, rangeDegrees: 22, restPitchDegrees: 40, tail: 0.18, drift: 0.04 } as const;

interface Body {
  tint: string;
  tint2: string;
  arc: number;
  glow: readonly [colour: string, strength: number];
  film: number;
  frost: number;
  relief: number;
  thickness: number;
}

export interface Design {
  body: Body;
  /** Name and status. */
  ink: string;
  /** The Polkadot mark: printed, or hot-foil metal. */
  mark: { colour: string; foil: boolean };
  qr: string;
  stripe: string;
  /** The clear coat's highlight. */
  coat: number;
}

/** Devicehood: milky, frosted white plastic, printed. */
const FROSTED_PLASTIC: Design = {
  body: { tint: "#ECEDEF", tint2: "#D3D6DB", arc: 0, glow: ["#FFFFFF", 0], film: 0, frost: 1, relief: 0.8, thickness: 2.5 },
  ink: "#3A3D44",
  mark: { colour: "#9CA1AA", foil: false },
  qr: "#9CA1AA",
  stripe: "#3A3D44",
  coat: 0.3,
};

/** Candidate: smoky grey translucent plastic, printed. */
const SMOKY_PLASTIC: Design = {
  body: { tint: "#CDD0D5", tint2: "#A2A7AF", arc: 0, glow: ["#FFFFFF", 0], film: 0, frost: 0.6, relief: 1.2, thickness: 3 },
  ink: "#24262B",
  mark: { colour: "#5E636C", foil: false },
  qr: "#6E737C",
  stripe: "#24262B",
  coat: 0.3,
};

/** Member: emerald glass with an inner glow, a silver foil mark. Later tenures get their own designs. */
const EMERALD_GLASS: Design = {
  body: { tint: "#E2F1E8", tint2: "#9CC9B0", arc: 0.5, glow: ["#BFF5D8", 0.4], film: 0, frost: 0, relief: 2.2, thickness: 4 },
  ink: "#10291D",
  mark: { colour: "#C2CBC6", foil: true },
  qr: "#55806A",
  stripe: "#10291D",
  coat: 0.3,
};

/** The design a standing wears, or null for one drawn plain. */
export function cardDesignOf(state: PocketFaceState): Design | null {
  switch (state.kind) {
    case "not-enrolled":
    case "devicehood":
      return FROSTED_PLASTIC;
    case "candidate":
      return SMOKY_PLASTIC;
    case "membership-ready":
    case "member":
      return EMERALD_GLASS;
    case "caution":
    case "suspended":
      return null;
  }
}

/** Whether `state` is drawn with materials at all: the worker draws art only for these. */
export function hasCardDesign(state: PocketFaceState): boolean {
  return cardDesignOf(state) !== null;
}

/** IEEE 754 single-precision bit patterns, which is how a material takes numbers. */
function bits(value: number): number {
  return new Uint32Array(new Float32Array([value]).buffer)[0] ?? 0;
}

const float = (value: number): Parameter => ({ tag: "Float", value: bits(value) });
const vec4 = (values: readonly number[]): Parameter => ({ tag: "Vec4", value: values.map(bits) });

/** `#RRGGBB` as 0-1 channels. */
function rgb(hex: string): [number, number, number] {
  const byte = (at: number) => Number.parseInt(hex.slice(at, at + 2), 16) / 255;
  return [byte(1), byte(3), byte(5)];
}

const vec3 = (hex: string): Parameter => ({ tag: "Vec3", value: rgb(hex).map(bits) });
const image = (hex: string): Parameter => ({
  tag: "SamplerVec4",
  value: { tag: "Source", value: { tag: "Inline", value: hex as `0x${string}` } },
});
const tilt = (): Parameter[] =>
  [TILT.amount, TILT.rangeDegrees, TILT.restPitchDegrees, TILT.tail, TILT.drift].map(float);

function glassLayer(art: string, body: Body): MaterialInstance {
  const [glowColour, glowStrength] = body.glow;
  return {
    material: CARD_MATERIAL_IDS.glass,
    args: [
      image(art),
      vec3(body.tint),
      vec3(body.tint2),
      float(body.arc),
      float(0),
      vec4([...rgb(glowColour), glowStrength]),
      float(body.film),
      float(body.frost),
      float(body.relief),
      float(body.thickness),
      float(ART_WIDTH),
      float(CARD_HEIGHT),
      ...tilt(),
    ],
  };
}

const ANCHOR = { left: 0, right: 1, stretch: 2 } as const;

interface InkLayer {
  image: string;
  channel: 0 | 1 | 2;
  box: readonly [number, number, number, number];
  anchor: (typeof ANCHOR)[keyof typeof ANCHOR];
  colour: string;
  amount: number;
  grain: number;
  foil: number;
}

function inkLayer(ink: InkLayer): MaterialInstance {
  return {
    material: CARD_MATERIAL_IDS.ink,
    args: [
      image(ink.image),
      float(ink.channel),
      vec4(ink.box),
      float(ink.anchor),
      vec3(ink.colour),
      float(ink.amount),
      float(ink.grain),
      float(ink.foil),
      float(0),
      float(CARD_HEIGHT),
      ...tilt(),
    ],
  };
}

function coatLayer(gloss: number): MaterialInstance {
  return { material: CARD_MATERIAL_IDS.coat, args: [float(gloss), float(0.9), ...tilt()] };
}

/** The layers of `design` over `art`, bottom first. */
export function cardLayers(design: Design, art: CardArt): MaterialInstance[] {
  const whole = [0, 0, ART_WIDTH, CARD_HEIGHT] as const;
  return [
    glassLayer(art.art, design.body),
    inkLayer({ image: art.art, channel: 0, box: whole, anchor: ANCHOR.left, colour: design.ink, amount: 0.92, grain: 0.5, foil: 0 }),
    inkLayer({
      image: art.art,
      channel: 2,
      box: whole,
      anchor: ANCHOR.left,
      colour: design.mark.colour,
      amount: 1,
      grain: design.mark.foil ? 0 : 0.5,
      foil: design.mark.foil ? 1 : 0,
    }),
    inkLayer({
      image: art.qr,
      channel: 0,
      box: [QR_BOX.right, QR_BOX.top, QR_BOX.size, QR_BOX.size],
      anchor: ANCHOR.right,
      colour: design.qr,
      amount: 0.9,
      grain: 0.3,
      foil: 0,
    }),
    ...(art.stripe == null
      ? []
      : [
          inkLayer({
            image: art.stripe,
            channel: 0,
            box: [STRIPE_BOX.left, STRIPE_BOX.top, STRIPE_BOX.right, STRIPE_BOX.height],
            anchor: ANCHOR.stretch,
            colour: design.stripe,
            amount: 0.9,
            grain: 0.3,
            foil: 0,
          }),
        ]),
    coatLayer(design.coat),
  ];
}

/**
 * The face for a host that draws materials: the design's stack over the plain
 * face, which is what any fallback shows. A standing with no design is the
 * plain face alone.
 */
export function materialsFace(face: PocketFace, art: CardArt | null): RendererNode {
  const plain = humanityFace(face);
  const design = cardDesignOf(face.state);
  if (design === null || art === null) return plain;
  return { tag: "Materials", value: { props: { layers: cardLayers(design, art) }, children: [plain] } };
}
