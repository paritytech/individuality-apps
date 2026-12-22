// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * The images the card's materials read (`MASKS` in `card-looks/layers.ts`), for
 * the app's own renderer: the very files the Pocket card's host reads from the
 * worker's archive, inlined here so the app fetches nothing. Only the lazily
 * loaded canvas and the gallery import this.
 */
import mark from "../../../../../humanity-worker/public/pocket/masks/mark.png?inline";
import none from "../../../../../humanity-worker/public/pocket/masks/none.png?inline";
import print from "../../../../../humanity-worker/public/pocket/masks/print.png?inline";
import punch from "../../../../../humanity-worker/public/pocket/masks/punch.png?inline";
import qr from "../../../../../humanity-worker/public/pocket/masks/qr.png?inline";
import relief from "../../../../../humanity-worker/public/pocket/masks/relief.png?inline";
import tab from "../../../../../humanity-worker/public/pocket/masks/tab.png?inline";

import { MASKS, type MaskName } from "@humanity/shared/card-looks/layers.ts";

const IMAGES: Record<MaskName, string> = { relief, print, none, mark, qr, tab, punch };

/** Each image as a data URL, by its file in the archive. */
export const CARD_MASK_IMAGES: Readonly<Record<string, string>> = Object.fromEntries(
  (Object.keys(MASKS) as MaskName[]).map((name) => [MASKS[name].file, IMAGES[name]]),
);
