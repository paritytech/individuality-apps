// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * The card's materials: the shaders in `materials/`, in the Shaderlab format
 * (`// @material 1`, one `// @control` line per parameter, a
 * `vec4 material(vec2 uv)` body). A layer's arguments are positional, one per
 * `// @control` line in that order, typed as the line declares.
 *
 * A host fetches a material from Bulletin by its ID, the BLAKE2b-256 of the
 * file's exact bytes, so an edited file is a new material: update its ID here
 * (`tests/card-looks/materials.test.ts` names the new hash) and publish it to
 * every network (`apps/humanity-worker/POCKET.md`). Keep the set small: every
 * file is a publish, and a renewal, per network.
 */

export const CARD_MATERIALS = {
  /** The card itself: brushed metal or matte plastic, the wordmark's relief, grit, a lit edge. */
  body: { file: "card-body.glsl", id: "0x70ecb303250c1375e2aa91a64e5359b9cc12d4dbebe3ce3dab3a8dc6dc8fceff" },
  /** Ink through one channel of a mask: satin print, foil with the rank's catch, or a cut through the card. */
  ink: { file: "card-ink.glsl", id: "0xa48d3011fabc8efe1d9fd174b6ca56165767406cb8e421fb63a2656074bf8374" },
  /** A clear coat over everything under it. */
  coat: { file: "card-coat.glsl", id: "0x3b440726ddcfb3d1e933b97a998eded76d27e2096ff05065aa39dc5536062977" },
  /** A vinyl sticker standing off the card: Caution's tab. */
  sticker: { file: "card-sticker.glsl", id: "0x2ba8be4430bf0ec0715b53999b2b608639bd12b7f58b635b9cfcb050a299f42c" },
  /** A candidate's progress line, inlaid in the card. */
  progress: { file: "card-progress.glsl", id: "0xbf7a0232e2abfd028345186667ee3e1bba2c4770c438716bff910210282ca316" },
} as const;

export type CardMaterialName = keyof typeof CARD_MATERIALS;
