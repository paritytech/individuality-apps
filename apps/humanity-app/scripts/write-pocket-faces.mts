// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Writes the static Pocket card faces: the card's published preview, and one
 * flat face per standing to look at.
 *
 * The host's approval sheet shows a card before it is added, and the card
 * shows its preview until the worker first draws it, when no worker is
 * running yet, so the face has to exist as a file in the worker archive. The
 * preview is the blueprint (`blueprint.json`), the card while it is being
 * prepared, since nothing is known about whose card it is yet. These are
 * generated from the same modules the worker renders live
 * (`@humanity/shared/pocket/card-face.ts`) rather than written by hand,
 * because a sheet that disagrees with the card it is offering is worse than
 * no sheet.
 *
 * Vite copies `public/` into the worker's `dist/` verbatim, so these land at
 * `pocket/*.json` inside the archive — the path a published
 * `pocket.cards[].preview` resolves.
 *
 *   npm run humanity:pocket:faces
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { blueprintFace, flatFace } from "../../../packages/humanity-shared/src/pocket/card-face.ts";
import type { PocketFaceState } from "../../../packages/humanity-shared/src/pocket/humanity-face.ts";

/** A stand-in name for the flat faces. */
const SAMPLE_NAME = "alice.01";

/** One face per look a standing has (`card-looks/look.ts`), by the file it is written to. */
const FACES: Record<string, PocketFaceState> = {
  device: { stage: "new" },
  candidate: { stage: "candidate", score: 4, threshold: 10 },
  member: { stage: "member", tenureGames: 1, mark: null },
  "at-risk": { stage: "member", tenureGames: 1, mark: "at-risk" },
  "not-playing": { stage: "member", tenureGames: 1, mark: "out" },
  removable: { stage: "member", tenureGames: 1, mark: "removable" },
  restoring: { stage: "suspended", tenureGames: 1, restoring: true },
  suspended: { stage: "suspended", tenureGames: 1, restoring: false },
  removed: { stage: "removed", tenureGames: null },
};

const outDir = fileURLToPath(new URL("../../humanity-worker/public/pocket/", import.meta.url));
mkdirSync(outDir, { recursive: true });

/** The face as JSON, every character past ASCII escaped (a status line's middle dot), so the file is ASCII like the worker. */
const jsonOf = (face: unknown) =>
  JSON.stringify(face, null, 2).replaceAll(/[^\x00-\x7f]/g, (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`);

const write = (name: string, face: unknown) => {
  writeFileSync(`${outDir}${name}.json`, `${jsonOf(face)}\n`);
  console.log(`wrote ${name}.json`);
};

write("blueprint", blueprintFace());
for (const [name, state] of Object.entries(FACES)) write(name, flatFace({ name: SAMPLE_NAME, state }));
