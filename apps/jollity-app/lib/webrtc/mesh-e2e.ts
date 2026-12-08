// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * THE MESH'S FAULT-INJECTION SEAMS for the live E2E fault personas
 * (scripts/e2e-live: game259-dropped-lane-rebuild, game259-lossy-video,
 * late-signal, dropped-answer, glare-forcer, one-way-video).
 *
 * Two locks keep it off real players' pages, the same two as the harness hook
 * (lib/telemetry/harness.ts):
 *  - only a development or previewnet build (NEXT_PUBLIC_E2E_HARNESS,
 *    deploy.yml) imports this module at all: useMesh loads it dynamically
 *    behind that flag, so the Paseo bundle has none of it;
 *  - even there useMesh hands it to the Mesh only on a page whose test tag is
 *    set (meshFaultsEnabled). A deploy bakes the tag empty.
 *
 * A Mesh without it runs exactly as before: every hook site in mesh.ts is a
 * `this.e2e?.` call on null.
 */
import { encodeChannelMessage } from "@jollity/statement-core"
import { configFromEnvironment } from "../telemetry/init"
import {
  registerLaneRenegotiationFault,
  registerPeerRebuildFault,
  registerStatementGenerationFault,
  type ForcedLaneRenegotiationResult,
  type ForcedPeerRebuildResult,
  type ForcedStatementGenerationsResult,
} from "../telemetry/mesh-fault"
import { isInitiator } from "./funnel"

/** The channel use case of the bots' renegotiation control frames. mesh.ts
 *  swallows it under the same literal in a flagged build, so a real
 *  previewnet player who shares a game with a bot never hands one on. */
export const E2E_RENEGOTIATION_USE_CASE = "jollity-e2e-renegotiation-v1"
const E2E_REQUEST_ID = /^[A-Za-z0-9._:-]{1,64}$/
const E2E_ELIGIBILITY_TIMEOUT_MS = 3_000
const E2E_ELIGIBILITY_POLL_MS = 100
const E2E_GENERATION_TIMEOUT_MS = 20_000

/** The round and request a bot-requested lane offer belongs to. */
/** The refusal reason when the mesh holds a different number of links than the request expected. The e2e glare forcer
 *  (scripts/e2e-live/browser-profile.ts) reads the held count back out of it; the test there feeds it this function's output. */
export const lanePeerCountReason = (held: number, expected: number): string => `peer count ${held}, expected ${expected}`

export interface LaneOfferExpectation { generation: number; round: number | null; requestId?: string }

/** What these seams read of a Mesh connection. */
export interface E2EConn {
  pc: RTCPeerConnection
  channel: RTCDataChannel | null
  makingOffer: boolean
  framesSeen: number
}

/** What these seams may do to the Mesh they are attached to. */
export interface MeshE2EHost<C extends E2EConn = E2EConn> {
  myId: string
  conns: ReadonlyMap<string, C>
  round(): number | null
  roundGeneration(): number
  closed(): boolean
  laneOpen(conn: C): boolean
  /** a frame on the connection's channel */
  send(peerId: string, conn: C, bytes: Uint8Array<ArrayBuffer>): boolean
  /** replace the peer's connection now, outside any actor command; the
   *  deterministic answerer gets the recovery-only right to offer first */
  rebuild(peerId: string): void
  /** a lane offer through the peer actor's send-offer */
  requestLaneOffer(peerId: string, conn: C, expected: LaneOfferExpectation): Promise<void>
  log(message: string): void
}

type NegotiationStage = "offer-sent" | "offer-received" | "answer-sent" | "answer-received" | "fresh-video"

type E2ERenegotiationControl = {
  kind: "request" | "forced-offer" | "request-dropped"
  requestId: string
  round: number | null
  reason?: string
}

function encodeControl(control: E2ERenegotiationControl): Uint8Array<ArrayBuffer> {
  return new Uint8Array(encodeChannelMessage({ id: E2E_RENEGOTIATION_USE_CASE, data: new TextEncoder().encode(JSON.stringify(control)) }))
}

function decodeControl(bytes: Uint8Array): E2ERenegotiationControl | null {
  try {
    const value = JSON.parse(new TextDecoder().decode(bytes)) as { kind?: unknown; requestId?: unknown; round?: unknown; reason?: unknown }
    if (value.kind !== "request" && value.kind !== "forced-offer" && value.kind !== "request-dropped") return null
    if (typeof value.requestId !== "string" || !E2E_REQUEST_ID.test(value.requestId)) return null
    if (value.round !== null && (!Number.isInteger(value.round) || (value.round as number) < 0)) return null
    if (value.reason !== undefined && typeof value.reason !== "string") return null
    return { kind: value.kind, requestId: value.requestId, round: value.round as number | null, ...(typeof value.reason === "string" ? { reason: value.reason } : {}) }
  } catch {
    return null
  }
}

const roundLabel = (round: number | null) => (round === null ? "none" : String(round + 1))
const now = () => performance.now()
const pause = () => new Promise<void>((resolve) => setTimeout(resolve, E2E_ELIGIBILITY_POLL_MS))

/** A page whose test tag is set: the bots' own copy of the bundle. Read at
 *  runtime (harness.ts harnessEnabled has why), even without a DSN. */
export function meshFaultsEnabled(): boolean {
  return (configFromEnvironment({ allowHarnessOnly: true })?.testTag ?? "") !== ""
}

export class MeshE2E {
  private host: MeshE2EHost | null = null
  /** The injected offer fault that caused a peer's rebuild, kept through the
   *  replacement connection so its post-rebuild video proof names it. */
  private noVideoFaults = new Map<string, { generation: number; id: string }>()
  /** One canonical lane re-offer per peer, proven stage by stage. */
  private renegotiations = new Map<string, {
    requestId: string
    generation: number
    conn: E2EConn
    offer?: "offer-sent" | "offer-received"
    answer?: "answer-sent" | "answer-received"
    forcedOfferExpected?: boolean
    forcedAnswerExpected?: boolean
    frameBaseline?: number
    freshVideo: boolean
  }>()
  private activeProofByPeer = new Map<string, string>()
  private requestResults = new Map<string, ForcedLaneRenegotiationResult>()
  private requestWork = new Map<string, Promise<ForcedLaneRenegotiationResult>>()
  private generationResults = new Map<string, ForcedStatementGenerationsResult>()
  private generationWork = new Map<string, Promise<ForcedStatementGenerationsResult>>()
  private peerRebuildResults = new Map<string, ForcedPeerRebuildResult>()
  private remoteRequests = new Set<string>()

  /** The Mesh hands itself over in its constructor. */
  attach(host: MeshE2EHost): void {
    this.host = host
  }

  /** The harness's mesh seams now reach this room's mesh. */
  register(): () => void {
    const offs = [
      registerLaneRenegotiationFault((requestId, expectedPeers) => this.forceLaneRenegotiationOnce(requestId, expectedPeers)),
      registerStatementGenerationFault((requestId, peerId) => this.forceStatementGenerationsOnce(requestId, peerId)),
      registerPeerRebuildFault((requestId, peerId) => this.forcePeerRebuildOnce(requestId, peerId)),
    ]
    return () => offs.forEach((off) => off())
  }

  // ── hooks the Mesh calls ────────────────────────────────────────────────────

  /** The browser-side fault scripts find a connection's peer, and which side
   *  is polite, on the connection itself. */
  peerCreated(peerId: string, pc: RTCPeerConnection): void {
    const host = this.host
    if (!host) return
    Object.defineProperties(pc, {
      __jollityE2EPeerId: { configurable: true, value: peerId },
      __jollityE2EPolite: { configurable: true, value: host.myId > peerId },
    })
  }

  /** The id of the offer fault the bot's page tagged this channel with, if
   *  any, kept for the round-link line of the link that replaces it. */
  noteChannelFault(peerId: string, channel: RTCDataChannel | null | undefined): string | null {
    const host = this.host
    const fault = (channel as (RTCDataChannel & { __e2eDataChannelFaultId?: unknown }) | null | undefined)?.__e2eDataChannelFaultId
    if (!host || typeof fault !== "string" || !fault) return null
    this.noVideoFaults.set(peerId, { generation: host.roundGeneration(), id: fault })
    return fault
  }

  /** ` fault=<id>` while an injected fault is armed for this round's link. */
  roundLinkFault(peerId: string): string {
    const fault = this.noVideoFaults.get(peerId)
    return this.host && fault?.generation === this.host.roundGeneration() ? ` fault=${fault.id}` : ""
  }

  roundChanged(): void {
    this.noVideoFaults.clear()
    this.clearRequests()
  }

  closed(): void {
    this.clearRequests()
  }

  private clearRequests(): void {
    this.renegotiations.clear()
    this.activeProofByPeer.clear()
    this.requestResults.clear()
    this.requestWork.clear()
    this.generationResults.clear()
    this.generationWork.clear()
    this.peerRebuildResults.clear()
    this.remoteRequests.clear()
  }

  private proof(peerId: string, conn: E2EConn) {
    const key = this.activeProofByPeer.get(peerId)
    const proof = key ? this.renegotiations.get(key) : undefined
    return proof?.generation === this.host?.roundGeneration() && proof?.conn === conn ? proof : undefined
  }

  /** A stage of a bot-requested lane renegotiation, logged once. */
  negotiation(peerId: string, conn: E2EConn, stage: NegotiationStage): void {
    const host = this.host
    const proof = this.proof(peerId, conn)
    if (!host || !proof) return
    if (stage === "offer-sent" || stage === "offer-received") {
      proof.offer ??= stage
      proof.forcedAnswerExpected = true
    } else if (stage === "answer-sent" || stage === "answer-received") {
      if (!proof.forcedAnswerExpected) return
      proof.forcedAnswerExpected = false
      if (!proof.answer) {
        proof.answer = stage
        proof.frameBaseline = undefined
      }
    } else {
      if (proof.freshVideo || !proof.answer) return
      if (proof.frameBaseline === undefined) {
        proof.frameBaseline = conn.framesSeen
        return
      }
      if (conn.framesSeen <= proof.frameBaseline) return
      proof.freshVideo = true
    }
    host.log(`[jollity-rtc] e2e-renegotiation stage=${stage} request=${proof.requestId} round=${roundLabel(host.round())} generation=${proof.generation} peer=${peerId}`)
    if (stage === "fresh-video") this.activeProofByPeer.delete(peerId)
  }

  /** The peer's lane offer was applied: the forced one, if it said so first. */
  laneOfferApplied(peerId: string, conn: E2EConn): void {
    const proof = this.proof(peerId, conn)
    if (!proof?.forcedOfferExpected) return
    proof.forcedOfferExpected = false
    this.negotiation(peerId, conn, "offer-received")
  }

  /** Our bot-requested lane offer is about to go: tell the far end it is the
   *  forced one, when the far end asked for it. */
  laneOfferSending(peerId: string, conn: E2EConn, expected: LaneOfferExpectation): void {
    if (!expected.requestId) return
    this.host?.send(peerId, conn, encodeControl({ kind: "forced-offer", requestId: expected.requestId, round: expected.round }))
  }

  /** A control frame from the far end's seams. */
  async controlFrame(peerId: string, conn: E2EConn, bytes: Uint8Array): Promise<void> {
    const host = this.host
    if (!host || host.closed()) return
    const request = decodeControl(bytes)
    if (!request || request.round !== host.round()) return
    if (request.kind === "forced-offer") {
      const proof = this.proof(peerId, conn)
      if (proof?.requestId === request.requestId) proof.forcedOfferExpected = true
      return
    }
    if (request.kind === "request-dropped") {
      const proof = this.proof(peerId, conn)
      if (proof?.requestId === request.requestId) {
        host.log(`[jollity-rtc] e2e-renegotiation stage=request-dropped request=${request.requestId} round=${roundLabel(request.round)} generation=${proof.generation} peer=${peerId} reason=${JSON.stringify(request.reason ?? "unknown")}`)
        this.activeProofByPeer.delete(peerId)
      }
      return
    }
    if (!isInitiator(host.myId, peerId)) return
    const generation = host.roundGeneration()
    const round = host.round()
    const key = `${generation}:${request.requestId}:${peerId}`
    if (this.remoteRequests.has(key)) return
    this.remoteRequests.add(key)
    const reason = this.eligible(conn)
    if (reason) {
      host.log(`[jollity-rtc] e2e-renegotiation stage=request-dropped request=${request.requestId} round=${roundLabel(round)} generation=${generation} peer=${peerId} reason=${JSON.stringify(reason)}`)
      host.send(peerId, conn, encodeControl({ kind: "request-dropped", requestId: request.requestId, round, reason }))
      return
    }
    await host.requestLaneOffer(peerId, conn, { generation, round, requestId: request.requestId })
  }

  // ── the seams the harness calls ─────────────────────────────────────────────

  private eligible(conn: E2EConn): string | null {
    if (conn.pc.connectionState !== "connected") return `connection ${conn.pc.connectionState}`
    if (!this.host?.laneOpen(conn)) return "lane not open"
    if (conn.pc.signalingState !== "stable") return `signaling ${conn.pc.signalingState}`
    if (conn.makingOffer) return "offer already in progress"
    return null
  }

  private sameRound(generation: number, round: number | null): boolean {
    const host = this.host
    return !!host && !host.closed() && host.roundGeneration() === generation && host.round() === round
  }

  /** Renegotiate every open lane once, keeping each link's canonical
   *  offerer. All or nothing: eligibility is checked before any peer is
   *  touched. */
  async forceLaneRenegotiationOnce(requestId: string, expectedPeers: number): Promise<ForcedLaneRenegotiationResult> {
    const generation = this.host?.roundGeneration() ?? 0
    const round = this.host?.round() ?? null
    const key = `${generation}:${requestId}:${expectedPeers}`
    const prior = this.requestResults.get(key)
    if (prior) return { ...prior, duplicate: true }
    const pending = this.requestWork.get(key)
    if (pending) return { ...(await pending), duplicate: true }
    const work = this.forceLaneRenegotiation(requestId, expectedPeers, generation, round)
    this.requestWork.set(key, work)
    try {
      const result = await work
      if (this.sameRound(generation, round)) this.requestResults.set(key, result)
      return result
    } finally {
      this.requestWork.delete(key)
    }
  }

  /** Make two real statement-store generations on one directed link: each
   *  an explicit full rebuild, the first usable before the second starts. */
  async forceStatementGenerationsOnce(requestId: string, peerId: string): Promise<ForcedStatementGenerationsResult> {
    const generation = this.host?.roundGeneration() ?? 0
    const round = this.host?.round() ?? null
    const key = `${generation}:${requestId}:${peerId}`
    const prior = this.generationResults.get(key)
    if (prior) return { ...prior, duplicate: true }
    const pending = this.generationWork.get(key)
    if (pending) return { ...(await pending), duplicate: true }
    const work = this.forceStatementGenerations(requestId, peerId, generation, round)
    this.generationWork.set(key, work)
    try {
      const result = await work
      if (this.sameRound(generation, round) && result.rejectedReason !== "requested peer not eligible") this.generationResults.set(key, result)
      return result
    } finally {
      this.generationWork.delete(key)
    }
  }

  /** Replace one exact peer connection now (the dropped-answer persona: once
   *  for the baseline, once after it discards the first replacement's Answer). */
  async forcePeerRebuildOnce(requestId: string, peerId: string): Promise<ForcedPeerRebuildResult> {
    const host = this.host
    const generation = host?.roundGeneration() ?? 0
    const round = host?.round() ?? null
    const key = `${generation}:${requestId}:${peerId}`
    const prior = this.peerRebuildResults.get(key)
    if (prior) return { ...prior, duplicate: true }
    const result = (rebuilt: boolean, rejectedReason: string | null): ForcedPeerRebuildResult => ({
      requestId,
      peerId: rebuilt || host?.conns.has(peerId) ? peerId : null,
      rebuilt,
      rejectedReason,
      duplicate: false,
    })
    if (!host) return result(false, "test hook disabled")
    if (!E2E_REQUEST_ID.test(requestId)) return result(false, "invalid request id")
    if (host.closed() || !host.conns.has(peerId)) return result(false, "requested peer missing")
    host.rebuild(peerId)
    const rebuilt = result(true, null)
    if (this.sameRound(generation, round)) this.peerRebuildResults.set(key, rebuilt)
    host.log(`[jollity-rtc] e2e-peer-rebuild stage=complete request=${requestId} peer=${peerId}`)
    return rebuilt
  }

  private async forceStatementGenerations(requestId: string, peerId: string, generation: number, round: number | null): Promise<ForcedStatementGenerationsResult> {
    const result = (peer: string | null, replacements: number, rejectedReason: string | null): ForcedStatementGenerationsResult => ({
      requestId,
      peerId: peer,
      replacements,
      rejectedReason,
      duplicate: false,
    })
    const host = this.host
    if (!host) return result(null, 0, "test hook disabled")
    if (!E2E_REQUEST_ID.test(requestId)) return result(null, 0, "invalid request id")
    const initialDeadline = now() + E2E_GENERATION_TIMEOUT_MS
    while (true) {
      if (!this.sameRound(generation, round)) return result(null, 0, "mesh closed or round changed")
      const conn = host.conns.get(peerId)
      if (conn && this.eligible(conn) === null) break
      if (now() >= initialDeadline) return result(peerId, 0, "requested peer not eligible")
      await pause()
    }

    let replacements = 0
    let previous = host.conns.get(peerId)!
    while (replacements < 2) {
      host.log(`[jollity-rtc] e2e-late-signal stage=rebuild request=${requestId} replacement=${replacements + 1} peer=${peerId}`)
      // `connected` clears the answerer's recovery-only right to offer:
      // rebuild grants it again before every replacement
      host.rebuild(peerId)
      replacements += 1
      const deadline = now() + E2E_GENERATION_TIMEOUT_MS
      while (true) {
        if (!this.sameRound(generation, round)) return result(peerId, replacements, "mesh closed or round changed")
        const current = host.conns.get(peerId)
        if (current && current !== previous && this.eligible(current) === null) {
          previous = current
          break
        }
        if (now() >= deadline) return result(peerId, replacements, `replacement ${replacements} did not reconnect`)
        await pause()
      }
    }
    host.log(`[jollity-rtc] e2e-late-signal stage=complete request=${requestId} replacements=${replacements} peer=${peerId}`)
    return result(peerId, replacements, null)
  }

  private async forceLaneRenegotiation(requestId: string, expectedPeers: number, generation: number, round: number | null): Promise<ForcedLaneRenegotiationResult> {
    const host = this.host
    const rejectedPeers: Array<{ peerId: string; reason: string }> = []
    const peerCount = host?.conns.size ?? 0
    if (!host) rejectedPeers.push({ peerId: "*", reason: "test hook disabled" })
    if (!E2E_REQUEST_ID.test(requestId)) rejectedPeers.push({ peerId: "*", reason: "invalid request id" })
    if (!Number.isInteger(expectedPeers) || expectedPeers < 1 || expectedPeers > 12) rejectedPeers.push({ peerId: "*", reason: "invalid expected peer count" })
    if (host?.closed()) rejectedPeers.push({ peerId: "*", reason: "mesh closed" })
    if (host && peerCount !== expectedPeers) rejectedPeers.push({ peerId: "*", reason: lanePeerCountReason(peerCount, expectedPeers) })
    const eligibilityDeadline = now() + E2E_ELIGIBILITY_TIMEOUT_MS
    while (host && rejectedPeers.length === 0) {
      if (!this.sameRound(generation, round)) {
        rejectedPeers.push({ peerId: "*", reason: "mesh closed or round changed while waiting" })
        break
      }
      if (host.conns.size !== expectedPeers) {
        rejectedPeers.push({ peerId: "*", reason: lanePeerCountReason(host.conns.size, expectedPeers) })
        break
      }
      const waiting = [...host.conns].flatMap(([peerId, conn]) => {
        const reason = this.eligible(conn)
        return reason ? [{ peerId, reason }] : []
      })
      if (!waiting.length) break
      if (now() >= eligibilityDeadline) {
        rejectedPeers.push(...waiting)
        break
      }
      await pause()
    }
    if (host && host.conns.size === 0) rejectedPeers.push({ peerId: "*", reason: "no peers" })
    const requestedPeers = rejectedPeers.length || !host ? [] : [...host.conns.keys()].sort()
    const result: ForcedLaneRenegotiationResult = { requestId, round, generation, requestedPeers, rejectedPeers, duplicate: false }
    if (rejectedPeers.length || !host) return result
    for (const peerId of requestedPeers) {
      const conn = host.conns.get(peerId)!
      const proofKey = `${generation}:${requestId}:${peerId}`
      this.renegotiations.set(proofKey, { requestId, generation, conn, freshVideo: false })
      this.activeProofByPeer.set(peerId, proofKey)
      host.log(`[jollity-rtc] e2e-renegotiation stage=requested request=${requestId} round=${roundLabel(round)} generation=${generation} peer=${peerId}`)
    }
    await Promise.all(requestedPeers.map(async (peerId) => {
      const conn = host.conns.get(peerId)!
      // only the link's canonical initiator offers; the answerer asks it to
      if (isInitiator(host.myId, peerId)) await host.requestLaneOffer(peerId, conn, { generation, round })
      else host.send(peerId, conn, encodeControl({ kind: "request", requestId, round }))
    }))
    return result
  }
}
