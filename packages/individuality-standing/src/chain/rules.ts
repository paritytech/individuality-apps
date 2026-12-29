// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * The rules a standing is judged by, all from the chain.
 *
 * The tier (`Score.PersonhoodThreshold`, `Score.AbsenceGraceRatio`) moves
 * every session, so it is read at the row's block (`readTier`). The constant
 * `Game.NonPlayingKickoutTime` moves only with the runtime, so it is read
 * once per `spec_version` and kept (`readStandingConstants` over
 * ../constants-cache.ts).
 */
import { decodeAbsenceGracePolicy, type AbsenceGracePolicy } from "@parity/product-sdk-individuality"
import type { PolkadotClient } from "polkadot-api"
import type { ConstantsCache, StandingConstants } from "../constants-cache"
import type { StandingRules } from "../standing"
import type { StandingClient } from "./block"

/** The tier in force at one block. */
export type StandingTier = Pick<StandingRules, "personhoodThreshold" | "absence">

interface At {
  at: string
}

interface RulesApi {
  query: {
    Score: {
      PersonhoodThreshold: { getValue(options: At): Promise<number> }
      AbsenceGraceRatio: { getValue(options: At): Promise<unknown> }
    }
  }
  constants: {
    Game: { NonPlayingKickoutTime(): Promise<number> }
    System: { Version(): Promise<{ spec_version: number }> }
  }
}

const hex = (bytes: ArrayLike<number>) => `0x${Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("")}`

/**
 * The stored ratio as the SDK decodes it. papi hands the two bytes back as
 * hex; a build that hands back the bytes, or the pair, is read the same.
 * (0, 0) is read as the runtime reads it: no grace, any absence suspends
 * (pallets/score/src/lib.rs 532-536 and 1311 at 9a964d1a3d).
 */
function absenceOf(raw: unknown): AbsenceGracePolicy | null {
  const encoded =
    typeof raw === "string"
      ? raw
      : raw instanceof Uint8Array || Array.isArray(raw)
        ? hex(raw as ArrayLike<number>)
        : typeof (raw as { asHex?: unknown } | null)?.asHex === "function"
          ? (raw as { asHex(): string }).asHex()
          : null
  if (encoded === null) throw new Error("Score.AbsenceGraceRatio decodes to a shape this build does not know")
  return decodeAbsenceGracePolicy(encoded)
}

/** The threshold and the grace ratio at the block `at` names. */
export async function readTier(client: Pick<StandingClient, "getUnsafeApi">, at: { hash: string }): Promise<StandingTier> {
  const api = client.getUnsafeApi() as unknown as RulesApi
  const options = { at: at.hash }
  const [personhoodThreshold, ratio] = await Promise.all([
    api.query.Score.PersonhoodThreshold.getValue(options),
    api.query.Score.AbsenceGraceRatio.getValue(options),
  ])
  return { personhoodThreshold, absence: absenceOf(ratio) }
}

/**
 * The constants of the runtime the client is on. With a `cache`, the chain
 * and its `spec_version` are asked first, and the constant is read only when
 * the cache holds none for them; what was read is put back.
 */
export async function readStandingConstants(
  client: Pick<PolkadotClient, "getUnsafeApi" | "getChainSpecData">,
  cache?: ConstantsCache,
): Promise<StandingConstants> {
  const api = client.getUnsafeApi() as unknown as RulesApi
  const [spec, version] = await Promise.all([client.getChainSpecData(), api.constants.System.Version()])
  const seen = { genesis: spec.genesisHash, specVersion: version.spec_version }
  const kept = cache?.get(seen)
  if (kept) return kept
  const constants = { kickoutDelayBlocks: await api.constants.Game.NonPlayingKickoutTime() }
  cache?.put({ ...seen, constants })
  return constants
}

/** The rules of one read: its tier, the constants, and the block time measured so far. */
export function standingRules(tier: StandingTier, constants: StandingConstants | null, blockTimeMs: number | null): StandingRules {
  return { ...tier, kickoutDelayBlocks: constants?.kickoutDelayBlocks ?? null, blockTimeMs }
}
