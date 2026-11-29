// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * THE IGNORED-GLARE RECORD: each time this phone, the impolite side of a
 * link, ignores the peer's statement offer because it holds an offer of its
 * own, how the wait that follows ended, and how long it took. A diagnostic,
 * with no say in what Mesh does (lib/journeys/rtc-glare.ts turns an event
 * into the `rtc.statement_glare_ignored` counter and its `_ms` distribution).
 *
 * It sees every shape of the stall in one place, because they differ only in
 * how the wait ends:
 *
 *   answer_received  the peer's answer to our offer was applied: the normal
 *                    end of a glare, within about 2 s
 *   connect_by       the connect-by deadline rebuilt the link: the peer never
 *                    answered, whether its answer was lost, never sent, or its
 *                    offer came from a second rebuild before it answered
 *   answer_timeout   the offer went unanswered for the answer wait (the yield)
 *   rebuild          any other rebuild of the link (a new session, a refused
 *                    offer, a network change, a stall rebuild, ...)
 *   peer_left        the peer left the mesh
 *   mesh_closed      the mesh closed (the game ended, or the page went away)
 *
 * One episode per peer: a second ignore while one is open changes nothing, so
 * a link that ignores twice before it heals counts once, from the first. An
 * end with no episode open is nothing. A page that dies loses its open
 * episodes. Pure: the Mesh passes the clock.
 */
import type { PeerActorCommand } from "../state-machines/peer-actor"

/** the causes a replace-connection command carries, so a rename in the actor breaks the build here */
export type ReplaceCause = Extract<PeerActorCommand, { kind: "replace-connection" }>["cause"]

export type GlareExit = "answer_received" | "connect_by" | "answer_timeout" | "rebuild" | "peer_left" | "mesh_closed"

/** how a replace-connection's cause ends an open ignored glare: the connect-by
 *  deadline and the answer-wait yield have their own exits, every other cause
 *  is "rebuild" */
export function glareExitOfRebuild(cause: ReplaceCause): GlareExit {
  return cause === "connect-by-deadline" ? "connect_by" : cause === "answer-timeout-yield" ? "answer_timeout" : "rebuild"
}

export interface GlareIgnoredEvent {
  exit: GlareExit
  /** ms from the first ignore to the end of the wait */
  ms: number
}

export class GlareTracker {
  private open = new Map<string, number>()

  constructor(private emit: (peerId: string, event: GlareIgnoredEvent) => void) {}

  /** the peer's statement offer was ignored as glare */
  ignored(peerId: string, now: number): void {
    if (!this.open.has(peerId)) this.open.set(peerId, now)
  }

  /** the wait ended in `exit` */
  ended(peerId: string, exit: GlareExit, now: number): void {
    const since = this.open.get(peerId)
    if (since === undefined) return
    this.open.delete(peerId)
    this.emit(peerId, { exit, ms: Math.max(0, now - since) })
  }

  /** the mesh closed: every open episode ends */
  closeAll(now: number): void {
    for (const peerId of [...this.open.keys()]) this.ended(peerId, "mesh_closed", now)
  }
}
