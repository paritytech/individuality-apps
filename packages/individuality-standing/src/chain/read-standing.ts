// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * What the chain holds for one account, at one block: the score row with its
 * tenure, the game seat from `Game.Players` or `Game.ArchivedPlayers` (with
 * `archived_since`), the Membership ring's answer, the block's own time, and
 * the tier in force at it. `playerStanding` of the root entry reads the
 * result.
 *
 * The row and the two seat lists go through the unsafe API
 * (`@individuality/people-chain`'s rows): their shape differs between the
 * live runtimes. The SDK decodes them (`toPersonhoodParticipant`,
 * `toPlayerRegistrationState`), and its own personhood read sees neither the
 * archived seat nor the tenure, which is why this read exists.
 *
 * The row is read under the account alone. A product that also plays under a
 * personal alias reads that row itself.
 */
import { toPersonhoodParticipant, toPlayerRegistrationState } from "@parity/product-sdk-individuality"
import { archivedPlayerRows, participantRows, playerRows, recognizedPersonId, type ArchivedPlayerRow, type ParticipantRow, type PlayerRow } from "@individuality/people-chain"
import type { ChainSeat, ChainStanding } from "../standing"
import { pinnedBlock, type StandingAt, type StandingClient } from "./block"
import { readMembershipRing } from "./ring"
import { readTier, type StandingTier } from "./rules"

export interface ReadChainStandingOptions {
  /** SS58: the game account. */
  account: string
  at: StandingAt
  /**
   * How the ring is asked. `walk` (the default) goes from the personal id on
   * a Recognized row, and asks nothing for any other row; `{ key }` asks
   * about the person's own key, whatever the row; `skip` asks nothing.
   */
  ring?: "walk" | "skip" | { key: string }
}

export interface ChainStandingRead {
  standing: ChainStanding
  /** The tier at the same block. */
  tier: StandingTier
}

interface TimestampApi {
  query: { Timestamp: { Now: { getValue(options: { at: string }): Promise<bigint | number> } } }
}

function seatOf(player: PlayerRow | undefined, archived: ArchivedPlayerRow | undefined): ChainSeat {
  if (player !== undefined) return { list: "players", registration: toPlayerRegistrationState(player) }
  if (archived === undefined) return { list: "none" }
  return { list: "archived", archivedSince: archived.type === "Kickable" ? archived.value.archived_since : null }
}

function tenureOf(row: ParticipantRow): number | null {
  const value: unknown = row.attended_games_while_recognized
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null
}

/** Rejects when a read fails: a standing is whole or not at all. */
export async function readChainStanding(client: StandingClient, options: ReadChainStandingOptions): Promise<ChainStandingRead> {
  const block = await pinnedBlock(client, options.at)
  const at = { at: block.hash }
  const key = { type: "Account" as const, value: options.account }
  const timestamp = (client.getUnsafeApi() as unknown as TimestampApi).query.Timestamp.Now
  const how = options.ring ?? "walk"
  const [row, player, archived, now, tier, ownRing] = await Promise.all([
    participantRows(client).getValue(key, at),
    playerRows(client).getValue(key, at),
    archivedPlayerRows(client).getValue(key, at),
    timestamp.getValue(at),
    readTier(client, block),
    typeof how === "object" ? readMembershipRing(client, how, block) : null,
  ])
  const personId = how === "walk" && row !== undefined ? recognizedPersonId(row.recognition) : null
  const ring = personId === null ? ownRing : await readMembershipRing(client, { personId }, block)
  return {
    standing: {
      at: { hash: block.hash, number: block.number, timestampMs: Number(now) },
      row: row === undefined ? null : { participant: toPersonhoodParticipant(row), tenureGames: tenureOf(row) },
      seat: seatOf(player, archived),
      ring,
    },
    tier,
  }
}
