// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * The pacing rules (signalPacing.ts, statementTransport rule 9 and 10, #244),
 * as properties: a schedule of submits driven only by these functions must
 * keep a wanted frame live in the store, never send it again unchanged
 * sooner than the pace allows, stop spending on a peer nobody hears, and slow
 * down, never speed up, while the store's replies time out.
 */
import fc from "fast-check"
import { describe, expect, it } from "vitest"
import { TTL_S } from "./statementCommon"
import {
  beatDelay,
  HEARTBEAT_MS,
  newsToStore,
  nextSilentWindow,
  REANNOUNCE_MIN_MS,
  REFRESH_AGE_MS,
  REFRESH_MS,
  SILENT_SUBSCRIPTION_MAX_MS,
  SILENT_SUBSCRIPTION_MS,
  UNHEARD_KEEP_MS,
  wantedInStore,
  type LiveCopy,
} from "./signalPacing"

const TTL_MS = TTL_S * 1_000
const FRESH_MS = 30_000

/**
 * An unchanged frame offered on every heartbeat for `beats` beats, starting at
 * `t0`, each submit taking `latency` and failing when `fails(n)` says so:
 * what the store's copy looks like over time. The model the transport runs,
 * written from the rule, not from its code: a submit goes when `newsToStore`
 * says so, and an accepted one is the new live copy, stamped when it went.
 */
function simulate(opts: { beats: number; t0: number; latency: number; fails: (n: number) => boolean; delay?: (n: number) => number }) {
  let live: LiveCopy | undefined
  const sent: number[] = []
  const accepted: number[] = []
  let at = opts.t0
  for (let beat = 0; beat < opts.beats; beat++) {
    if (newsToStore(live, "frame", at, REFRESH_AGE_MS)) {
      sent.push(at)
      if (!opts.fails(sent.length)) {
        live = { data: "frame", at }
        accepted.push(at)
      }
    }
    at += opts.delay?.(beat) ?? HEARTBEAT_MS
  }
  return { sent, accepted }
}

describe("newsToStore: nothing twice that the store holds (rule 9)", () => {
  it("anything goes when the store holds nothing of ours", () => {
    fc.assert(fc.property(fc.string(), fc.integer(), fc.nat(), fc.boolean(), (data, now, minAge, evenIfChanged) => {
      expect(newsToStore(undefined, data, now, minAge, evenIfChanged)).toBe(true)
    }))
  })

  it("a changed frame goes at once, unless it is the hello's view (evenIfChanged)", () => {
    fc.assert(
      fc.property(fc.string(), fc.string(), fc.integer({ min: 0, max: 1e9 }), fc.integer({ min: 0, max: 60_000 }), (a, b, at, age) => {
        fc.pre(a !== b)
        const live = { data: a, at }
        expect(newsToStore(live, b, at + age, REFRESH_AGE_MS)).toBe(true)
        expect(newsToStore(live, b, at + age, REFRESH_AGE_MS, true)).toBe(age >= REFRESH_AGE_MS)
      }),
    )
  })

  it("the same frame goes again exactly once the store's copy is as old as the pace", () => {
    fc.assert(
      fc.property(fc.string(), fc.integer({ min: 0, max: 1e9 }), fc.integer({ min: 0, max: 120_000 }), fc.constantFrom(REFRESH_AGE_MS, REANNOUNCE_MIN_MS), (data, at, age, pace) => {
        expect(newsToStore({ data, at }, data, at + age, pace)).toBe(age >= pace)
      }),
    )
  })

  it("a clock that went back since the stamp sends, as a copy too old would", () => {
    fc.assert(
      fc.property(fc.string(), fc.integer({ min: 1_000, max: 1e9 }), fc.integer({ min: 1, max: 1_000 }), (data, at, back) => {
        expect(newsToStore({ data, at }, data, at - back, REFRESH_AGE_MS)).toBe(true)
      }),
    )
  })

  it("an unchanged frame offered every beat is submitted once per REFRESH_MS while the store accepts it", () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 1e9 }), fc.integer({ min: 4, max: 60 }), (t0, beats) => {
        const { sent } = simulate({ beats, t0, latency: 0, fails: () => false })
        for (let i = 1; i < sent.length; i++) expect(sent[i]! - sent[i - 1]!).toBe(REFRESH_MS)
        expect(sent.length).toBe(Math.ceil(beats / (REFRESH_MS / HEARTBEAT_MS)))
      }),
    )
  })

  it("the store's copy never runs out while it is wanted, whatever the order of failures, if one submit in two lands", () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 1e9 }), fc.array(fc.boolean(), { minLength: 40, maxLength: 40 }), (t0, failures) => {
        // never two failures in a row: a refresh fails, the next beat tries again
        const fails = (n: number) => failures[n % failures.length]! && !failures[(n - 1) % failures.length]!
        const { accepted } = simulate({ beats: 40, t0, latency: 0, fails })
        for (let i = 1; i < accepted.length; i++) expect(accepted[i]! - accepted[i - 1]!).toBeLessThan(TTL_MS)
      }),
    )
  })

  it("a failed submit goes again on the next beat, not after a refresh's wait", () => {
    const { sent } = simulate({ beats: 4, t0: 0, latency: 0, fails: (n) => n === 1 })
    expect(sent.slice(0, 2)).toEqual([0, HEARTBEAT_MS])
  })
})

describe("wantedInStore: who still needs our frames (rules 6 and 9)", () => {
  const peer = fc.record({
    linked: fc.boolean(),
    heard: fc.boolean(),
    answered: fc.boolean(),
    descAgeMs: fc.integer({ min: 0, max: 600_000 }),
  })

  it("a linked peer that answered our offer, or whose desc is past FRESH, needs nothing", () => {
    fc.assert(
      fc.property(peer, (p) => {
        if (p.linked && (p.answered || p.descAgeMs > FRESH_MS)) expect(wantedInStore(p, FRESH_MS)).toBe(false)
      }),
    )
  })

  it("a peer we hear and are not linked to always needs them", () => {
    fc.assert(
      fc.property(peer, (p) => {
        expect(wantedInStore({ ...p, linked: false, heard: true }, FRESH_MS)).toBe(true)
      }),
    )
  })

  it("a peer nobody hears costs nothing past UNHEARD_KEEP_MS, and is kept until then", () => {
    fc.assert(
      fc.property(peer, (p) => {
        const unheard = { ...p, linked: false, heard: false }
        expect(wantedInStore(unheard, FRESH_MS)).toBe(p.descAgeMs <= UNHEARD_KEEP_MS)
      }),
    )
  })

  it("keeps an unheard peer's desc live long enough for a late subscriber, and past one TTL", () => {
    expect(UNHEARD_KEEP_MS).toBeGreaterThan(TTL_MS)
  })
})

describe("beatDelay: slower while replies time out, never faster", () => {
  it("is the plain heartbeat while the store answers", () => {
    fc.assert(fc.property(fc.double({ min: 0, max: 1, maxExcluded: true, noNaN: true }), (r) => {
      expect(beatDelay(0, r)).toBe(HEARTBEAT_MS)
    }))
  })

  it("never speeds up as timeouts in a row grow, whatever the draws", () => {
    fc.assert(
      fc.property(fc.nat(10), fc.double({ min: 0, max: 1, maxExcluded: true, noNaN: true }), (k, r) => {
        // the slowest draw of a step is no slower than the fastest of the next step up, until the cap
        if (k < 2) expect(beatDelay(k, 1 - 1e-9)).toBeLessThanOrEqual(beatDelay(k + 1, 0))
        // and no backed-off beat is ever faster than the plain heartbeat
        expect(beatDelay(k, r)).toBeGreaterThanOrEqual(HEARTBEAT_MS)
      }),
    )
  })

  it("goes 8, 16, 32 s, each within ±20%, and stops at 32 s", () => {
    fc.assert(
      fc.property(fc.nat(50), fc.double({ min: 0, max: 1, maxExcluded: true, noNaN: true }), (k, r) => {
        const base = HEARTBEAT_MS * 2 ** Math.min(k, 2)
        const d = beatDelay(k, r)
        if (k === 0) expect(d).toBe(base)
        else {
          expect(d).toBeGreaterThanOrEqual(Math.floor(base * 0.8))
          expect(d).toBeLessThanOrEqual(Math.ceil(base * 1.2))
        }
      }),
    )
  })

  it("keeps a backed-off peer's hello under the transport's 45 s peer TTL", () => {
    expect(beatDelay(99, 1 - 1e-9)).toBeLessThan(45_000)
  })
})

describe("the silence check's window (rule 10)", () => {
  it("is 2.5 hellos, and doubles up to its cap", () => {
    expect(SILENT_SUBSCRIPTION_MS).toBe(REFRESH_MS * 2.5)
    expect(nextSilentWindow(SILENT_SUBSCRIPTION_MS)).toBe(SILENT_SUBSCRIPTION_MS * 2)
    expect(nextSilentWindow(SILENT_SUBSCRIPTION_MAX_MS)).toBe(SILENT_SUBSCRIPTION_MAX_MS)
  })

  it("over any silence, the reopenings come no sooner than the window, further apart each time, up to the cap", () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 3_600_000 }), fc.integer({ min: 1_000, max: HEARTBEAT_MS * 4 }), (silence, beat) => {
        // the heartbeat that runs the check, at any pace the backoff gives it
        let window = SILENT_SUBSCRIPTION_MS
        let since = 0
        const reopenings: number[] = []
        for (let at = 0; at <= silence; at += beat) {
          if (at - since >= window) {
            reopenings.push(at)
            since = at
            window = nextSilentWindow(window)
          }
        }
        const gaps = reopenings.map((at, i) => at - (i === 0 ? 0 : reopenings[i - 1]!))
        if (gaps.length > 0) expect(gaps[0]).toBeGreaterThanOrEqual(SILENT_SUBSCRIPTION_MS)
        for (let i = 1; i < gaps.length; i++) {
          expect(gaps[i]).toBeGreaterThanOrEqual(Math.min(gaps[i - 1]!, SILENT_SUBSCRIPTION_MAX_MS))
          expect(gaps[i]).toBeLessThan(SILENT_SUBSCRIPTION_MAX_MS + beat)
        }
      }),
    )
  })
})
