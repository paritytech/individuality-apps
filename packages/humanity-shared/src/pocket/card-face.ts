// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Which of its three faces the Pocket card is drawn as, and the faces
 * themselves. The one place that decides, so why a card looks the way it does
 * can be read here (and in the table in `apps/humanity-worker/POCKET.md`).
 *
 * - **Blueprint** (`card-blueprint.ts`): the card is not ready to show yet.
 *   Either there is no read of the person's standing to draw (the card was
 *   just added, the first read failed, or they have not shared who they are),
 *   or the materials card is on its way: the blueprint is the materials
 *   node's children, which the host draws while it loads the materials. It
 *   shows nothing about anyone, so it is right before anything is known.
 * - **Materials** (`card-designs.ts`): the card is set up and the host draws
 *   materials (shaders), and has not reported them failing for this card.
 *   The worker draws the art first; until it lands the host keeps showing the
 *   face it has.
 * - **Flat** (`humanity-face.ts`): the card is set up, and the host draws no
 *   materials, or reported them failing (a material expired on Bulletin, say).
 *   The same card in the same layout and colours, without the light. Caution
 *   and Suspended have no design and are always drawn flat.
 *
 * So the blueprint means the materials card is coming, and the flat card that
 * it is not. A host that drops the materials without reporting it draws the
 * blueprint under them for as long as it does: materials are expected to
 * work wherever a host says it draws them.
 */
import type { RendererNode } from "@parity/truapi";

import { blueprintFace } from "@humanity/shared/pocket/card-blueprint.ts";
import { cardDesignOf, cardLayers, hasCardDesign, type CardArt } from "@humanity/shared/pocket/card-designs.ts";
import { humanityFace, type PocketFace } from "@humanity/shared/pocket/humanity-face.ts";

export { blueprintFace, humanityFace as flatFace };

export type CardLook = "blueprint" | "materials" | "flat";

export interface CardLookInput {
  /** The face to draw, or null while the card is not set up (`blueprint`). */
  face: PocketFace | null;
  /** Whether the host draws materials (`system.featureSupported`). */
  hostDrawsMaterials: boolean;
  /** Whether the host has reported this card's materials falling back. */
  materialsFailed: boolean;
}

/** Which face the card is drawn as. */
export function cardLook({ face, hostDrawsMaterials, materialsFailed }: CardLookInput): CardLook {
  if (face === null) return "blueprint";
  if (hostDrawsMaterials && !materialsFailed && hasCardDesign(face.state)) return "materials";
  return "flat";
}

/**
 * The materials stack of `face`'s design over the blueprint, which the host
 * draws while it loads the materials; the flat face alone where the standing
 * has no design.
 */
export function materialsFace(face: PocketFace, art: CardArt): RendererNode {
  const design = cardDesignOf(face.state);
  if (design === null) return humanityFace(face);
  return { tag: "Materials", value: { props: { layers: cardLayers(design, art) }, children: [blueprintFace()] } };
}
