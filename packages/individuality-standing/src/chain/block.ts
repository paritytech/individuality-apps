// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * The one block a standing is read at. Every read of ./read-standing.ts,
 * ./ring.ts and ./rules.ts takes the hash this names, so the row, the seat,
 * the ring and the tier never come from two blocks: a settle moves them
 * together, and a standing mixed from both sides of one would be wrong.
 */
import type { PolkadotClient } from "polkadot-api"

/** What the reads need of a papi client. */
export type StandingClient = Pick<PolkadotClient, "getUnsafeApi" | "getBestBlocks" | "getFinalizedBlock">

/** A block another read already holds, the best block, or the finalized one. */
export type StandingAt = "best" | "finalized" | { hash: string; number: number }

export async function pinnedBlock(client: StandingClient, at: StandingAt): Promise<{ hash: string; number: number }> {
  if (typeof at === "object") return { hash: at.hash, number: at.number }
  if (at === "finalized") {
    const block = await client.getFinalizedBlock()
    return { hash: block.hash, number: block.number }
  }
  // the best block comes first, and papi never lists fewer than one
  const [block] = await client.getBestBlocks()
  if (block === undefined) throw new Error("the chain named no best block")
  return { hash: block.hash, number: block.number }
}
