// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * The card's materials: the shaders in `materials/`, in the Shaderlab format
 * (`// @material 1`, one `// @control` line per parameter, a
 * `vec4 material(vec2 uv)` body). A layer's arguments are positional, one per
 * `// @control` line in that order, typed as the line declares: `controls`
 * below is that list, which `layers.ts` lays its named arguments out by.
 *
 * A host fetches a material from Bulletin by its ID, the BLAKE2b-256 of the
 * file's exact bytes, so an edited file is a new material: update its ID here
 * (`tests/card-looks/materials.test.ts` names the new hash), and its
 * `controls` if its `// @control` lines changed, and publish it to every
 * network (`README.md`, "After editing a .glsl"). Keep the set small: every
 * file is a publish, and a renewal, per network.
 */

/** A control's type, as its `// @control` line declares it. */
export type ControlType =
  | "float"
  | "vec2"
  | "vec3"
  | "vec4"
  | "samplerFloat"
  | "samplerVec2"
  | "samplerVec3"
  | "samplerVec4";

/** The light's controls, which every material ends with (`TILT` in `designs.ts`). */
const TILT_CONTROLS = [
  ["tiltAmount", "float"],
  ["tiltRange", "float"],
  ["restPitch", "float"],
  ["tiltTail", "float"],
  ["drift", "float"],
] as const;

/**
 * Each material: its file, its ID, and its controls, by name and type in the
 * file's `// @control` order. `layers.ts` gives each layer its arguments by
 * name, and they are laid out in this order, so two arguments of one type
 * cannot trade places unseen; `tests/card-looks/layers.test.ts` checks the
 * names and types against the file.
 */
export const CARD_MATERIALS = {
  /** The card itself: brushed metal or matte plastic, the wordmark's relief, grit, a lit edge. */
  body: {
    file: "card-body.glsl",
    id: "0x70ecb303250c1375e2aa91a64e5359b9cc12d4dbebe3ce3dab3a8dc6dc8fceff",
    controls: [
      ["art", "samplerVec4"],
      ["tint", "vec3"],
      ["tint2", "vec3"],
      ["sheen", "vec4"],
      ["arc", "float"],
      ["glow", "vec4"],
      ["film", "float"],
      ["frost", "float"],
      ["relief", "float"],
      ["stipple", "float"],
      ["artWidth", "float"],
      ["cardHeight", "float"],
      ...TILT_CONTROLS,
    ],
  },
  /** Ink through one channel of a mask: satin print, foil with the rank's catch, or a cut through the card. */
  ink: {
    file: "card-ink.glsl",
    id: "0xa48d3011fabc8efe1d9fd174b6ca56165767406cb8e421fb63a2656074bf8374",
    controls: [
      ["art", "samplerVec4"],
      ["channel", "float"],
      ["box", "vec4"],
      ["anchor", "float"],
      ["colour", "vec3"],
      ["amount", "float"],
      ["grain", "float"],
      ["foil", "float"],
      ["catch", "vec4"],
      ["satin", "float"],
      ["cut", "float"],
      ["cardHeight", "float"],
      ...TILT_CONTROLS,
    ],
  },
  /** The host's own text, read from the node's children and printed in satin ink: the name and status. */
  text: {
    file: "card-text.glsl",
    id: "0x51b72a5fa09ff471929f420280cb5ae22abb7e7d07ac58a095549aa71823729d",
    controls: [
      ["box", "vec4"],
      ["contrast", "float"],
      ["colour", "vec3"],
      ["amount", "float"],
      ["grain", "float"],
      ["satin", "float"],
      ["cardHeight", "float"],
      ...TILT_CONTROLS,
    ],
  },
  /** A clear coat over everything under it. */
  coat: {
    file: "card-coat.glsl",
    id: "0x3b440726ddcfb3d1e933b97a998eded76d27e2096ff05065aa39dc5536062977",
    controls: [["gloss", "float"], ["sharpness", "float"], ...TILT_CONTROLS],
  },
  /** A vinyl sticker standing off the card: Caution's tab. */
  sticker: {
    file: "card-sticker.glsl",
    id: "0x2ba8be4430bf0ec0715b53999b2b608639bd12b7f58b635b9cfcb050a299f42c",
    controls: [
      ["art", "samplerVec4"],
      ["box", "vec4"],
      ["anchor", "float"],
      ["colour", "vec3"],
      ["symbol", "vec3"],
      ["lift", "float"],
      ["gloss", "float"],
      ["cardHeight", "float"],
      ...TILT_CONTROLS,
    ],
  },
  /** A candidate's progress line, inlaid in the card. */
  progress: {
    file: "card-progress.glsl",
    id: "0xbf7a0232e2abfd028345186667ee3e1bba2c4770c438716bff910210282ca316",
    controls: [
      ["box", "vec4"],
      ["fill", "float"],
      ["colour", "vec3"],
      ["depth", "float"],
      ["sheen", "float"],
      ["cardHeight", "float"],
      ...TILT_CONTROLS,
    ],
  },
} as const satisfies Record<string, { file: string; id: string; controls: readonly (readonly [string, ControlType])[] }>;

export type CardMaterialName = keyof typeof CARD_MATERIALS;
