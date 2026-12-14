// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import { describe, expect, it } from "vitest"
import { contractDigest, coverageRows } from "../ids"
import type { CoverageCell, Gap, ProductContract } from "../types"
import { buildCoverage } from "./build"
import type { CellState, CoverageFile, CoverageInput, MachineEndingsInput, SeenBucket, SeenEntry, SeenEvidence } from "./types"

// An invented product: a shop with a checkout journey (two steps) and a sampled browse
// journey with open endings, one span, failure, log, marker and screen text, two metrics.
const NOW = "2026-12-09T03:00:00.000Z"
const RUN = { runId: "1001", attempt: 1 }
const CELLS = ["reached", "exercised", "seen"] as const satisfies readonly CoverageCell[]

const DECLARED = [
  "journey:browse",
  "journey:checkout",
  "ending:browse/shown",
  "ending:checkout/declined",
  "ending:checkout/paid",
  "step:checkout/cart",
  "step:checkout/pay",
  "span:net.probe",
  "failure:card-declined",
  "metric:counter/cart.items",
  "metric:distribution/pay.latency_ms",
  "log:pay.retry",
  "marker:pay-ready",
  "text:thanks",
]

const CONTRACT: ProductContract = {
  version: 1,
  product: "shop",
  surfaces: ["app"],
  scopeAttrs: [],
  reservedEndings: { interrupted: { ok: false, meaning: "the page went away first" } },
  wire: {
    journeys: { rootOp: "journey.{journey}", rootName: "journey.{journey}", endingKey: "journey.outcome", stepOp: "{journey}.{step}", stepName: "{step}" },
    journeyOverrides: { browse: { sampled: true } },
    failures: { via: "event-or-metric", kindKey: "failure.kind", reasonKey: "failure.reason", metric: "failure" },
    metrics: { via: "tracemetrics" },
    logs: { via: "body-prefix" },
    testTag: { key: "test.tag", value: "bot" },
    userKey: "user.id",
  },
  journeys: {
    browse: { meaning: "look at the shelf", steps: [], endings: { shown: { ok: true, meaning: "the shelf showed" } }, openEndings: true },
    checkout: {
      meaning: "pay for the cart",
      steps: ["cart", "pay"],
      endings: { paid: { ok: true, meaning: "the payment went through" }, declined: { ok: false, meaning: "the card was declined" } },
    },
  },
  failures: { "card-declined": { meaning: "the card was refused", reasons: ["insufficient"], expected: { when: "never" }, actionable: { when: "always" } } },
  metrics: {
    "cart.items": { counter: { unit: null, attrs: [], meaning: "items added to the cart" } },
    "pay.latency_ms": { distribution: { unit: "millisecond", attrs: [], meaning: "time from pay to answer" } },
  },
  spans: { "net.probe": { op: "net.probe", meaning: "a network check", attrs: [] } },
  logs: { "pay.retry": { meaning: "a payment was retried", attrs: [] } },
  markers: { "pay-ready": { tag: "pay", text: "ready to pay", meaning: "the pay button is live" } },
  screenText: { thanks: { text: "Thank you", meaning: "the receipt screen" } },
  gaps: [],
  origin: { ...Object.fromEntries(DECLARED.map((id) => [id, "product"])), "failure:card-declined": "@example/payments" },
}

/** rows Sentry can see under CONTRACT's wire: endings (reserved ones too), steps, span, failure, metrics, log */
const VISIBLE = [
  "ending:browse/shown",
  "ending:browse/interrupted",
  "ending:checkout/declined",
  "ending:checkout/paid",
  "ending:checkout/interrupted",
  "step:checkout/cart",
  "step:checkout/pay",
  "span:net.probe",
  "failure:card-declined",
  "metric:counter/cart.items",
  "metric:distribution/pay.latency_ms",
  "log:pay.retry",
]
const CHECKOUT_ROWS = ["ending:checkout/paid", "ending:checkout/declined", "ending:checkout/interrupted", "step:checkout/cart", "step:checkout/pay"]

const MACHINE: MachineEndingsInput = {
  machine: "checkout-flow",
  endings: {
    journey: "checkout",
    declared: ["paid", "declined"],
    outside: { interrupted: "set by the page-lifecycle hook" },
    reached: { paid: 3, declined: 1 },
    firstReachedBy: { paid: "regression:happy path", declined: "generated:4" },
  },
}

type Guard = Extract<CoverageInput["exercised"], { ok: true }>["guards"][number]

const guard = (guardId: string, entries: string[], polarity: Guard["polarity"], status: Guard["status"]): Guard => ({ guardId, entries, polarity, status })

const ran = (guards: Guard[], staleResults = 0): CoverageInput["exercised"] => ({ ok: true, source: RUN, staleResults, guards })

const counted = (bucket: SeenBucket, ids: readonly string[] = VISIBLE): Record<string, SeenEntry> =>
  Object.fromEntries(ids.map((id): [string, SeenEntry] => [id, { state: "counted", bucket, query: `count of ${id}` }]))

const seenFile = (entries: Record<string, SeenEntry>, patch: Partial<SeenEvidence> = {}): SeenEvidence => ({
  version: 1,
  product: "shop",
  generatedAt: NOW,
  window: "14d",
  environments: ["production"],
  ok: true,
  entries,
  undeclared: [],
  ...patch,
})

/** everything readable: machines reach checkout, bot rows and Seen count every visible row, no guards */
const input = (patch: Partial<CoverageInput> = {}): CoverageInput => ({
  contract: CONTRACT,
  machines: [MACHINE],
  exercised: ran([]),
  botRows: seenFile(counted("1-9"), { window: "run window" }),
  seen: seenFile(counted("100+")),
  now: NOW,
  ...patch,
})

const withGaps = (gaps: Gap[]): ProductContract => ({ ...CONTRACT, gaps })

const cellOf = (file: CoverageFile, id: string, cell: CoverageCell): CellState => {
  const row = file.rows.find((candidate) => candidate.id === id)
  if (row === undefined) throw new Error(`no row ${id}`)
  return row.cells[cell]
}

const completeOf = (file: CoverageFile, id: string): boolean => file.rows.find((row) => row.id === id)?.complete === true

const deepFreeze = <T>(value: T): T => {
  if (value !== null && typeof value === "object") {
    for (const inner of Object.values(value)) deepFreeze(inner)
    Object.freeze(value)
  }
  return value
}

describe("buildCoverage: rows and headline", () => {
  it("has one row per coverage row, in coverageRows order, with its origin", () => {
    const file = buildCoverage(input())
    expect(file.rows.map((row) => [row.id, row.section, row.origin])).toEqual(coverageRows(CONTRACT).map((spec) => [spec.id, spec.section, spec.origin]))
    expect(new Set(file.rows.map((row) => row.id))).toEqual(new Set([...VISIBLE, "marker:pay-ready", "text:thanks"]))
    expect(file.rows.find((row) => row.id === "failure:card-declined")?.origin).toBe("@example/payments")
  })

  it("counts applicable cells only in the headline", () => {
    const file = buildCoverage(input({ exercised: ran([guard("crew-a#g0", ["marker:pay-ready"], "positive", "pass")]) }))
    expect(file.headline).toEqual({
      rows: 14,
      complete: 12,
      share: 0.857,
      completeOrGapped: 12,
      byCell: { reached: { yes: 2, applicable: 3 }, exercised: { yes: 13, applicable: 14 }, seen: { yes: 12, applicable: 12 } },
    })
    // a marker has only an Exercised cell: one positive pass makes it complete
    expect(completeOf(file, "marker:pay-ready")).toBe(true)
    // a declared ending with no machine is not complete, whatever bots and Sentry say
    expect(completeOf(file, "ending:browse/shown")).toBe(false)
    expect(completeOf(file, "text:thanks")).toBe(false)
  })

  it("never counts n/a as yes", () => {
    // metrics do not reach Sentry here, yet Seen and the bot rows still report counts for them
    const contract: ProductContract = { ...CONTRACT, wire: { ...CONTRACT.wire, metrics: null } }
    const file = buildCoverage(input({ contract }))
    expect(cellOf(file, "metric:counter/cart.items", "seen")).toEqual({ value: "n/a", evidence: "" })
    expect(cellOf(file, "metric:counter/cart.items", "reached")).toEqual({ value: "n/a", evidence: "" })
    expect(cellOf(file, "metric:counter/cart.items", "exercised")).toEqual({ value: "no", evidence: "no guard checks it" })
    expect(file.headline.byCell.seen).toEqual({ yes: 10, applicable: 10 })
    for (const cell of CELLS) {
      const notApplicable = file.rows.filter((row) => row.cells[cell].value === "n/a").length
      expect(file.headline.byCell[cell].applicable).toBe(file.rows.length - notApplicable)
    }
    expect(completeOf(file, "metric:counter/cart.items")).toBe(false)
  })

  it("counts a gapped row in completeOrGapped but not in complete", () => {
    const contract = withGaps([{ id: "gap:browse-no-machine", kind: "no-machine", entry: "journey:browse", cells: ["reached"], reason: "no machine models browsing" }])
    const file = buildCoverage(input({ contract }))
    expect(cellOf(file, "ending:browse/shown", "reached").value).toBe("gap")
    expect(completeOf(file, "ending:browse/shown")).toBe(false)
    expect(file.headline.complete).toBe(11)
    expect(file.headline.completeOrGapped).toBe(12)
  })
})

describe("buildCoverage: Reached", () => {
  it("is yes when a machine reaches the ending from the start state, and says reducer only without a link test", () => {
    const file = buildCoverage(input())
    expect(cellOf(file, "ending:checkout/paid", "reached")).toEqual({ value: "yes", evidence: "checkout-flow regression:happy path (reducer only)" })
    expect(cellOf(file, "ending:checkout/declined", "reached")).toEqual({ value: "yes", evidence: "checkout-flow generated:4 (reducer only)" })
    expect(cellOf(file, "ending:checkout/interrupted", "reached")).toEqual({ value: "n/a", evidence: "" })
    expect(cellOf(file, "step:checkout/cart", "reached")).toEqual({ value: "n/a", evidence: "" })
    const linked = buildCoverage(input({ machines: [{ ...MACHINE, linkTest: "lib/journeys/checkout-link.test.ts" }] }))
    expect(cellOf(linked, "ending:checkout/paid", "reached").evidence).toBe("checkout-flow regression:happy path; link test lib/journeys/checkout-link.test.ts")
  })

  it("is gap when the machine lists the ending outside, and no when no machine reaches it", () => {
    const cartOnly: MachineEndingsInput = {
      machine: "cart-only",
      endings: { journey: "checkout", declared: ["paid"], outside: { declined: "it stops before the card answers", interrupted: "set by the runtime" }, reached: { paid: 1 }, firstReachedBy: { paid: "regression:add and pay" } },
    }
    const file = buildCoverage(input({ machines: [cartOnly] }))
    expect(cellOf(file, "ending:checkout/declined", "reached")).toEqual({
      value: "gap",
      evidence: "cart-only cannot reach it: it stops before the card answers",
      gap: { id: "outside:cart-only", reason: "it stops before the card answers" },
    })
    expect(cellOf(file, "ending:browse/shown", "reached")).toEqual({ value: "no", evidence: "no machine models browse" })
    const silent = buildCoverage(input({ machines: [{ ...cartOnly, endings: { ...cartOnly.endings, outside: { interrupted: "set by the runtime" } } }] }))
    expect(cellOf(silent, "ending:checkout/declined", "reached")).toEqual({ value: "no", evidence: "not reached from the start state by cart-only" })
  })

  it("is unknown when the machine reports are missing, unless a no-machine gap explains it", () => {
    const contract = withGaps([{ id: "gap:browse-no-machine", kind: "no-machine", entry: "journey:browse", cells: ["reached"], reason: "no machine models browsing" }])
    const file = buildCoverage(input({ contract, machines: { ok: false, reason: "no endings JSON" } }))
    expect(cellOf(file, "ending:checkout/paid", "reached")).toEqual({ value: "unknown", evidence: "machine reports missing: no endings JSON" })
    expect(cellOf(file, "ending:browse/shown", "reached")).toEqual({
      value: "gap",
      evidence: "machine reports missing: no endings JSON",
      gap: { id: "gap:browse-no-machine", reason: "no machine models browsing" },
    })
    expect(file.inputs.machines).toEqual({ ok: false, reports: [], reason: "no endings JSON" })
  })
})

describe("buildCoverage: Exercised", () => {
  it("is failing when any guard on the row failed, even next to a passed one", () => {
    const file = buildCoverage(
      input({ exercised: ran([guard("crew-a#g1", ["metric:counter/cart.items"], "positive", "pass"), guard("crew-b#g0", ["metric:counter/cart.items"], "negative", "fail")]) }),
    )
    expect(cellOf(file, "metric:counter/cart.items", "exercised")).toEqual({ value: "failing", evidence: "failed: crew-b#g0 (run 1001 attempt 1)" })
    expect(completeOf(file, "metric:counter/cart.items")).toBe(false)
  })

  it("never gives yes for a passed negative guard", () => {
    const file = buildCoverage(
      input({
        exercised: ran([guard("crew-a#g2", ["text:thanks"], "negative", "pass"), guard("crew-a#g3", ["metric:counter/cart.items"], "negative", "pass")]),
        botRows: seenFile(counted("0")),
      }),
    )
    expect(cellOf(file, "text:thanks", "exercised")).toEqual({ value: "no", evidence: "no positive guard passed: crew-a#g2" })
    expect(cellOf(file, "metric:counter/cart.items", "exercised")).toEqual({
      value: "no",
      evidence: "no positive guard passed: crew-a#g3; bot rows: 0 in 14d (run 1001 attempt 1)",
    })
  })

  it("is yes from the bot rows on a row Sentry can see, and unknown when the bot rows were not read", () => {
    const counts = buildCoverage(input())
    expect(cellOf(counts, "metric:counter/cart.items", "exercised")).toEqual({ value: "yes", evidence: "bot rows: 1-9 in run window (run 1001 attempt 1)" })
    expect(cellOf(counts, "marker:pay-ready", "exercised")).toEqual({ value: "no", evidence: "no guard checks it" })

    const missing = buildCoverage(input({ botRows: { ok: false, reason: "no telemetry wave in this run" } }))
    expect(cellOf(missing, "metric:counter/cart.items", "exercised")).toEqual({ value: "unknown", evidence: "bot rows: no telemetry wave in this run" })
    expect(cellOf(missing, "marker:pay-ready", "exercised").value).toBe("no")
    expect(missing.inputs.botRows).toEqual({ ok: false, reason: "no telemetry wave in this run" })

    const failedRead = buildCoverage(input({ botRows: seenFile({}, { ok: false, reason: "query failed" }) }))
    expect(cellOf(failedRead, "span:net.probe", "exercised")).toEqual({ value: "unknown", evidence: "bot rows: query failed" })

    const partial = buildCoverage(input({ botRows: seenFile({ "span:net.probe": { state: "unknown", reason: "429 after retries" } }) }))
    expect(cellOf(partial, "span:net.probe", "exercised")).toEqual({ value: "unknown", evidence: "bot rows: 429 after retries" })
    expect(cellOf(partial, "log:pay.retry", "exercised")).toEqual({ value: "unknown", evidence: "bot rows: no entry for this row" })

    const zero = buildCoverage(input({ botRows: seenFile(counted("0")) }))
    expect(cellOf(zero, "span:net.probe", "exercised").value).toBe("no")
  })

  it("is unknown when a stale result is in the run, but a passed positive guard still gives yes", () => {
    const file = buildCoverage(input({ exercised: ran([guard("crew-a#g0", ["marker:pay-ready"], "positive", "pass")], 2) }))
    expect(cellOf(file, "text:thanks", "exercised")).toEqual({ value: "unknown", evidence: "2 stale result(s) in run 1001 attempt 1" })
    expect(cellOf(file, "marker:pay-ready", "exercised").value).toBe("yes")
    expect(file.inputs.exercised).toEqual({ ok: true, source: RUN, staleResults: 2 })
  })

  it("is unknown when a positive guard was not evaluated or the bot results are missing", () => {
    const notEvaluated = buildCoverage(input({ exercised: ran([guard("crew-a#g4", ["text:thanks"], "positive", "not-evaluated")]) }))
    expect(cellOf(notEvaluated, "text:thanks", "exercised")).toEqual({ value: "unknown", evidence: "not evaluated: crew-a#g4" })
    const negative = buildCoverage(input({ exercised: ran([guard("crew-a#g5", ["text:thanks"], "negative", "not-evaluated")]) }))
    expect(cellOf(negative, "text:thanks", "exercised").value).toBe("no")

    const missing = buildCoverage(input({ exercised: { ok: false, reason: "no selected results for run 1001" } }))
    expect(cellOf(missing, "text:thanks", "exercised")).toEqual({ value: "unknown", evidence: "bot results missing: no selected results for run 1001" })
    expect(cellOf(missing, "span:net.probe", "exercised").value).toBe("yes")
    expect(missing.inputs.exercised).toEqual({ ok: false, source: null, staleResults: 0, reason: "no selected results for run 1001" })
  })

  it("lists guard ids sorted, and cuts the list after three", () => {
    const ids = ["crew-e#g0", "crew-a#g0", "crew-d#g0", "crew-b#g0", "crew-c#g0"]
    const file = buildCoverage(input({ exercised: ran(ids.map((id) => guard(id, ["text:thanks"], "positive", "pass"))) }))
    expect(cellOf(file, "text:thanks", "exercised").evidence).toBe("passed: crew-a#g0, crew-b#g0, crew-c#g0 and 2 more (run 1001 attempt 1)")
  })

  it("lists journey-level guards per journey and sets no cell from them", () => {
    const file = buildCoverage(
      input({
        botRows: { ok: false, reason: "telemetry off" },
        exercised: ran([guard("crew-d#g1", ["journey:checkout"], "positive", "pass"), guard("crew-d#g0", ["journey:checkout", "span:net.probe"], "negative", "fail")]),
      }),
    )
    expect(file.journeyGuards).toEqual([
      { journey: "checkout", guardId: "crew-d#g0", polarity: "negative", status: "fail" },
      { journey: "checkout", guardId: "crew-d#g1", polarity: "positive", status: "pass" },
    ])
    for (const id of CHECKOUT_ROWS) expect(cellOf(file, id, "exercised")).toEqual({ value: "unknown", evidence: "bot rows: telemetry off" })
    expect(cellOf(file, "span:net.probe", "exercised").value).toBe("failing")
    expect(file.unknownKeys).toEqual([])
  })
})

describe("buildCoverage: Seen", () => {
  it("is unknown, never no, when the Seen read failed", () => {
    const failed = buildCoverage(input({ seen: { ok: false, reason: "token missing" } }))
    for (const row of failed.rows) expect(["unknown", "n/a"]).toContain(row.cells.seen.value)
    expect(cellOf(failed, "metric:counter/cart.items", "seen")).toEqual({ value: "unknown", evidence: "Seen: token missing" })
    expect(failed.inputs.seen).toEqual({ ok: false, window: "", environments: [], reason: "token missing" })

    const notOk = buildCoverage(input({ seen: seenFile({}, { ok: false, reason: "query failed" }) }))
    expect(cellOf(notOk, "log:pay.retry", "seen")).toEqual({ value: "unknown", evidence: "Seen: query failed" })

    const partial = buildCoverage(input({ seen: seenFile({ "log:pay.retry": { state: "unknown", reason: "list too long" } }) }))
    expect(cellOf(partial, "log:pay.retry", "seen")).toEqual({ value: "unknown", evidence: "Seen: list too long" })
    expect(cellOf(partial, "span:net.probe", "seen")).toEqual({ value: "unknown", evidence: "Seen: no entry for this row" })

    const noEnvironments = buildCoverage(input({ seen: seenFile(counted("100+"), { environments: [] }) }))
    expect(cellOf(noEnvironments, "span:net.probe", "seen")).toEqual({ value: "unknown", evidence: "Seen: no production environments configured" })
  })

  it("is no for bucket 0, but unknown on a sampled journey's endings and steps", () => {
    const file = buildCoverage(input({ seen: seenFile(counted("0")) }))
    expect(cellOf(file, "ending:checkout/paid", "seen")).toEqual({ value: "no", evidence: "0 in 14d: count of ending:checkout/paid" })
    expect(cellOf(file, "span:net.probe", "seen").value).toBe("no")
    expect(cellOf(file, "ending:browse/shown", "seen")).toEqual({ value: "unknown", evidence: "sampled journey, so 0 proves nothing: 0 in 14d: count of ending:browse/shown" })
    expect(cellOf(file, "ending:browse/interrupted", "seen").value).toBe("unknown")

    // a journey override wins over the wire's default
    const contract: ProductContract = { ...CONTRACT, wire: { ...CONTRACT.wire, journeys: { ...CONTRACT.wire.journeys, sampled: true }, journeyOverrides: { checkout: { sampled: false } } } }
    const flipped = buildCoverage(input({ contract, seen: seenFile(counted("0")) }))
    expect(cellOf(flipped, "ending:checkout/paid", "seen").value).toBe("no")
    expect(cellOf(flipped, "ending:browse/shown", "seen").value).toBe("unknown")
  })

  it("is gap where a no-production-signal gap explains a no or an unknown", () => {
    const contract = withGaps([{ id: "gap:retry-log-unseen", kind: "no-production-signal", entry: "log:pay.retry", cells: ["seen"], reason: "the log never leaves the phone" }])
    const file = buildCoverage(input({ contract, seen: { ok: false, reason: "token missing" } }))
    expect(cellOf(file, "log:pay.retry", "seen")).toEqual({ value: "gap", evidence: "Seen: token missing", gap: { id: "gap:retry-log-unseen", reason: "the log never leaves the phone" } })
  })

  it("does not read a file written for another product", () => {
    const file = buildCoverage(input({ seen: seenFile(counted("100+"), { product: "other" }), botRows: seenFile(counted("1-9"), { product: "other" }) }))
    expect(file.inputs.seen).toEqual({ ok: false, window: "14d", environments: ["production"], reason: "Seen counts are for other, not shop" })
    expect(file.inputs.botRows).toEqual({ ok: false, reason: "bot rows are for other, not shop" })
    expect(cellOf(file, "span:net.probe", "seen").value).toBe("unknown")
    expect(cellOf(file, "span:net.probe", "exercised").value).toBe("unknown")
  })
})

describe("buildCoverage: gaps", () => {
  it("never hides failing behind a gap", () => {
    const contract = withGaps([{ id: "gap:cart-no-bot", kind: "no-bot", entry: "metric:counter/cart.items", cells: ["exercised"], reason: "no bot adds items" }])
    const failing = buildCoverage(input({ contract, botRows: seenFile(counted("0")), exercised: ran([guard("crew-b#g1", ["metric:counter/cart.items"], "negative", "fail")]) }))
    expect(cellOf(failing, "metric:counter/cart.items", "exercised")).toEqual({ value: "failing", evidence: "failed: crew-b#g1 (run 1001 attempt 1)" })
    expect(failing.staleGaps).toEqual([])
    const gapped = buildCoverage(input({ contract, botRows: seenFile(counted("0")) }))
    expect(cellOf(gapped, "metric:counter/cart.items", "exercised")).toEqual({
      value: "gap",
      evidence: "no guard checks it; bot rows: 0 in 14d (run 1001 attempt 1)",
      gap: { id: "gap:cart-no-bot", reason: "no bot adds items" },
    })
  })

  it("applies a journey:<j> gap to every ending and step row of that journey, and to no other row", () => {
    const contract = withGaps([{ id: "gap:checkout-no-bot", kind: "no-bot", entry: "journey:checkout", cells: ["exercised"], reason: "bots cannot pay", issue: "#12" }])
    const file = buildCoverage(input({ contract, botRows: { ok: false, reason: "telemetry off" } }))
    for (const id of CHECKOUT_ROWS) {
      expect(cellOf(file, id, "exercised")).toEqual({ value: "gap", evidence: "bot rows: telemetry off", gap: { id: "gap:checkout-no-bot", reason: "bots cannot pay", issue: "#12" } })
    }
    expect(cellOf(file, "ending:browse/shown", "exercised").value).toBe("unknown")
    expect(cellOf(file, "span:net.probe", "exercised").value).toBe("unknown")
  })

  it("lists stale gaps: on a yes cell, naming no row, or of a kind that cannot explain the cell", () => {
    const contract = withGaps([
      { id: "gap:cart-no-bot", kind: "no-bot", entry: "metric:counter/cart.items", cells: ["exercised"], reason: "no bot adds items" },
      { id: "gap:gone", kind: "no-bot", entry: "log:gone", cells: ["exercised"], reason: "renamed since" },
      { id: "gap:wrong-kind", kind: "no-machine", entry: "text:thanks", cells: ["exercised"], reason: "a reached kind on an exercised cell" },
      { id: "gap:checkout-no-machine", kind: "no-machine", entry: "journey:checkout", cells: ["reached"], reason: "written before the machine" },
      { id: "gap:policy", kind: "policy-divergence", entry: "failure:card-declined", cells: [], surface: "worker", reason: "not a coverage gap" },
    ])
    const file = buildCoverage(input({ contract }))
    expect(file.staleGaps).toHaveLength(5)
    expect(file.staleGaps).toContainEqual({ gap: "gap:cart-no-bot", why: "metric:counter/cart.items exercised is yes: bot rows: 1-9 in run window (run 1001 attempt 1)" })
    expect(file.staleGaps).toContainEqual({ gap: "gap:gone", why: "log:gone names no coverage row" })
    expect(file.staleGaps).toContainEqual({ gap: "gap:wrong-kind", why: "a no-machine gap does not explain exercised (only no-bot, not-emitted)" })
    expect(file.staleGaps).toContainEqual({ gap: "gap:checkout-no-machine", why: "ending:checkout/paid reached is yes: checkout-flow regression:happy path (reducer only)" })
    expect(file.staleGaps).toContainEqual({ gap: "gap:checkout-no-machine", why: "ending:checkout/declined reached is yes: checkout-flow generated:4 (reducer only)" })
    // the cell keeps its yes, and a gap of the wrong kind explains nothing
    expect(cellOf(file, "metric:counter/cart.items", "exercised").value).toBe("yes")
    expect(cellOf(file, "ending:checkout/paid", "reached").value).toBe("yes")
    expect(cellOf(file, "text:thanks", "exercised")).toEqual({ value: "no", evidence: "no guard checks it" })
  })
})

describe("buildCoverage: drift and the file", () => {
  it("fills unknownKeys from guards, bot rows and Seen, and marks endings of an openEndings journey expected", () => {
    const file = buildCoverage(
      input({
        exercised: ran([guard("crew-c#g0", ["metric:counter/cart.gone", "journey:wishlist"], "positive", "pass")]),
        botRows: seenFile(counted("1-9"), { undeclared: [{ section: "ending", name: "checkout/refunded", bucket: "1-9" }] }),
        seen: seenFile(
          { ...counted("100+"), "metric:counter/cart.renamed": { state: "counted", bucket: "10-99", query: "count of cart.renamed" } },
          { undeclared: [{ section: "metric", name: "cart.old", bucket: "10-99" }, { section: "ending", name: "browse/timeout", bucket: "1-9" }] },
        ),
      }),
    )
    expect(file.unknownKeys).toEqual([
      { source: "exercised", section: "journey", name: "wishlist", detail: "guard crew-c#g0 (pass)" },
      { source: "exercised", section: "metric", name: "counter/cart.gone", detail: "guard crew-c#g0 (pass)" },
      { source: "bot-rows", section: "ending", name: "checkout/refunded", detail: "bucket 1-9" },
      { source: "seen", section: "ending", name: "browse/timeout", detail: "bucket 1-9", expected: true },
      { source: "seen", section: "metric", name: "cart.old", detail: "bucket 10-99" },
      { source: "seen", section: "metric", name: "counter/cart.renamed", detail: "bucket 10-99, for an id the contract does not declare" },
    ])
  })

  it("names its product, time, digest and inputs, writes one-line evidence, and leaves its input alone", () => {
    const frozen = deepFreeze(input({ exercised: ran([guard("crew-a#g0", ["marker:pay-ready"], "positive", "pass")]) }))
    const file = buildCoverage(frozen)
    expect(file.version).toBe(1)
    expect(file.product).toBe("shop")
    expect(file.generatedAt).toBe(NOW)
    expect(file.contractDigest).toBe(contractDigest(CONTRACT))
    expect(file.inputs).toEqual({
      machines: { ok: true, reports: ["checkout-flow"] },
      exercised: { ok: true, source: RUN, staleResults: 0 },
      botRows: { ok: true },
      seen: { ok: true, window: "14d", environments: ["production"] },
    })
    expect(JSON.stringify(buildCoverage(frozen))).toBe(JSON.stringify(file))

    const multiline = buildCoverage(input({ seen: { ok: false, reason: "HTTP 500\n  retry later" } }))
    expect(cellOf(multiline, "span:net.probe", "seen").evidence).toBe("Seen: HTTP 500 retry later")
  })
})
