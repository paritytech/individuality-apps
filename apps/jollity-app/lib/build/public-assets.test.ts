// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it } from "vitest"

const APP = resolve(__dirname, "../..")
const PUBLIC = resolve(APP, "public")
const HOW_TO_PLAY = resolve(PUBLIC, "how-to-play")
const MAX_HOW_TO_PLAY_BYTES = 200_000
const SCREENS_WITH_HOW_TO_PLAY = ["app/nux/page.tsx", "components/waiting-room/how-to-play-slides.tsx"]

describe("the how-to-play picture folder works", () => {
  it("keeps every how-to-play picture under 200 KB", () => {
    // Given
    const files = readdirSync(HOW_TO_PLAY, { recursive: true, encoding: "utf8" })
      .map((path) => ({ path, stat: statSync(resolve(HOW_TO_PLAY, path)) }))
      .filter(({ stat }) => stat.isFile())

    // When
    const oversized = files
      .map(({ path, stat }) => ({ path, bytes: stat.size }))
      .filter(({ bytes }) => bytes > MAX_HOW_TO_PLAY_BYTES)

    // Then
    expect(files.length).toBeGreaterThan(0)
    expect(oversized).toEqual([])
  })

  it("holds every how-to-play picture the screens name", () => {
    // Given
    const paths = SCREENS_WITH_HOW_TO_PLAY.flatMap((screen) =>
      [...readFileSync(resolve(APP, screen), "utf8").matchAll(/["'`](\/how-to-play\/[^"'`]+)["'`]/g)].map(([, path]) => path),
    )

    // When
    const missing = paths.filter((path) => !existsSync(resolve(PUBLIC, `.${path}`)))

    // Then
    expect(paths.length).toBeGreaterThan(0)
    expect(missing).toEqual([])
  })
})
