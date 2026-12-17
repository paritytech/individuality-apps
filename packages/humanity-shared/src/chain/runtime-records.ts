// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * The People chain records whose shape differs between the runtimes we serve.
 *
 * Humanity runs on two networks that upgrade on their own schedule: Previewnet
 * gets a runtime first, paseo-next-v2 follows weeks later. The typed API
 * checks every read against the metadata committed in `.papi`, so a record a
 * new runtime reshaped stops reading at all (`Incompatible runtime entry`) on
 * the network that upgraded, even where the card only needs fields that did
 * not change. These two records changed in runtime 3_007_000:
 *
 * - `Score.Participants`: `recognition`'s `Recognized` carries
 *   `{ id, newly_recognized }` instead of the bare personal id.
 * - `Game.Players`: `registered: bool` became
 *   `registration: NotRegistered | Registered | Unregistered`.
 *
 * So they are read untyped here, and each shape is mapped to the one the rest
 * of the app already handles. A shape neither runtime has fails loudly, as the
 * typed read did. When a runtime changes another record the app reads, find it
 * with `npm run humanity:chain:compat`, and add it here the same way.
 */

import { Enum, type PolkadotClient } from "polkadot-api";

import type { RawParticipant } from "@humanity/shared/card/humanity-card-data.ts";
import type { ReadOptions } from "@humanity/shared/chain/ring-membership.ts";

/** The key `Score.Participants` and `Game.Players` are stored under. */
export type ParticipantKey =
  | { kind: "account"; address: string }
  | { kind: "person"; alias: string };

/**
 * `Score.Participants` under `key`, in the shape runtimes before 3_007_000
 * stored it, or `undefined` when there is no record.
 */
export async function readParticipant(
  client: PolkadotClient,
  key: ParticipantKey,
  at: ReadOptions,
): Promise<RawParticipant | undefined> {
  const raw: unknown = await storage(client, "Score", "Participants").getValue(storageKey(key), at);
  return raw == null ? undefined : toRawParticipant(raw);
}

/**
 * Whether `Game.Players` holds `address` as signed up for the current game,
 * in either runtime's shape. No record is not signed up.
 */
export async function readPlayerRegistered(
  client: PolkadotClient,
  address: string,
  at: ReadOptions,
): Promise<boolean> {
  const raw: unknown = await storage(client, "Game", "Players").getValue(
    storageKey({ kind: "account", address }),
    at,
  );
  return raw == null ? false : isRegisteredPlayer(raw);
}

/**
 * A `Score.Participants` value from either runtime, as the older runtime
 * stored it. Only `recognition` differs; the rest passes through for the
 * SDK's decoder to check, as before.
 */
export function toRawParticipant(raw: unknown): RawParticipant {
  if (typeof raw !== "object" || raw === null || !("recognition" in raw)) {
    throw new Error("Score.Participants: not a participant record");
  }
  const record = raw as RawParticipant & { recognition: unknown };
  return { ...record, recognition: toRecognition(record.recognition) };
}

/**
 * `Recognized(id)` before 3_007_000, `Recognized { id, newly_recognized }`
 * from it on: the personal id is what both carry, so the new shape maps to
 * the old. Every other variant passes through unchanged.
 */
function toRecognition(raw: unknown): RawParticipant["recognition"] {
  if (typeof raw !== "object" || raw === null || !("type" in raw)) {
    throw new Error("Score.Participants: recognition is not an enum");
  }
  const { type, value } = raw as { type: unknown; value?: unknown };
  if (typeof type !== "string") {
    throw new Error("Score.Participants: recognition is not an enum");
  }
  if (type === "Recognized" && typeof value === "object" && value !== null) {
    const id: unknown = (value as { id?: unknown }).id;
    if (typeof id !== "bigint") {
      throw new Error("Score.Participants: Recognized carries no personal id");
    }
    return { type, value: id };
  }
  return { type, value: value as bigint | undefined };
}

/**
 * Whether a `Game.Players` value is signed up: `registered: true` before
 * 3_007_000, `registration: Registered` from it on. `Unregistered` (opted
 * out of this game) is not signed up.
 */
export function isRegisteredPlayer(raw: unknown): boolean {
  if (typeof raw !== "object" || raw === null) {
    throw new Error("Game.Players: not a player record");
  }
  if ("registered" in raw) return (raw as { registered: unknown }).registered === true;
  if ("registration" in raw) {
    const registration: unknown = (raw as { registration: unknown }).registration;
    const type =
      typeof registration === "object" && registration !== null && "type" in registration
        ? (registration as { type: unknown }).type
        : undefined;
    switch (type) {
      case "Registered":
        return true;
      case "NotRegistered":
      case "Unregistered":
        return false;
    }
    throw new Error(`Game.Players: unknown registration ${String(type)}`);
  }
  throw new Error("Game.Players: no registration field");
}

/** A storage entry through the untyped API, which checks no shape. */
function storage(client: PolkadotClient, pallet: string, name: string) {
  const entry = client.getUnsafeApi().query[pallet]?.[name];
  if (entry == null) throw new Error(`${pallet}.${name}: not in this runtime`);
  return entry;
}

function storageKey(key: ParticipantKey) {
  return key.kind === "account"
    ? Enum("Account", key.address)
    : Enum("Person", key.alias);
}
