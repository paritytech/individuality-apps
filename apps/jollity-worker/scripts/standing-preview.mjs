// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Prints every word the chat says about where a player stands: for each
 * situation the cards and the line the room gets, with no chain and no host.
 *
 *     npm run standing:preview -w @jollity/worker
 *
 * The situations and the text are src/testing/standing-preview.ts, which the
 * worker's tests also run. The sources are bundled first, as the worker
 * itself is (./build.mjs): node cannot load them as they are.
 */
import { build } from "esbuild"
import { dirname, resolve } from "node:path"
import { fileURLToPath } from "node:url"

const here = dirname(fileURLToPath(import.meta.url))
const bundle = await build({
  entryPoints: [resolve(here, "../src/testing/standing-preview.ts")],
  bundle: true,
  format: "esm",
  platform: "node",
  write: false,
  logLevel: "error",
})
const { standingPreview } = await import(`data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].text).toString("base64")}`)
console.log(standingPreview())
