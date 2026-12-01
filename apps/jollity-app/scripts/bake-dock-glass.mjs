#!/usr/bin/env node
// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

// BAKE THE GLASS OF THE DOCKED COUNTDOWN.   node scripts/bake-dock-glass.mjs
//
// The countdown to the join docks a glass slab in the chat design
// (`.fx-slab` of fx-cards.css): a light line inside its top edge, a dark one
// inside its bottom edge, and a sheen where the thumb would rest. The room
// footer of the iOS host draws Materials nodes plain, so the card lays these
// pictures over its slab instead: the left end with the sheen and the
// corners, the right end with its corners, and a strip of the lines alone
// that the host stretches between them.
import { writeFileSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { runInChrome } from "./lib/headless.mjs"

const here = path.dirname(fileURLToPath(import.meta.url))
const outDir = path.join(here, "..", "public", "chat-card")

// The slab of the design on a 402 point phone, and where the pictures cut it,
// which DOCK_GLASS of apps/jollity-worker/src/card/game-card.ts must match.
// The sheen is gone 84 points right of its middle, so the left end holds it.
const SPEC = { WIDTH: 362, HEIGHT: 82, RADIUS: 20, LEFT: 130, RIGHT: 24, MIDDLE: 1, SCALE: 3 }
// --fg-primary and --bg-surface-main of the dark theme of the chat design.
const LIGHT = "244,244,245"
const SHADE = "11,12,15"

const PAGE = `<!doctype html><meta charset="utf-8">
<script>
const spec = ${JSON.stringify(SPEC)}
const light = ${JSON.stringify(LIGHT)}
const shade = ${JSON.stringify(SHADE)}
try {
  const s = spec.SCALE
  const canvas = document.createElement("canvas")
  canvas.width = spec.WIDTH * s
  canvas.height = spec.HEIGHT * s
  const g = canvas.getContext("2d")
  g.scale(s, s)
  const slab = (dy) => {
    const path = new Path2D()
    path.roundRect(0, dy, spec.WIDTH, spec.HEIGHT, spec.RADIUS)
    return path
  }
  const edge = (dy, colour) => {
    g.save()
    g.clip(slab(0))
    const band = new Path2D()
    band.addPath(slab(0))
    band.addPath(slab(dy))
    g.fillStyle = colour
    g.fill(band, "evenodd")
    g.restore()
  }
  edge(1, "rgba(" + light + ",0.14)")
  edge(-1, "rgba(" + shade + ",0.4)")
  g.save()
  g.clip(slab(0))
  g.translate(41, spec.HEIGHT / 2)
  g.scale(1, 0.5)
  const sheen = g.createRadialGradient(0, 0, 0, 0, 0, 120)
  sheen.addColorStop(0, "rgba(" + light + ",0.1)")
  sheen.addColorStop(0.7, "rgba(" + light + ",0)")
  sheen.addColorStop(1, "rgba(" + light + ",0)")
  g.fillStyle = sheen
  g.fillRect(-41, -spec.HEIGHT, spec.WIDTH, spec.HEIGHT * 2)
  g.restore()
  const cut = (from, width) => {
    const piece = document.createElement("canvas")
    piece.width = width * s
    piece.height = spec.HEIGHT * s
    piece.getContext("2d").drawImage(canvas, from * s, 0, width * s, spec.HEIGHT * s, 0, 0, width * s, spec.HEIGHT * s)
    return piece.toDataURL("image/png")
  }
  window.__bake = {
    left: cut(0, spec.LEFT),
    middle: cut(spec.LEFT, spec.MIDDLE),
    right: cut(spec.WIDTH - spec.RIGHT, spec.RIGHT),
  }
} catch (error) {
  window.__bake = { error: String(error) }
}
</script>`

const pieces = await runInChrome({ html: PAGE, result: "__bake" })
for (const [name, png] of Object.entries(pieces)) {
  const out = path.join(outDir, `dock-glass-${name}.png`)
  writeFileSync(out, Buffer.from(png.split(",")[1], "base64"))
  console.log(out)
}
