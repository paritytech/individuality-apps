// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import { readdirSync, statSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it } from "vitest"

const HOW_TO_PLAY = resolve(__dirname, "../../public/how-to-play")
const MAX_HOW_TO_PLAY_BYTES = 200_000

describe("the how-to-play picture budget works", () => {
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
})
