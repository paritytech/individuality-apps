// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * THE PHONE GATHERS NOTHING (#1029). On some iPhones, after a long time in
 * the background, WebKit's WebRTC never yields a local ICE candidate on any
 * peer connection: gathering starts and nothing follows, no candidate, no
 * end marker, no error, no `complete`. Rebuilding the links and reloading the
 * page do not recover it; restarting the Polkadot app does.
 *
 * The live mesh's version of the waiting room's check (waiting-network-check.ts),
 * for the players that check never covered: late joiners, a page that came
 * back seconds before kickoff, a stall that starts after the handover.
 *
 * The rule: the links are not relay-only, a peer connection has been in
 * `gathering` for LOCAL_GATHER_STALL_MS of time in front, and nothing has
 * shown the ICE agent alive since this Mesh opened or the page last came back
 * to the front. Signs of life are a candidate, the end marker, a candidate
 * error and a completed gathering, on any connection; one clears a raised
 * flag. The clock starts only at the `gathering` state, which a connection
 * reaches only after its local description, so an answerer still waiting for
 * an offer never counts. Host candidates need no ICE server, so a phone with
 * none counts too.
 *
 * WHY THE FRONT RESETS IT. #1029's case is a page that survives a long time
 * in the background, with candidates from before it, and gathers nothing once
 * it is back. Time hidden never counts either: a phone that only switched
 * apps is not told to restart.
 *
 * RELAY-ONLY IS NOT THIS. With iceTransportPolicy "relay" no candidate means
 * the TURN server is slow or unreachable, a network problem.
 *
 * Pure: time arrives as arguments.
 */

export const LOCAL_GATHER_STALL_MS = 15_000

export interface LocalGatherStallInput {
  /** the mesh's peer connections */
  peers: number
  /** when the longest-running current `gathering` started (monoNow ms); null = none is gathering */
  gatheringSince: number | null
  /** the links gather relay candidates only (path-mode relay) */
  relayOnly: boolean
  /** configured ICE servers, STUN and TURN: evidence only */
  iceServers: number
  /** of those, TURN servers: evidence only */
  turnServers: number
}

export interface LocalGatherStallEvidence {
  peers: number
  gatheringS: number
  iceServers: number
  turnServers: number
}

export class LocalGatherStall {
  private raised = false
  private sawLife = false
  private away = false
  /** the Mesh opened or the page last came back to the front (monoNow ms) */
  private frontSince: number

  constructor(now: number) {
    this.frontSince = now
  }

  get stalled(): boolean {
    return this.raised
  }

  /** the ICE agent showed life. True when that cleared a raised flag. */
  alive(): boolean {
    this.sawLife = true
    const was = this.raised
    this.raised = false
    return was
  }

  /** the page went to the background: nothing is judged until it is back */
  hidden(): void {
    this.away = true
  }

  /** the page is in front. Back from the background, the evidence starts over. */
  visible(now: number): void {
    if (!this.away) return
    this.away = false
    this.frontSince = now
    this.sawLife = false
  }

  /** a supervisor tick. The evidence when the flag is raised by this check, null otherwise. */
  check(input: LocalGatherStallInput, now: number): LocalGatherStallEvidence | null {
    if (this.raised || this.sawLife || this.away || input.relayOnly) return null
    if (input.peers === 0 || input.gatheringSince === null) return null
    const gatheringMs = now - Math.max(input.gatheringSince, this.frontSince)
    if (gatheringMs < LOCAL_GATHER_STALL_MS) return null
    this.raised = true
    return {
      peers: input.peers,
      gatheringS: Math.round(gatheringMs / 1000),
      iceServers: input.iceServers,
      turnServers: input.turnServers,
    }
  }
}

