// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Publishes the Pocket card's materials to a network's Bulletin, or renews
 * them: Bulletin keeps a file about 14 days, and a submit of the same bytes
 * stores it again under the same ID. A `truapi-host` script, run from the
 * repository root with a throwaway CLI account (see POCKET.md, Materials):
 *
 *   truapi-host signing-host --network previewnet --session cardmaterials \
 *     --base-path ~/.cache/humanity-materials-host --auto-accept --product-id localhost:5179 \
 *     --script apps/humanity-worker/scripts/publish-materials.mjs
 *
 * Each line it prints names a file and the ID Bulletin stored it under, which
 * must match `CARD_MATERIALS` in `@humanity/shared/card-looks/materials.ts`.
 */
import { readFileSync } from "node:fs";

const DIR = "packages/humanity-shared/src/card-looks/materials";
const FILES = ["card-body.glsl", "card-ink.glsl", "card-text.glsl", "card-coat.glsl", "card-sticker.glsl", "card-progress.glsl"];

const login = await truapi.account.requestLogin({ reason: undefined });
if (login.isErr() && login.error?.tag !== "AlreadyConnected") {
  console.error("login failed", JSON.stringify(login.error));
  process.exit(1);
}

let failed = false;
for (const file of FILES) {
  const hex = `0x${readFileSync(`${DIR}/${file}`).toString("hex")}`;
  const stored = await truapi.preimage.submit(hex, { timeoutMs: 300_000 });
  if (stored.isOk()) {
    console.log("MATERIAL", file, stored.value);
  } else {
    failed = true;
    console.error("MATERIAL", file, "failed", JSON.stringify(stored.error));
  }
}
process.exit(failed ? 1 : 0);
