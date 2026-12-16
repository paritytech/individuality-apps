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
 * PAPI's typed API rejects either entry against the other runtime
 * (`Incompatible runtime entry`), whichever descriptors it was built from.
 * The product SDK reads both the same way, with entry accessors it does not
 * export, and its types for both shapes (`RawParticipant`, and
 * `toPlayerRegistrationState` for `Game.Players`).
 */
import type { PlayerKey, RawParticipant, UnsafeApiClient } from "@parity/product-sdk-individuality"

/** One keyed storage entry of the unsafe API, as far as the products use it. */
interface PeopleEntry<Value> {
  getValue(key: PlayerKey, options: { at: string }): Promise<Value | undefined>
  watchValue(
    key: PlayerKey,
    options: { at: "best" | "finalized" },
  ): {
    subscribe(observer: {
      next: (change: { value: Value | undefined }) => void
      error: (error: unknown) => void
    }): { unsubscribe(): void }
  }
}

/** `Game.Players` in either shape: `registered` on Paseo Next V2, `registration` on previewnet. */
export type RawPlayerRow = ({ registered: boolean } | { registration: { type: string } }) & {
  first_game: number
  sent_report: boolean
  vote_weight: number
  yes_person: number
  no_not_person: number
  expected_max_vote_weight: number
  early_attendance_enactment?: { attendance: boolean; disposition: { type: "Keep" | "ArchiveKickable" | "ArchiveUnkickable" } }
}

interface UnsafePeople {
  query: {
    Game: { Players: PeopleEntry<RawPlayerRow> }
    Score: { Participants: PeopleEntry<RawParticipant> }
  }
}

/** `Game.Players`, readable on either runtime. */
export function gamePlayers(client: UnsafeApiClient): PeopleEntry<RawPlayerRow> {
  return (client.getUnsafeApi() as UnsafePeople).query.Game.Players
}

/** `Score.Participants`, readable on either runtime. */
export function scoreParticipants(client: UnsafeApiClient): PeopleEntry<RawParticipant> {
  return (client.getUnsafeApi() as UnsafePeople).query.Score.Participants
}
