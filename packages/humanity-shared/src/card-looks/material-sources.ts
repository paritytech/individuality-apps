// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * The materials' text, by ID, for a renderer of our own (`webgl.ts`): the
 * app's card and the gallery. Kept apart from `materials.ts` so the worker,
 * which only names materials, does not carry their text.
 */
import body from "./materials/card-body.glsl?raw";
import coat from "./materials/card-coat.glsl?raw";
import ink from "./materials/card-ink.glsl?raw";
import progress from "./materials/card-progress.glsl?raw";
import sticker from "./materials/card-sticker.glsl?raw";
import text from "./materials/card-text.glsl?raw";

import { CARD_MATERIALS } from "@humanity/shared/card-looks/materials.ts";

/** Each material's text, keyed by its ID. */
export const CARD_MATERIAL_SOURCES: Readonly<Record<string, string>> = {
  [CARD_MATERIALS.body.id]: body,
  [CARD_MATERIALS.ink.id]: ink,
  [CARD_MATERIALS.text.id]: text,
  [CARD_MATERIALS.coat.id]: coat,
  [CARD_MATERIALS.sticker.id]: sticker,
  [CARD_MATERIALS.progress.id]: progress,
};
