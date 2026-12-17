// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * `Game.Players` and `Score.Participants`, whose shape differs between the
 * People runtimes the networks run.
 *
 * Runtime 3007000 stores `registration` where an older one stores
 * `registered`, and `Recognized { id, newly_recognized }` where an older one
 * stores `Recognized(id)`. PAPI's typed API refuses a descriptor of one
 * against the other, so these reads go through the unsafe API. The SDK reads
 * both entries the same way but hands back a narrower row: its
 * `toPlayerRegistrationState` decodes the registration of either shape.
 */
import type { Enum, PolkadotClient } from "polkadot-api"

type PlayerKey = Enum<{ Account: string; Person: string }>
type At = { at: "best" | "finalized" | (string & {}) }

interface StorageRow<Row> {
  getValue(key: PlayerKey, options?: At): Promise<Row | undefined>
  watchValue(
    key: PlayerKey,
    options?: At,
  ): {
    subscribe(observer: { next: (update: { value: Row | undefined }) => void; error: (error: unknown) => void }): { unsubscribe(): void }
  }
}

/** A `Game.Players` row, with the registration as either runtime stores it. */
export type PlayerRow = ({ registered: boolean } | { registration: { type: string } }) & {
  first_game: number
  sent_report: boolean
  vote_weight: number
  yes_person: number
  no_not_person: number
  expected_max_vote_weight: number
  early_attendance_enactment?: {
    attendance: boolean
    disposition: { type: "Keep" | "ArchiveKickable" | "ArchiveUnkickable" }
  }
}

/** A `Score.Participants` row, with the recognition as either runtime stores it. */
export interface ParticipantRow {
  score: number
  streak: { type: "Attended" | "Absent"; value: number }
  attendance_history: number
  last_attended_game?: number
  recognition: {
    type: "Recognized" | "NotRecognized" | "ExternallyRecognized" | "Suspended"
    value?: bigint | { id: bigint; newly_recognized: boolean }
  }
  reached_personhood: boolean
  has_ever_reached_personhood: boolean
}

export function playerRows(client: Pick<PolkadotClient, "getUnsafeApi">): StorageRow<PlayerRow> {
  const api = client.getUnsafeApi() as unknown as { query: { Game: { Players: StorageRow<PlayerRow> } } }
  return api.query.Game.Players
}

export function participantRows(client: Pick<PolkadotClient, "getUnsafeApi">): StorageRow<ParticipantRow> {
  const api = client.getUnsafeApi() as unknown as { query: { Score: { Participants: StorageRow<ParticipantRow> } } }
  return api.query.Score.Participants
}

/** The People id of a participant the game recognized, null for anyone else. */
export function recognizedPersonId(recognition: ParticipantRow["recognition"]): bigint | null {
  if (recognition.type !== "Recognized" || recognition.value === undefined) return null
  return typeof recognition.value === "bigint" ? recognition.value : recognition.value.id
}
