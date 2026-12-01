#!/usr/bin/env node
// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

// BAKE THE LETTERS OF THE PRIZE COIN.   node scripts/bake-coin-letters.mjs
//
// The prize coin of the chat design engraves the amount and CASH in its own
// type, weight 800 of the system font at 66% and 24% of its field, which the
// card host cannot set. The prize-coin material reads the letters out of its
// base instead, so the stage of the coin draws this atlas: the digits and the
// comma in cells of four to a row, CASH under them, and LUCKY and YOU, the
// words of the back of the coin, under CASH. Red is the fill,
// green the halo the design clears round a letter, falling off over its
// width, and blue how far inside a letter a point is, up to 5 pixels, for the
// shoulder of its cap. The background is opaque, so a host that draws the base
// premultiplied reads the same values.
//
// The script prints the advances and the cells, which the constants at the
// top of apps/jollity-worker/materials/prize-coin.material must match.
import { writeFileSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { runInChrome } from "./lib/headless.mjs"

const here = path.dirname(fileURLToPath(import.meta.url))
const out = path.join(here, "..", "public", "chat-card", "coin-letters.png")

// The coin of the design is 70 points across its radius, its field 0.88 of
// that, and its canvas 175 points square, which is the stage of the coin.
const SPEC = { RADIUS: 70, FIELD: 0.88, STAGE: 175, SCALE: 3, GLYPHS: "0123456789,", COLUMNS: 4, REACH: 5 }

const PAGE = `<!doctype html><meta charset="utf-8">
<script>
const spec = ${JSON.stringify(SPEC)}
try {
  const FONT = 'system-ui, -apple-system, "Helvetica Neue", Arial, sans-serif'
  const field = spec.FIELD * spec.RADIUS
  const amount = 0.66 * field
  const label = 0.24 * field
  const halo = 0.035 * field
  const pad = halo + 1
  const canvas = document.createElement("canvas")
  canvas.width = canvas.height = spec.STAGE * spec.SCALE
  const g = canvas.getContext("2d")
  g.font = "800 " + amount + "px " + FONT
  const glyphs = [...spec.GLYPHS]
  const advances = glyphs.map((glyph) => g.measureText(glyph).width)
  const ascent = Math.max(...glyphs.map((glyph) => g.measureText(glyph).actualBoundingBoxAscent))
  const descent = Math.max(...glyphs.map((glyph) => g.measureText(glyph).actualBoundingBoxDescent))
  g.font = "800 " + label + "px " + FONT
  const cash = g.measureText("CASH")
  const cell = { width: Math.ceil(Math.max(...advances) + 2 * pad), height: Math.ceil(ascent + descent + 2 * pad) }
  const cashTop = Math.ceil(glyphs.length / spec.COLUMNS) * cell.height
  const cashHeight = Math.ceil(cash.actualBoundingBoxAscent + cash.actualBoundingBoxDescent + 2 * pad)
  const backField = 0.78 * field
  const back = 0.34 * backField
  g.font = "800 " + back + "px " + FONT
  const lucky = g.measureText("LUCKY")
  const you = g.measureText("YOU")
  const backAscent = Math.max(lucky.actualBoundingBoxAscent, you.actualBoundingBoxAscent)
  const backTop = cashTop + cashHeight
  const youLeft = Math.ceil(lucky.width + 2 * pad)

  g.setTransform(spec.SCALE, 0, 0, spec.SCALE, 0, 0)
  g.fillStyle = "#000"
  g.fillRect(0, 0, spec.STAGE, spec.STAGE)
  const draw = (text, size, x, y) => {
    g.font = "800 " + size + "px " + FONT
    g.textBaseline = "alphabetic"
    g.lineJoin = "round"
    g.globalCompositeOperation = "lighter"
    const steps = 8
    for (let i = steps; i >= 1; i--) {
      g.strokeStyle = "rgb(0," + Math.round(255 / steps) + ",0)"
      g.lineWidth = (2 * halo * i) / steps
      g.strokeText(text, x, y)
    }
    g.globalCompositeOperation = "lighten"
    g.fillStyle = "rgb(0,255,0)"
    g.fillText(text, x, y)
    g.globalCompositeOperation = "lighter"
    g.fillStyle = "rgb(255,0,0)"
    g.fillText(text, x, y)
    g.globalCompositeOperation = "source-over"
  }
  glyphs.forEach((glyph, i) => draw(glyph, amount, (i % spec.COLUMNS) * cell.width + pad, Math.floor(i / spec.COLUMNS) * cell.height + pad + ascent))
  draw("CASH", label, pad, cashTop + pad + cash.actualBoundingBoxAscent)
  draw("LUCKY", back, pad, backTop + pad + backAscent)
  draw("YOU", back, youLeft + pad, backTop + pad + backAscent)

  g.setTransform(1, 0, 0, 1, 0, 0)
  const image = g.getImageData(0, 0, canvas.width, canvas.height)
  const data = image.data
  const side = canvas.width
  const inside = (x, y) => x >= 0 && y >= 0 && x < side && y < side && data[(y * side + x) * 4] > 127
  for (let y = 0; y < side; y++) {
    for (let x = 0; x < side; x++) {
      const at = (y * side + x) * 4
      if (!inside(x, y)) {
        data[at + 2] = 0
        continue
      }
      let nearest = spec.REACH
      for (let dy = -spec.REACH; dy <= spec.REACH; dy++) {
        for (let dx = -spec.REACH; dx <= spec.REACH; dx++) {
          if (!inside(x + dx, y + dy)) nearest = Math.min(nearest, Math.hypot(dx, dy) - 0.5)
        }
      }
      data[at + 2] = Math.round(Math.max(0, Math.min(1, nearest / spec.REACH)) * 255)
    }
  }
  g.putImageData(image, 0, 0)
  window.__bake = {
    png: canvas.toDataURL("image/png"),
    advances,
    ascent,
    pad,
    cell,
    cash: { top: cashTop, height: cashHeight, width: cash.width, ascent: cash.actualBoundingBoxAscent },
    back: { top: backTop, youLeft, lucky: lucky.width, you: you.width, ascent: backAscent, height: Math.ceil(backAscent + 2 * pad), gap: 0.1 * backField, fit: 2 * 0.74 * backField },
    gap: 0.1 * field,
    fit: 2 * 0.74 * field,
  }
} catch (e) {
  window.__bake = { error: String((e && e.stack) || e) }
}
</script>`

const { png, ...metrics } = await runInChrome({ html: PAGE, result: "__bake" })
writeFileSync(out, Buffer.from(png.split(",")[1], "base64"))
console.log(`wrote ${path.relative(process.cwd(), out)} (${SPEC.STAGE}x${SPEC.STAGE} at ${SPEC.SCALE}x)`)
console.log(JSON.stringify(metrics, null, 1))
