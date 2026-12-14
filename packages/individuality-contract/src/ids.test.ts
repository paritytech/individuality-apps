// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import { describe, expect, it } from "vitest"
import {
  applicable,
  contractDigest,
  coverageRows,
  entryIds,
  fnv1a32,
  formatEntryId,
  parseEntryId,
  SECTION_OF,
  sectionOfId,
  stableJson,
  type EntryId,
  type EntrySection,
  type ParsedEntryId,
} from "./ids"
import type { CoverageCell, ProductContract, Wire } from "./types"

/** Every part of the wire reaches Sentry (the shape of a product that sends everything). */
const FULL_WIRE: Wire = {
  journeys: {
    rootOp: "journey.{journey}",
    rootName: "journey.{journey}",
    endingKey: "journey.outcome",
    stepOp: "{journey}.{step}",
    stepName: "{step}",
  },
  failures: { via: "event-or-metric", kindKey: "failure.kind", reasonKey: "failure.reason", metric: "failure" },
  metrics: { via: "tracemetrics" },
  logs: { via: "body-prefix" },
  testTag: { key: "test.tag", value: "e2e-bot" },
  userKey: "user.id",
}

/** Only journey roots reach Sentry: steps are not spans, failures, metrics and logs are not rows. */
const ROOTS_ONLY_WIRE: Wire = {
  journeys: { rootOp: "flow", rootName: "{journey}", endingKey: "flow.outcome", stepOp: null, stepName: null },
  failures: null,
  metrics: null,
  logs: null,
  testTag: null,
  userKey: null,
}

/** A small contract with every section, its names declared out of order on purpose. */
function sampleContract(wire: Wire = FULL_WIRE): ProductContract {
  return {
    version: 1,
    product: "sample",
    surfaces: ["app"],
    scopeAttrs: ["app.version"],
    reservedEndings: { interrupted: { ok: false, meaning: "the page went away before an ending" } },
    wire,
    journeys: {
      "game-signup": {
        meaning: "the player signs up for the next game",
        steps: ["route"],
        endings: { landed: { ok: true, meaning: "on chain" }, failed: { ok: false, meaning: "gave up" } },
      },
      game: {
        meaning: "one game",
        steps: ["round.1", "report.submit"],
        stepPatterns: ["round.{n}"],
        endings: { completed: { ok: true, meaning: "played to the end" }, abandoned: { ok: false, meaning: "left early" } },
      },
    },
    failures: {
      "peer-failed": { meaning: "a peer link failed", reasons: [], openReasons: true, expected: { when: "never" }, actionable: { when: "never" } },
      "claim-failed": { meaning: "a claim failed", reasons: ["cancelled"], openReasons: true, expected: { when: "reason-in", reasons: ["cancelled"] }, actionable: { when: "always" } },
    },
    metrics: {
      "telemetry.queue_depth": { gauge: { unit: "none", attrs: [], meaning: "events waiting" } },
      "chain.health": {
        distribution: { unit: "millisecond", attrs: ["chain.health.outcome"], meaning: "how long a probe took" },
        counter: { unit: null, attrs: ["chain.health.outcome"], meaning: "probes" },
      },
      "app.ready_ms": { distribution: { unit: "millisecond", attrs: [], meaning: "open to ready" } },
    },
    spans: { "network.turn-receipt": { op: "network.turn-receipt", attrs: [], meaning: "a relay receipt" } },
    logs: { "chain.health": { attrs: ["chain.health.outcome"], meaning: "one probe" } },
    markers: { "restart-card": { tag: "chain", text: "restart card shown", meaning: "the restart card is up" } },
    screenText: { waiting: { text: "Waiting for players", meaning: "the lobby" } },
    gaps: [],
    origin: {
      "journey:game-signup": "@individuality/sign-up",
      "ending:game-signup/landed": "@individuality/sign-up",
      "metric:counter/chain.health": "fragment-a",
    },
  }
}

/** The same record with its keys inserted in reverse order. */
function reversedKeys<T>(record: Readonly<Record<string, T>>): Record<string, T> {
  return Object.fromEntries(Object.entries(record).reverse())
}

const SAMPLE_IDS: readonly EntryId[] = [
  "journey:game",
  "journey:game-signup",
  "ending:game/abandoned",
  "ending:game/completed",
  "ending:game/interrupted",
  "ending:game-signup/failed",
  "ending:game-signup/interrupted",
  "ending:game-signup/landed",
  "step:game/report.submit",
  "step:game/round.1",
  "step:game/round.{n}",
  "step:game-signup/route",
  "span:network.turn-receipt",
  "failure:claim-failed",
  "failure:peer-failed",
  "metric:distribution/app.ready_ms",
  "metric:counter/chain.health",
  "metric:distribution/chain.health",
  "metric:gauge/telemetry.queue_depth",
  "log:chain.health",
  "marker:restart-card",
  "text:waiting",
]

/** One id per section and its parsed form. */
const ROUND_TRIP: ReadonlyArray<readonly [EntryId, ParsedEntryId]> = [
  ["journey:payoff", { section: "journey", journey: "payoff" }],
  ["ending:payoff/shown", { section: "ending", journey: "payoff", ending: "shown" }],
  ["step:game/round.{n}", { section: "step", journey: "game", step: "round.{n}" }],
  ["span:network.turn-receipt", { section: "span", name: "network.turn-receipt" }],
  ["failure:permission-refused", { section: "failure", name: "permission-refused" }],
  ["metric:distribution/rtc.rtt_ms", { section: "metric", kind: "distribution", name: "rtc.rtt_ms" }],
  ["log:chain.health", { section: "log", name: "chain.health" }],
  ["marker:restart-card", { section: "marker", name: "restart-card" }],
  ["text:waiting", { section: "text", name: "waiting" }],
]

/** "RES" style: Reached, Exercised, Seen, `-` where the cell does not apply. */
function cells(applies: Readonly<Record<CoverageCell, boolean>>): string {
  return `${applies.reached ? "R" : "-"}${applies.exercised ? "E" : "-"}${applies.seen ? "S" : "-"}`
}

const ROW_SECTIONS: ReadonlyArray<Exclude<EntrySection, "journey">> = ["ending", "step", "span", "failure", "metric", "log", "marker", "text"]

describe("parseEntryId and formatEntryId", () => {
  it("round-trips one id of each of the nine sections", () => {
    expect(new Set(ROUND_TRIP.map(([, parsed]) => parsed.section)).size).toBe(9)
    for (const [id, parsed] of ROUND_TRIP) {
      expect(parseEntryId(id)).toEqual(parsed)
      expect(formatEntryId(parsed)).toBe(id)
      expect(sectionOfId(id)).toBe(parsed.section)
    }
  })

  it("round-trips every id a contract declares", () => {
    for (const id of entryIds(sampleContract())) {
      const parsed = parseEntryId(id)
      expect(parsed, id).not.toBeNull()
      if (parsed) expect(formatEntryId(parsed)).toBe(id)
    }
  })

  it.each([
    "",
    "payoff",
    "journey",
    "journey:",
    ":payoff",
    "JOURNEY:payoff",
    "outcome:payoff/shown",
    " journey:payoff",
    "journey:payoff ",
    "journey:pay off",
    "journey:pay\toff",
    "journey:a:b",
    "journey:a/b",
    "journey:a#b",
    "ending:payoff",
    "ending:/shown",
    "ending:payoff/",
    "ending:a/b/c",
    "step:game/round 1",
    "metric:histogram/rtc.rtt_ms",
    "metric:counter",
    "metric:counter/",
    "metric:/x",
    "span:a/b",
    "failure:a#b",
    "log:a:b",
    "marker:",
    "text:waiting for players",
  ])("rejects the malformed id %j", (id) => {
    expect(parseEntryId(id)).toBeNull()
  })

  it("sectionOfId throws on a string that is not an id", () => {
    expect(() => sectionOfId("payoff" as EntryId)).toThrow("not a contract entry id")
    expect(() => sectionOfId("metric:histogram/x" as EntryId)).toThrow("not a contract entry id")
  })
})

describe("SECTION_OF", () => {
  it("names the contract section each single-name entry section reads", () => {
    expect(SECTION_OF).toEqual({
      span: "spans",
      failure: "failures",
      metric: "metrics",
      log: "logs",
      marker: "markers",
      text: "screenText",
    })
    const contract = sampleContract()
    for (const section of Object.values(SECTION_OF)) expect(contract).toHaveProperty(section)
  })
})

describe("entryIds", () => {
  it("lists journeys, then endings (reserved ones under every journey), steps (patterns too), spans, failures, metrics, logs, markers and texts, each sorted by name", () => {
    expect(entryIds(sampleContract())).toEqual(SAMPLE_IDS)
  })

  it("lists a metric's kinds together, under its name, in the order counter, distribution, gauge", () => {
    const metrics = entryIds(sampleContract()).filter((id) => id.startsWith("metric:"))
    expect(metrics).toEqual([
      "metric:distribution/app.ready_ms",
      "metric:counter/chain.health",
      "metric:distribution/chain.health",
      "metric:gauge/telemetry.queue_depth",
    ])
  })

  it("does not depend on the order the contract declares its names in", () => {
    const contract = sampleContract()
    const reordered: ProductContract = {
      ...contract,
      reservedEndings: reversedKeys(contract.reservedEndings),
      journeys: Object.fromEntries(
        Object.entries(contract.journeys)
          .reverse()
          .map(([name, journey]) => [name, { ...journey, steps: [...journey.steps].reverse(), endings: reversedKeys(journey.endings) }] as const),
      ),
      failures: reversedKeys(contract.failures),
      metrics: Object.fromEntries(Object.entries(contract.metrics).reverse().map(([name, metric]) => [name, reversedKeys(metric)] as const)),
      spans: reversedKeys(contract.spans),
      logs: reversedKeys(contract.logs),
      markers: reversedKeys(contract.markers),
      screenText: reversedKeys(contract.screenText),
    }
    expect(entryIds(reordered)).toEqual(SAMPLE_IDS)
  })

  it("lists an ending once when a journey also declares a reserved name (contractProblems reports that contract)", () => {
    const contract = sampleContract()
    const game = contract.journeys["game"]
    if (!game) throw new Error("the sample declares game")
    const clashing: ProductContract = {
      ...contract,
      journeys: { ...contract.journeys, game: { ...game, endings: { ...game.endings, interrupted: { ok: false, meaning: "declared twice" } } } },
    }
    expect(entryIds(clashing).filter((id) => id === "ending:game/interrupted")).toHaveLength(1)
    expect(coverageRows(clashing).find((row) => row.id === "ending:game/interrupted")?.reserved).toBe(true)
  })

  it("lists nothing for an empty contract", () => {
    const empty: ProductContract = {
      ...sampleContract(),
      reservedEndings: {},
      journeys: {},
      failures: {},
      metrics: {},
      spans: {},
      logs: {},
      markers: {},
      screenText: {},
    }
    expect(entryIds(empty)).toEqual([])
    expect(coverageRows(empty)).toEqual([])
  })
})

describe("applicable", () => {
  /** row -> [through FULL_WIRE, through ROOTS_ONLY_WIRE], written out from the applicability table */
  const TABLE: ReadonlyArray<readonly [Exclude<EntrySection, "journey">, boolean, string, string]> = [
    ["ending", false, "RES", "RES"],
    ["ending", true, "-ES", "-ES"],
    ["step", false, "-ES", "-E-"],
    ["span", false, "-ES", "-ES"],
    ["failure", false, "-ES", "-E-"],
    ["metric", false, "-ES", "-E-"],
    ["log", false, "-ES", "-E-"],
    ["marker", false, "-E-", "-E-"],
    ["text", false, "-E-", "-E-"],
  ]

  it.each(TABLE)("%s (reserved %s): %s with every wire part, %s with roots only", (section, reserved, full, rootsOnly) => {
    expect(cells(applicable(section, reserved, FULL_WIRE))).toBe(full)
    expect(cells(applicable(section, reserved, ROOTS_ONLY_WIRE))).toBe(rootsOnly)
  })

  it("ignores reserved outside the ending section", () => {
    for (const section of ROW_SECTIONS.filter((name) => name !== "ending")) {
      for (const wire of [FULL_WIRE, ROOTS_ONLY_WIRE]) {
        expect(applicable(section, true, wire)).toEqual(applicable(section, false, wire))
      }
    }
  })

  it("turns off only its own row's Seen when one wire part is null", () => {
    const parts: ReadonlyArray<readonly [Exclude<EntrySection, "journey">, Wire]> = [
      ["step", { ...FULL_WIRE, journeys: { ...FULL_WIRE.journeys, stepOp: null, stepName: null } }],
      ["failure", { ...FULL_WIRE, failures: null }],
      ["metric", { ...FULL_WIRE, metrics: null }],
      ["log", { ...FULL_WIRE, logs: null }],
    ]
    for (const [off, wire] of parts) {
      const unseen = ROW_SECTIONS.filter((section) => !applicable(section, false, wire).seen)
      expect(unseen).toEqual([off, "marker", "text"])
    }
  })
})

describe("coverageRows", () => {
  it("has a row for every id but the journeys, with reserved endings, origins and applicable cells", () => {
    const contract = sampleContract({
      ...FULL_WIRE,
      journeyOverrides: { "game-signup": { stepOp: null, stepName: null } },
    })
    const rows = coverageRows(contract).map((row) => [row.id, row.section, row.reserved, row.origin, cells(row.applicable)])
    expect(rows).toEqual([
      ["ending:game/abandoned", "ending", false, "product", "RES"],
      ["ending:game/completed", "ending", false, "product", "RES"],
      ["ending:game/interrupted", "ending", true, "product", "-ES"],
      ["ending:game-signup/failed", "ending", false, "@individuality/sign-up", "RES"],
      ["ending:game-signup/interrupted", "ending", true, "product", "-ES"],
      ["ending:game-signup/landed", "ending", false, "@individuality/sign-up", "RES"],
      ["step:game/report.submit", "step", false, "product", "-ES"],
      ["step:game/round.1", "step", false, "product", "-ES"],
      ["step:game/round.{n}", "step", false, "product", "-ES"],
      ["step:game-signup/route", "step", false, "@individuality/sign-up", "-E-"],
      ["span:network.turn-receipt", "span", false, "product", "-ES"],
      ["failure:claim-failed", "failure", false, "product", "-ES"],
      ["failure:peer-failed", "failure", false, "product", "-ES"],
      ["metric:distribution/app.ready_ms", "metric", false, "product", "-ES"],
      ["metric:counter/chain.health", "metric", false, "fragment-a", "-ES"],
      ["metric:distribution/chain.health", "metric", false, "product", "-ES"],
      ["metric:gauge/telemetry.queue_depth", "metric", false, "product", "-ES"],
      ["log:chain.health", "log", false, "product", "-ES"],
      ["marker:restart-card", "marker", false, "product", "-E-"],
      ["text:waiting", "text", false, "product", "-E-"],
    ])
  })

  it("follows entryIds' order, minus the journey ids", () => {
    const contract = sampleContract()
    expect(coverageRows(contract).map((row) => row.id)).toEqual(entryIds(contract).filter((id) => !id.startsWith("journey:")))
  })

  it("reads Seen through the wire: a product whose only rows are journey roots sees endings and spans only", () => {
    const seen = coverageRows(sampleContract(ROOTS_ONLY_WIRE))
      .filter((row) => row.applicable.seen)
      .map((row) => row.section)
    expect(new Set(seen)).toEqual(new Set(["ending", "span"]))
  })
})

describe("stableJson", () => {
  it("sorts object keys at every level and keeps array order", () => {
    const value = { b: 1, a: { d: [3, { z: 1, y: 2 }, 1], c: null } }
    expect(stableJson(value)).toBe('{"a":{"c":null,"d":[3,{"y":2,"z":1},1]},"b":1}')
  })

  it("gives one text for the same data, whatever the insertion order", () => {
    expect(stableJson({ a: 1, b: { c: 2, d: 3 } })).toBe(stableJson({ b: { d: 3, c: 2 }, a: 1 }))
  })

  it("orders integer-like keys as text, which JSON.stringify does not", () => {
    const value = { b: 0, "10": 0, "9": 0 }
    expect(JSON.stringify(value)).toBe('{"9":0,"10":0,"b":0}')
    expect(stableJson(value)).toBe('{"10":0,"9":0,"b":0}')
  })

  it("writes what JSON.stringify writes for data whose keys are already sorted", () => {
    const value = { a: "quote \" and line\nbreak", b: [true, false, -1.5, 0, "é🙂"], c: { d: null } }
    expect(stableJson(value)).toBe(JSON.stringify(value))
    expect(JSON.parse(stableJson(value))).toEqual(value)
  })

  it("leaves out what JSON leaves out, and writes null where JSON does", () => {
    const value = { keep: 1, skipped: undefined, fn: () => 1, list: [undefined, () => 1, Number.NaN, Number.POSITIVE_INFINITY] }
    expect(stableJson(value)).toBe('{"keep":1,"list":[null,null,null,null]}')
  })

  it("honours toJSON", () => {
    expect(stableJson({ when: new Date(0) })).toBe('{"when":"1970-01-01T00:00:00.000Z"}')
  })

  it("writes a shared object each time it appears, and throws on a cycle", () => {
    const shared = { a: 1 }
    expect(stableJson({ y: shared, x: shared })).toBe('{"x":{"a":1},"y":{"a":1}}')
    const loop: Record<string, unknown> = { a: 1 }
    loop["self"] = loop
    expect(() => stableJson(loop)).toThrow(TypeError)
  })

  it("throws on a value with no JSON form", () => {
    expect(() => stableJson(undefined)).toThrow(TypeError)
    expect(() => stableJson(() => 1)).toThrow(TypeError)
  })
})

describe("fnv1a32", () => {
  /** FNV-1a from its definition (offset basis 2166136261, prime 16777619, modulo 2^32), with
   *  BigInt and over the same UTF-16 code units, independent of the Math.imul version under test. */
  function referenceFnv1a32(text: string): string {
    let hash = 2166136261n
    for (let at = 0; at < text.length; at += 1) {
      hash ^= BigInt(text.charCodeAt(at))
      hash = (hash * 16777619n) % 4294967296n
    }
    return hash.toString(16).padStart(8, "0")
  }

  const INPUTS = ["", "a", "foobar", "ending:payoff/shown", "é", "🙂", "x".repeat(1000), "pad-302"]

  it.each(INPUTS)("agrees with the definition on %j", (text) => {
    expect(fnv1a32(text)).toBe(referenceFnv1a32(text))
    expect(fnv1a32(text)).toMatch(/^[0-9a-f]{8}$/)
  })

  it("starts from the offset basis and gives the usual values for ASCII", () => {
    expect(fnv1a32("")).toBe("811c9dc5")
    expect(fnv1a32("a")).toBe(referenceFnv1a32("a"))
    expect(fnv1a32("a")).toBe("e40c292c")
    expect(fnv1a32("foobar")).toBe("bf9cf968")
  })

  it("pads to eight characters", () => {
    expect(referenceFnv1a32("pad-302")).toBe("002c164c")
    expect(fnv1a32("pad-302")).toBe("002c164c")
  })
})

describe("contractDigest", () => {
  it("is fnv1a32 of the stable JSON, so key order does not change it but content does", () => {
    const contract = sampleContract()
    expect(contractDigest(contract)).toBe(fnv1a32(stableJson(contract)))
    expect(contractDigest({ ...contract, failures: reversedKeys(contract.failures) })).toBe(contractDigest(contract))
    expect(contractDigest({ ...contract, product: "other" })).not.toBe(contractDigest(contract))
  })
})
