// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * The count of players rides the SDK's own read of `Game.Game`
 * (`tapGameRecord` in src/chain.ts). This runs the SDK's real
 * `readCurrentGame` over a stub chain, so a release that stops reading the
 * record through `individuality.query.Game.Game.getValue` fails here rather
 * than leaving the card without a count.
 */
import { fromPapi, readCurrentGame } from "@parity/product-sdk-individuality"
import { describe, expect, it, vi } from "vitest"
import { playerCountOf, tapGameRecord } from "./game-record"

const record = {
  index: 490,
  registration_ends: 1_800_000_000 - 90,
  shuffle_deadline: 1_800_000_000 - 30,
  game_date: 1_800_000_000,
  report_ends: 1_800_000_600,
  state: { type: "Registration", value: { next_player_index: 4 } },
  max_group_size: 6,
  rounds: 2,
  pending_attendance: 0,
  airdrops_scheduled: 0,
}

function stubChain(game: unknown) {
  const getValue = vi.fn().mockResolvedValue(game)
  const api = {
    query: {
      Game: {
        GameIndex: { getValue: vi.fn().mockResolvedValue(490) },
        Game: { getValue },
        GameSchedules: { getValue: vi.fn().mockResolvedValue([]) },
        StoredPhaseDurations: {
          getValue: vi.fn().mockResolvedValue({ registration: 3600, shuffle: 60, post_shuffle_margin: 30, reporting: 600, player_process: 600 }),
        },
      },
    },
  }
  const block = { hash: "0x01", number: 1 }
  const client = { getFinalizedBlock: async () => block, getBestBlocks: async () => [block] }
  return { chain: fromPapi(client as never, api as never), getValue }
}

describe("the SDK's game read through the tap works", () => {
  it("hands the tap the record it reads, once, and the count is the sign-ups so far", async () => {
    // Given
    const { chain, getValue } = stubChain(record)
    const tapped = tapGameRecord(chain)

    // When
    const read = await readCurrentGame(tapped.chain as never)

    // Then
    expect(read.ok && read.value.tag).toBe("Running")
    expect(getValue).toHaveBeenCalledTimes(1)
    expect(playerCountOf(tapped.record())).toBe(4)
  })

  it("leaves the record undefined between games", async () => {
    // Given
    const { chain } = stubChain(undefined)
    const tapped = tapGameRecord(chain)

    // When
    const read = await readCurrentGame(tapped.chain as never)

    // Then
    expect(read.ok && read.value.tag).toBe("BetweenGames")
    expect(tapped.record()).toBeUndefined()
  })
})
