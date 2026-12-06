// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Builds the personhood proof that buys TURN credentials.
 *
 * The proof itself is the shared `buildTurnProof` of @jollity/protocol, which
 * the chat calls too. This module finds the host, the People genesis and the
 * personhood keys for it (the SDK's `hostPersonhoodProver`), and logs what
 * came of it.
 *
 * This is the only module that asks the SDK for a proof, per architecture
 * rule 5. The mesh receives a plain body and never sees a key handle.
 */
import { blake2b } from "@noble/hashes/blake2.js"
import {
  buildTurnProof,
  localNetwork,
  freshnessMessage as sharedFreshnessMessage,
  type TurnProofCode,
  type TurnProofResult,
} from "@jollity/protocol"
import { devLog } from "../debug/log-store"
import { describeError } from "./error-detail"

export type { TurnProofBody, TurnProofCode, TurnProofResult } from "@jollity/protocol"

export const blake2b256 = (bytes: Uint8Array) => blake2b(bytes, { dkLen: 32 })

/** Logs a refusal and returns it as the result: the log line and the reason agree. */
const fail = (code: TurnProofCode, reason: string, detail?: Record<string, unknown>): { reason: string; code: TurnProofCode } => {
  devLog("turnproof", reason, detail, "error")
  return { reason, code }
}

/** Derives the message a proof covers, the one value both sides must agree on. */
export function freshnessMessage(timestamp: number): Uint8Array {
  return sharedFreshnessMessage(timestamp, blake2b256)
}

const hexOf = (bytes: Uint8Array) => Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("")
/** The first bytes of a value's hash: enough to tell two values apart in a log, nothing to rebuild one from. */
export const hashTag = (bytes: Uint8Array) => `blake2b:${hexOf(blake2b256(bytes)).slice(0, 16)}`
/** A host value as log text: bigints as numbers, bytes as their length and hash tag, never the bytes. */
const loggable = (value: unknown) =>
  JSON.stringify(value, (_key, inner: unknown) =>
    typeof inner === "bigint" ? inner.toString() : inner instanceof Uint8Array ? `${inner.length} bytes ${hashTag(inner)}` : inner,
  )?.slice(0, 600)

type ObservedResult<T> = { match<R>(ok: (value: T) => R, err: (cause: unknown) => R): Promise<R> | R }

/**
 * The accounts provider with its two proof calls written to the debug sheet:
 * which keys `listRingVrfKeys` gave for the owner (their ring locations and
 * count, never a handle), and what `createRingVRFProof` was asked (the context,
 * the ring location, the message's hash tag) and gave back (the proof's length
 * and hash tag, the ring index and revision) or why it refused. A proof the
 * issuer will not verify (5 Dec 2026: HTTP 403 on the Android nightlies since
 * 1 Dec, while the 30 Nov build's proof from the same ring passed) is then
 * told apart from the next one by what the host was asked and answered.
 */
function observedAccounts<A extends object>(accounts: A): A {
  return new Proxy(accounts, {
    get(target, key) {
      // read with the target as receiver: an SDK object with private fields or getters must not see the proxy
      const value = Reflect.get(target, key) as unknown
      if (typeof value !== "function") return value
      const call = value as (...args: unknown[]) => unknown
      if (key === "listRingVrfKeys") {
        return (owner: unknown) => {
          const answer = call.call(target, owner) as ObservedResult<unknown[]>
          void Promise.resolve(answer.match(
            (keys) => devLog("turnproof", "host listRingVrfKeys answered", {
              owner,
              count: keys.length,
              keys: keys.map((found) => loggable({ location: (found as { location?: unknown })?.location ?? null, fields: Object.keys((found ?? {}) as object) })),
            }),
            (cause) => devLog("turnproof", "host listRingVrfKeys refused", { owner, detail: describeError(cause) }, "warn"),
          )).catch(() => undefined)
          return answer
        }
      }
      if (key === "createRingVRFProof") {
        return (handle: unknown, context: unknown, location: unknown, message: unknown) => {
          const asked = { context: loggable(context), location: loggable(location), message: message instanceof Uint8Array ? hashTag(message) : typeof message }
          const answer = call.call(target, handle, context, location, message) as ObservedResult<{ proof: Uint8Array; ringIndex: unknown; ringRevision: unknown }>
          void Promise.resolve(answer.match(
            (proof) => devLog("turnproof", "host createRingVRFProof answered", {
              ...asked,
              proofBytes: proof.proof.length,
              proof: hashTag(proof.proof),
              ringIndex: loggable(proof.ringIndex),
              ringRevision: loggable(proof.ringRevision),
            }),
            (cause) => devLog("turnproof", "host createRingVRFProof refused", { ...asked, detail: describeError(cause) }, "warn"),
          )).catch(() => undefined)
          return answer
        }
      }
      return call.bind(target)
    },
  })
}

/**
 * Builds the request body, or says why this device cannot prove.
 *
 * No proof is an ordinary outcome rather than an error. There may be no host, no
 * registered key for the ring, or a host that refuses. A person with no ring
 * membership has no proof to give, and the mesh falls back to STUN.
 */
export async function turnProofBody(
  productId: string,
  /** the second to stamp the proof with: the issuer rejects one more than 60 s from ITS clock, so the caller passes corrected time (lib/webrtc/ice.ts), never the raw phone clock */
  timestamp: number = Math.floor(Date.now() / 1000),
): Promise<TurnProofResult> {
  try {
    const sdk = await import("@parity/product-sdk-host")
    if (!sdk.isInsideContainerSync()) return { reason: "not inside a host", code: "no-host" }
    const individuality = await import("@parity/product-sdk-individuality")

    const local = localNetwork()
    const discovery = local ? undefined : await sdk.getHostChainInfo(["People"] as never)
    const genesis = local?.genesis.people ?? (discovery?.chains as Record<string, string> | undefined)?.People
    if (!genesis) return fail("no-chain-info", "no People genesis from the host")

    const accounts = await sdk.getAccountsProvider()
    if (!accounts) return fail("no-accounts", "no accounts provider")
    const { hostPersonhoodProver } = await import("@parity/product-sdk-individuality/host")

    const result = await buildTurnProof(
      hostPersonhoodProver(observedAccounts(accounts)),
      {
        productId,
        genesis: genesis as `0x${string}`,
        timestamp,
        collectionId: individuality.ringCollectionId,
        hash: blake2b256,
        describe: describeError,
      },
    )
    if ("code" in result) return fail(result.code, result.reason, result.detail === undefined ? undefined : { detail: result.detail })
    // What the issuer is sent, as it can be checked against the chain (Members.Root of the collection at the
    // ring index holds the revision the issuer verifies against) without the proof itself.
    devLog("turnproof", `proved in the ${result.ring} ring`, {
      ringIndex: result.body.ringIndex,
      ringRevision: result.body.ringRevision,
      collection: result.body.collection,
      productId: result.body.productId,
      timestamp: result.body.timestamp,
      genesis: genesis.slice(0, 18),
      proofBytes: (result.body.proof.length - 2) / 2,
    })
    return { body: result.body }
  } catch (error) {
    const detail = describeError(error)
    return fail("proof-threw", `proof unavailable: ${detail}`, { detail })
  }
}
