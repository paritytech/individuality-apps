// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Where a person's key stands with the Membership ring, by the key itself or
 * walked from the personal id `Score.register` leaves on the participant:
 *
 *   People.People[id].key  →  Members.Members(<people ring>, key)
 *     →  Members.RingKeysStatus(<people ring>, ring_index).included
 *
 * `Included` is a slot, not a proof: a key reads as included only once the
 * ring's root covers its position (`included > ring_position`). Until then a
 * username claim or a draw entry proven against that root fails, so it reads
 * as onboarding, as a key still in the queue does. A key restored by
 * `Score.register(None)` is queued again and waits like a new one.
 *
 * A surface that holds the person's own key (Humanity, from the host) asks by
 * key; one that does not (the chat worker) walks from the id.
 */
import { ringCollectionId } from "@parity/product-sdk-individuality"
import type { RingStanding } from "../standing"
import type { StandingClient } from "./block"

interface At {
  at: string
}

type RawMember =
  | { type: "Onboarding"; value?: unknown }
  | { type: "Included"; value: { ring_index: number; ring_position: number } }
  | { type: "Suspended"; value?: unknown }

interface RingApi {
  query: {
    People: { People: { getValue(id: bigint, options: At): Promise<{ key?: string } | undefined> } }
    Members: {
      Members: { getValue(ring: string, key: string, options: At): Promise<RawMember | undefined> }
      RingKeysStatus: { getValue(ring: string, index: number, options: At): Promise<{ included?: number } | undefined> }
    }
  }
}

const hex = (bytes: Uint8Array) => `0x${Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("")}`

/** The people ring's collection id, the same on every network. */
const peopleRingId = () => hex(ringCollectionId("people"))

/**
 * The ring's answer at the block `at` names. `absent` for a key the ring does
 * not hold, and for a personal id with no key behind it.
 */
export async function readMembershipRing(
  client: Pick<StandingClient, "getUnsafeApi">,
  by: { key: string } | { personId: bigint },
  at: { hash: string },
): Promise<RingStanding> {
  const api = client.getUnsafeApi() as unknown as RingApi
  const options = { at: at.hash }
  const ring = peopleRingId()
  const key = "key" in by ? by.key : (await api.query.People.People.getValue(by.personId, options))?.key
  if (key === undefined) return "absent"
  const member = await api.query.Members.Members.getValue(ring, key, options)
  if (member === undefined) return "absent"
  switch (member.type) {
    case "Onboarding":
      return "onboarding"
    case "Suspended":
      return "suspended"
    case "Included": {
      const status = await api.query.Members.RingKeysStatus.getValue(ring, member.value.ring_index, options)
      return status?.included !== undefined && status.included > member.value.ring_position ? "included" : "onboarding"
    }
    default:
      throw new Error(`Members.Members holds a position this build does not know: ${String((member as { type: unknown }).type)}`)
  }
}
