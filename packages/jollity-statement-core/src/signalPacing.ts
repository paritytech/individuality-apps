// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * When the statement transport sends something again (#244). Pure
 * calculations over facts the transport keeps: no clock, no I/O, no state of
 * their own.
 *
 * Every statement goes to every subscriber of its topic, and the RPC node
 * sends each of them its bytes. A statement the store already holds, sent
 * again unchanged, costs every one of them a delivery and tells nobody
 * anything new. So the transport sends a frame again only when one of these
 * holds:
 *   - it changed (a new description, more candidates, a new view);
 *   - its last submit failed, or never returned;
 *   - the store's copy is old enough to need a refresh before it expires
 *     (`REFRESH_MS`, against the statement's 30 s TTL);
 *   - for a description to a peer that is heard but not linked: the peer's
 *     hello came, and ours went at least `REANNOUNCE_MIN_MS` ago, so the peer
 *     may have dropped it (a desc read before its sender's new session, a key
 *     lookup in backoff) and is alive to take it again.
 * And it goes more slowly while the store's replies time out (`beatDelay`).
 */
import { TTL_S } from "./statementCommon"

/** The heartbeat's period while the store answers. */
export const HEARTBEAT_MS = 8_000
/** The store's copy of a frame is refreshed once it is this old: under the
 *  30 s TTL with a beat to spare, so one failed refresh still leaves a live
 *  copy. Also the hello's period: below the 20 s after which the mesh reads a
 *  peer heard again as back from away (RETURN_GAP_MS). */
export const REFRESH_MS = 16_000
/** The age test the heartbeat applies: a beat lands every HEARTBEAT_MS and the
 *  copy's stamp a little after the beat that sent it, so a copy sent on one
 *  beat is due on the beat REFRESH_MS later, not one after that. */
export const REFRESH_AGE_MS = REFRESH_MS - HEARTBEAT_MS / 2
/** A peer's hello brings our description to it again only when ours went at
 *  least this long ago: a younger one may still be on its way. */
export const REANNOUNCE_MIN_MS = HEARTBEAT_MS
/** A peer we have not heard (never, or not for the transport's PEER_TTL_MS)
 *  keeps our description in the store this long after it went, then waits
 *  for the peer's hello to bring it again: a player who never came, or left,
 *  costs nothing more. Long enough for a late subscriber to find it. */
export const UNHEARD_KEEP_MS = 60_000
/** Nothing from any co-player for this long while we have co-players: the
 *  subscription may have stopped delivering with the connection still open,
 *  so it is opened again. 2.5 hellos. */
export const SILENT_SUBSCRIPTION_MS = Math.round(REFRESH_MS * 2.5)
/** The longest the silence check waits between two reopenings. */
export const SILENT_SUBSCRIPTION_MAX_MS = SILENT_SUBSCRIPTION_MS * 4
/** Timeouts in a row past which the beat stops slowing: 8, 16, 32 s. */
const MAX_BACKOFF_STEPS = 2
/** The spread a backed-off beat is drawn from, so phones that timed out at
 *  the same moment do not come back at the same moment. */
const JITTER = 0.2

if (REFRESH_MS + HEARTBEAT_MS / 2 >= TTL_S * 1_000) throw new Error("REFRESH_MS must leave a beat before the TTL")

/** What the store holds on one of our channels: the data of our last accepted
 *  submit, and when its expiry was stamped. */
export interface LiveCopy {
  data: string
  at: number
}

/**
 * Is a submit of `data` on a channel news to the store? Not when the store
 * holds exactly that, stamped less than `minAgeMs` ago. With `evenIfChanged`
 * (the hello, whose view moves every few seconds) a changed frame waits for
 * the same age: the view rides the next refresh.
 */
export function newsToStore(
  live: LiveCopy | undefined,
  data: string,
  now: number,
  minAgeMs: number,
  evenIfChanged = false,
): boolean {
  if (!live) return true
  if (live.data !== data && !evenIfChanged) return true
  // a clock that went back since the copy was stamped says nothing of its
  // age: send, as a copy too old would be
  return now < live.at || now - live.at >= minAgeMs
}

/** Do our frames to a peer still need the store? Not to a linked peer that
 *  holds our desc (it answered our offer, or the link came up after the
 *  store took it), or once our desc is past `freshMs` (rule 6), nor to a
 *  peer unheard once our desc is older than UNHEARD_KEEP_MS. */
export function wantedInStore(
  peer: { linked: boolean; heard: boolean; holdsDesc: boolean; descAgeMs: number },
  freshMs: number,
): boolean {
  if (peer.linked && (peer.holdsDesc || peer.descAgeMs > freshMs)) return false
  return peer.heard || peer.descAgeMs <= UNHEARD_KEEP_MS
}

/** The wait before the next beat: HEARTBEAT_MS while the store answers, doubled
 *  per submit that timed out in a row (8, 16, 32 s), drawn from ±20% once it
 *  backs off. `random` is in [0, 1). */
export function beatDelay(timeoutsInARow: number, random: number): number {
  const steps = Math.min(Math.max(0, timeoutsInARow), MAX_BACKOFF_STEPS)
  if (steps === 0) return HEARTBEAT_MS
  return Math.round(HEARTBEAT_MS * 2 ** steps * (1 - JITTER + 2 * JITTER * random))
}

/** The silence check's next window after a reopening that heard nothing. */
export function nextSilentWindow(windowMs: number): number {
  return Math.min(windowMs * 2, SILENT_SUBSCRIPTION_MAX_MS)
}
