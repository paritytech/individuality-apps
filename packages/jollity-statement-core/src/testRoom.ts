// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * A room of phones on one in-memory statement store, for the tests that
 * measure what the wire costs (statementTransport.volume.test.ts). Test
 * support only: nothing in the package imports it.
 *
 * The store routes by topic as the node does: a statement reaches every
 * subscription whose filter names one of its topics, a hop after its submit
 * returns, and a new subscription is handed the live statements that match
 * it (one per channel, until its expiry). Every submit takes `submitMs`.
 * The bytes a phone receives are counted per subscription delivery, which is
 * what the RPC node sends it.
 *
 * Each phone is driven as the app's mesh drives the transport (and as the
 * load-test bots do): the lower id offers once gathering is done, the other
 * answers, each trickles its candidates after its description, and a link is
 * up at one end once that end has sent both and received both.
 */
import { createHash } from "node:crypto"
import { p256 } from "@noble/curves/nist.js"
import { vi } from "vitest"
import { statementTransport, type StatementTransportOptions } from "./statementTransport"
import type { StatementStoreLike, WireStatement } from "./store"
import type { RtcPayload, SignalTransport } from "./transport"

export interface RoomProfile {
  /** how long a submit takes to return */
  submitMs: number
  /** how long a statement takes from its accepted submit to a subscriber */
  hopMs: number
  /** the mesh gathers this long before a description goes out */
  gatherMs: number
  /** SDP bytes of a data-channel-only description */
  descBytes: number
  /** candidates trickled after a description */
  cands: number
}

/** Chrome's sizes, as the load-test bots model them. */
export const CHROME: Omit<RoomProfile, "submitMs" | "hopMs"> = { gatherMs: 750, descBytes: 1_000, cands: 8 }

type Wire = Pick<StatementTransportOptions, "bundle" | "deflateBundles"> & { labelPrefix?: string }

interface Sub {
  owner: string
  openedAt: number
  topics: Set<string>
  cb: (page: { statements: Array<{ data?: string }> }) => void
  live: boolean
}

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"
const noise = (n: number) => Array.from({ length: n }, () => ALPHABET[Math.floor(Math.random() * 64)]).join("")

function sdp(type: "offer" | "answer", bytes: number): RTCSessionDescriptionInit {
  return { type, sdp: `v=0\r\na=ice-ufrag:${noise(4)}\r\na=ice-pwd:${noise(24)}\r\n${noise(Math.max(0, bytes - 60))}` }
}
function candidates(n: number): RTCIceCandidateInit[] {
  return Array.from({ length: n }, (_, i) => ({
    candidate: `candidate:${noise(10)} 1 udp ${2122260223 - i} 203.0.${i}.${noise(2)} ${40000 + i} typ ${i % 2 ? "relay" : "srflx"} raddr 0.0.0.0 rport 0 generation 0 ufrag ${noise(4)} network-cost 10`,
    sdpMid: "0",
    sdpMLineIndex: 0,
    usernameFragment: noise(4),
  }))
}

/** The node's statement deadline, in ms: the high 32 bits of the expiry. */
const deadlineMs = (wire: WireStatement) => Number(BigInt(wire.expiry) >> 32n) * 1000

export interface RoomPhone {
  id: string
  transport: SignalTransport
  /** bytes delivered to this phone's subscriptions */
  bytesIn: number
  /** statements delivered to this phone's subscriptions */
  deliveries: number
  /** submits this phone started */
  submits: number
  /** subscriptions this phone opened */
  subscribes: number
  /** peer → when the link came up at this end (fake ms since the room opened) */
  upAt: Map<string, number>
}

export interface RoomOptions {
  ids: string[]
  wire: Wire
  profile: RoomProfile
  /** phones that never open their room (no-shows): the others still link to them */
  absent?: ReadonlySet<string>
  /** a phone that opens its room this many fake ms after the others (a late join) */
  late?: { id: string; atMs: number }
  /** from this fake ms on, the node stops serving the subscriptions this phone
   *  has open then, the connection still up; one it opens later is served */
  deafFrom?: { id: string; atMs: number }
}

/** Fake timers on, sha256 through node's (as the other multi-phone tests do). Call `stop` after. */
export function roomClock(epoch = 1_800_000_000_000) {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"], now: epoch })
  vi.spyOn(crypto.subtle, "digest").mockImplementation(async (_algorithm, data) => {
    const bytes = createHash("sha256").update(Buffer.from(data as ArrayBuffer)).digest()
    return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer
  })
  return epoch
}

const tick = () => new Promise<void>((r) => setImmediate(r))

/** Opens every present phone's room at the same instant (as the app does) and returns the room. */
export function openRoom(opts: RoomOptions) {
  const { ids, wire, profile } = opts
  const t0 = Date.now()
  const subs: Sub[] = []
  const stored = new Map<string, WireStatement>()
  const phones = new Map<string, RoomPhone>()
  const keys = new Map(ids.map((id) => {
    const secret = p256.utils.randomSecretKey()
    return [id, { secret, identifier: p256.getPublicKey(secret, false) }] as const
  }))

  const deliver = (sub: Sub, wire: WireStatement) => {
    if (!sub.live) return
    const deaf = opts.deafFrom
    if (deaf && sub.owner === deaf.id && sub.openedAt <= t0 + deaf.atMs && Date.now() - t0 >= deaf.atMs) return
    const phone = phones.get(sub.owner)
    if (phone) {
      phone.bytesIn += (wire.data.length - 2) / 2
      phone.deliveries++
    }
    sub.cb({ statements: [{ data: wire.data }] })
  }
  const storeFor = (owner: string): StatementStoreLike => ({
    createProofAuthorized: () => Promise.resolve("fake-proof"),
    submit: async (wire) => {
      phones.get(owner)!.submits++
      await new Promise((r) => setTimeout(r, profile.submitMs))
      const live = stored.get(wire.channel)
      if (live && BigInt(live.expiry) >= BigInt(wire.expiry)) throw new Error(`{"reason":"channelPriorityTooLow"}`)
      stored.set(wire.channel, wire)
      for (const sub of subs)
        if (wire.topics.some((t) => sub.topics.has(t))) setTimeout(() => deliver(sub, wire), profile.hopMs)
    },
    subscribe: (filter, cb) => {
      phones.get(owner)!.subscribes++
      const sub: Sub = { owner, openedAt: Date.now(), topics: new Set(filter.matchAny), cb, live: true }
      subs.push(sub)
      for (const wire of stored.values())
        if (deadlineMs(wire) > Date.now() && wire.topics.some((t) => sub.topics.has(t)))
          setTimeout(() => deliver(sub, wire), profile.hopMs)
      return { unsubscribe: () => void (sub.live = false) }
    },
  })

  const start = (me: string) => {
    const roster = ids.filter((id) => id !== me)
    const links = new Map(roster.map((p) => [p, { sent: false, desc: false, cand: false, up: false }]))
    const phone: RoomPhone = { id: me, transport: undefined as never, bytesIn: 0, deliveries: 0, submits: 0, subscribes: 0, upAt: new Map() }
    phones.set(me, phone)
    const update = (peer: string) => {
      const link = links.get(peer)!
      const up = link.sent && link.desc && link.cand
      if (up === link.up) return
      link.up = up
      if (up && !phone.upAt.has(peer)) phone.upAt.set(peer, Date.now() - t0)
      phone.transport.setLinked?.(peer, up)
    }
    const describe = (peer: string, type: "offer" | "answer", gen?: string) =>
      setTimeout(() => {
        phone.transport.send(peer, { rtc: { desc: sdp(type, profile.descBytes), ...(gen ? { gen } : {}) } })
        for (const cand of candidates(profile.cands)) phone.transport.send(peer, { rtc: { cand } })
        links.get(peer)!.sent = true
        update(peer)
      }, profile.gatherMs)
    phone.transport = statementTransport({
      resolveStore: async () => storeFor(me),
      namespace: "room.test",
      log: () => {},
      ...wire,
      keys: {
        secret: async () => keys.get(me)!.secret,
        peerIdentifier: async (peer) => keys.get(peer)?.identifier ?? null,
      },
    })({
      base: "",
      room: "g1",
      id: me,
      name: me,
      peers: roster,
      handlers: {
        onPeerJoined: () => {},
        onPeerLeft: () => {},
        onSignal: (from, data) => {
          const link = links.get(from)
          const rtc = (data as RtcPayload).rtc
          if (!link || !rtc) return
          if (rtc.desc?.type === "offer") describe(from, "answer", rtc.gen)
          if (rtc.desc) link.desc = true
          if (rtc.cand) link.cand = true
          update(from)
        },
      },
    })
    for (const peer of roster) if (me < peer) describe(peer, "offer")
  }
  for (const me of ids) {
    if (opts.absent?.has(me)) continue
    if (opts.late?.id === me) setTimeout(() => start(me), opts.late.atMs)
    else start(me)
  }

  /** advances fake time by `ms`, in steps, letting the real crypto settle between them */
  const run = async (ms: number, stepMs = 100) => {
    for (let t = 0; t < ms; t += stepMs) {
      await vi.advanceTimersByTimeAsync(stepMs)
      for (let i = 0; i < 8; i++) await tick()
    }
  }
  /** fake ms from the room's opening until both ends of a pair were up; Infinity while one is not */
  const pairUpAt = (a: string, b: string) =>
    Math.max(phones.get(a)?.upAt.get(b) ?? Infinity, phones.get(b)?.upAt.get(a) ?? Infinity)
  /** pairUpAt for every pair of the phones that opened */
  const pairUpTimes = (): number[] => {
    const out: number[] = []
    const present = ids.filter((id) => phones.has(id))
    for (const a of present) for (const b of present) if (a < b) out.push(pairUpAt(a, b))
    return out
  }
  const close = () => {
    for (const phone of phones.values()) phone.transport.close()
  }
  return { phones, run, pairUpAt, pairUpTimes, close, elapsed: () => Date.now() - t0 }
}

export const quantile = (xs: number[], q: number) => {
  const sorted = [...xs].sort((a, b) => a - b)
  return sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))]!
}
