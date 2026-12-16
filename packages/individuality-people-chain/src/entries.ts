// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * The two storage entries the products read directly whose shape differs
 * between the People runtimes they run on, read through the client's unsafe
 * API in both shapes.
 *
 * - `Game.Players`: `registered: bool` on Paseo Next V2 (spec 3006000), the
 *   `registration` enum (`NotRegistered | Registered | Unregistered`) on
 *   previewnet (3007000, individuality-community#254).
 * - `Score.Participants`: `recognition` is `Recognized(id)` on Paseo Next V2
 *   and `Recognized { id, newly_recognized }` on previewnet
 *   (individuality-community#270).
 *
 * PAPI's typed API refuses either entry against the other runtime
 * (`Incompatible runtime entry`), whichever descriptors it was built from.
 * The product SDK reads both the same way since
 * `@parity/product-sdk-individuality` 0.12 and 0.13 (`playersEntry`,
 * `participantsEntry`, internal to it), and decodes `Game.Players` with its
 * `toPlayerRegistrationState`. The types below carry the fields the products
 * read, as both runtimes decode them.
 */
import type { Enum, PolkadotClient, SizedHex, SS58String } from "polkadot-api"

/** A player as `Game.Players` and `Score.Participants` key it. */
export type PeopleKey = Enum<{ Account: SS58String; Person: SizedHex<32> }>

/** What a read of one block is pinned to: a block hash, or the best or finalized block. */
export interface EntryAt {
  at: string
}

/** One keyed storage entry of the unsafe API, as far as the products use it. */
export interface PeopleEntry<Value> {
  getValue(key: PeopleKey, options: EntryAt): Promise<Value | undefined>
  watchValue(
    key: PeopleKey,
    options: { at: "best" | "finalized" },
  ): {
    subscribe(observer: {
      next: (change: { value: Value | undefined }) => void
      error: (error: unknown) => void
    }): { unsubscribe(): void }
  }
}

/** `Game.Players` in either shape; `registered` or `registration` says which runtime wrote it. */
export type RawPlayerRow = ({ registered: boolean } | { registration: { type: string } }) & {
  first_game: number
  sent_report: boolean
  vote_weight: number
  yes_person: number
  no_not_person: number
  expected_max_vote_weight: number
  early_attendance_enactment?: { attendance: boolean; disposition: { type: "Keep" | "ArchiveKickable" | "ArchiveUnkickable" } }
}

/** `Score.Participants.recognition` in either shape. */
export interface RawRecognition {
  type: "ExternallyRecognized" | "NotRecognized" | "Suspended" | "Recognized"
  value?: bigint | { id: bigint; newly_recognized: boolean }
}

/** `Score.Participants` in either shape. */
export interface RawParticipantRow {
  score: number
  streak: { type: "Attended" | "Absent"; value: number }
  attendance_history: number
  reached_personhood: boolean
  has_ever_reached_personhood: boolean
  recognition: RawRecognition
  last_attended_game?: number
}

interface UnsafePeople {
  query: {
    Game: { Players: PeopleEntry<RawPlayerRow> }
    Score: { Participants: PeopleEntry<RawParticipantRow> }
  }
}

type UnsafeClient = Pick<PolkadotClient, "getUnsafeApi">

/** `Game.Players`, readable on either runtime. */
export function gamePlayers(client: UnsafeClient): PeopleEntry<RawPlayerRow> {
  return (client.getUnsafeApi() as unknown as UnsafePeople).query.Game.Players
}

/** `Score.Participants`, readable on either runtime. */
export function scoreParticipants(client: UnsafeClient): PeopleEntry<RawParticipantRow> {
  return (client.getUnsafeApi() as unknown as UnsafePeople).query.Score.Participants
}
