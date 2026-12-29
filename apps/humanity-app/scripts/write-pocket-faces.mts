// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Writes the Pocket card's published preview, `blueprint.json`.
 *
 * The host's approval sheet shows a card before it is added, and the card
 * shows its preview until the worker first draws it, when no worker is
 * running yet, so the face has to exist as a file in the worker archive. The
 * preview is the blueprint, the card while it is being prepared, since
 * nothing is known about whose card it is yet. It is generated from the same
 * module the worker renders live (`@humanity/shared/pocket/card-face.ts`)
 * rather than written by hand, because a sheet that disagrees with the card
 * it is offering is worse than no sheet.
 *
 * Vite copies `public/` into the worker's `dist/` verbatim, so it lands at
 * `pocket/blueprint.json` inside the archive, the path the published
 * `pocket.cards[].preview` resolves.
 *
 * To look at the face of every standing, run the card gallery
 * (`npm run humanity:card:gallery`).
 *
 *   npm run humanity:pocket:faces
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { blueprintFace } from "../../../packages/humanity-shared/src/pocket/card-face.ts";

const outDir = fileURLToPath(new URL("../../humanity-worker/public/pocket/", import.meta.url));
mkdirSync(outDir, { recursive: true });

/** The face as JSON, every character past ASCII escaped, so the file is ASCII like the worker. */
const json = JSON.stringify(blueprintFace(), null, 2).replaceAll(
  /[^\x00-\x7f]/g,
  (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`,
);

writeFileSync(`${outDir}blueprint.json`, `${json}\n`);
console.log("wrote blueprint.json");
