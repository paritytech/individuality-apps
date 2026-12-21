// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import { describe, expect, it, vi } from "vitest"
import { archivedPlayerRows, participantRows, playerRows, recognizedPersonId } from "./rows"

describe("the rows that differ between runtimes work", () => {
  it("reads both entries through the unsafe API, never the typed one", async () => {
    // Given
    const player = { registration: { type: "Registered" } }
    const participant = { recognition: { type: "NotRecognized" } }
    const archived = { type: "Kickable", value: { first_game: 3, archived_since: 40 } }
    const getUnsafeApi = vi.fn(() => ({
      query: {
        Game: { Players: { getValue: async () => player }, ArchivedPlayers: { getValue: async () => archived } },
        Score: { Participants: { getValue: async () => participant } },
      },
    }))
    const getTypedApi = vi.fn()
    const client = { getUnsafeApi, getTypedApi } as unknown as Parameters<typeof playerRows>[0]
    const key = { type: "Account", value: "5F" } as Parameters<ReturnType<typeof playerRows>["getValue"]>[0]

    // When
    const readPlayer = await playerRows(client).getValue(key)
    const readParticipant = await participantRows(client).getValue(key)

    // Then
    expect(readPlayer).toBe(player)
    expect(readParticipant).toBe(participant)
    expect(await archivedPlayerRows(client).getValue(key)).toBe(archived)
    expect(getTypedApi).not.toHaveBeenCalled()
  })

  it("names the person of a recognition in either shape", () => {
    expect(recognizedPersonId({ type: "Recognized", value: 7n })).toBe(7n)
    expect(recognizedPersonId({ type: "Recognized", value: { id: 7n, newly_recognized: true } })).toBe(7n)
    expect(recognizedPersonId({ type: "Recognized", value: 0n })).toBe(0n)
  })

  it("names nobody for a participant the game did not recognize", () => {
    expect(recognizedPersonId({ type: "NotRecognized" })).toBeNull()
    expect(recognizedPersonId({ type: "Suspended" })).toBeNull()
    expect(recognizedPersonId({ type: "ExternallyRecognized" })).toBeNull()
  })
})
