// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import { describe, expect, it } from "vitest"
import type { Gap, JourneyDecl, JourneyWire, MetricDecl, ProductContract, Wire } from "./types"
import { contractProblems } from "./validate"

const ended = (...names: string[]): JourneyDecl["endings"] =>
  Object.fromEntries(names.map((name) => [name, { ok: true, meaning: `ended ${name}` }]))

const journey = (endings: JourneyDecl["endings"], steps: readonly string[] = [], stepPatterns?: readonly string[]): JourneyDecl =>
  stepPatterns === undefined ? { meaning: "a journey", steps, endings } : { meaning: "a journey", steps, stepPatterns, endings }

const JOURNEY_WIRE: JourneyWire = {
  rootOp: "journey.{journey}",
  rootName: "journey.{journey}",
  endingKey: "journey.outcome",
  stepOp: "{journey}.{step}",
  stepName: "{step}",
}

const WIRE: Wire = {
  journeys: JOURNEY_WIRE,
  failures: { via: "event-or-metric", kindKey: "failure.kind", reasonKey: "failure.reason", metric: "failure" },
  metrics: { via: "tracemetrics" },
  logs: { via: "body-prefix" },
  testTag: { key: "test.tag", value: "bot" },
  userKey: "user.id",
}

/** A valid contract that touches every rule; each test breaks one thing. */
const BASE: ProductContract = {
  version: 1,
  product: "toy",
  surfaces: ["app"],
  scopeAttrs: ["app.version"],
  reservedEndings: { interrupted: { ok: false, meaning: "the page went away first" } },
  wire: WIRE,
  journeys: {
    payoff: journey(ended("shown", "stalled"), ["draw.show"]),
    game: journey(ended("completed"), ["report.submit"], ["round.{n}"]),
  },
  failures: {
    "permission-refused": {
      meaning: "a permission was refused",
      reasons: ["camera.denied", "network.blocked", "timeout"],
      expected: { when: "last-segment-in", separator: ".", reasons: ["denied", "blocked", "timeout"] },
      actionable: { when: "not-expected" },
    },
    "claim-failed": {
      meaning: "a claim failed",
      reasons: ["cancelled", "rejected"],
      expected: { when: "reason-in", reasons: ["cancelled"] },
      actionable: { when: "reason-not-in", reasons: ["rejected"] },
    },
    "host-call-failed": { meaning: "a host call failed", reasons: [], openReasons: true, expected: { when: "reason-in", reasons: ["gone"] }, actionable: { when: "always" } },
  },
  metrics: {
    "rtc.rtt_ms": {
      distribution: {
        unit: "millisecond",
        attrs: ["rtc.path"],
        meaning: "round-trip time",
        thresholds: [{ id: "slow", stat: "p95", op: ">", value: 400, window: "24h", where: "production", meaning: "too slow" }],
      },
    },
    "chain.health": {
      counter: { unit: null, attrs: [], meaning: "a check", thresholds: [{ id: "many", stat: "count", op: ">", value: 10, window: "1h", where: "bots", meaning: "too many" }] },
      distribution: { unit: "millisecond", attrs: [], meaning: "how long", thresholds: [{ id: "many", stat: "p50", op: ">", value: 10, window: "1h", where: "bots", meaning: "same id, other kind" }] },
    },
  },
  spans: { "network.turn-receipt": { op: "network.turn-receipt", meaning: "a receipt", attrs: [] } },
  logs: { "chain.health": { meaning: "a check", attrs: [] } },
  markers: {
    "restart-card": { tag: "chain", text: "restart card shown", meaning: "the card showed" },
    "late-signal": { tag: "rtc", text: "late signal", meaning: "a late signal" },
  },
  screenText: { join: { text: "Join", meaning: "the join button" }, "restart-card": { text: "restart card shown", meaning: "same text as a marker: another section" } },
  gaps: [
    { id: "gap:payoff-no-machine", kind: "no-machine", entry: "journey:payoff", cells: ["reached"], reason: "no machine models it" },
    { id: "gap:masked-rtt", kind: "masked-name", entry: "metric:distribution/rtc.rtt_ms", cells: [], reason: "a non-coverage gap" },
    { id: "gap:interrupted-unseen", kind: "no-production-signal", entry: "ending:game/interrupted", cells: ["seen"], reason: "a reserved ending row" },
  ],
  origin: {},
}

const withJourneys = (journeys: ProductContract["journeys"]): ProductContract => ({ ...BASE, journeys: { ...BASE.journeys, ...journeys } })
const withMetrics = (metrics: Readonly<Record<string, MetricDecl>>): ProductContract => ({ ...BASE, metrics: { ...BASE.metrics, ...metrics } })
const withGaps = (...gaps: Gap[]): ProductContract => ({ ...BASE, gaps: [...BASE.gaps, ...gaps] })
const withWire = (wire: Partial<Wire>, journeys: ProductContract["journeys"] = BASE.journeys): ProductContract => ({ ...BASE, journeys, gaps: [], wire: { ...WIRE, ...wire } })

describe("contractProblems", () => {
  it("finds nothing wrong in a valid contract", () => {
    expect(contractProblems(BASE)).toEqual([])
  })

  describe("1. names", () => {
    it.each([
      ["a journey with whitespace", withJourneys({ "pay off": journey(ended("shown")) }), `journey:pay off: the name "pay off" is empty or holds ":", "/", "#" or whitespace`],
      ["an ending with a colon", withJourneys({ payoff: journey(ended("shown", "a:b")) }), `ending:payoff/a:b: the name "a:b" is empty or holds ":", "/", "#" or whitespace`],
      ["a step with a hash", withJourneys({ payoff: journey(ended("shown"), ["draw#1"]) }), `step:payoff/draw#1: the name "draw#1" is empty or holds ":", "/", "#" or whitespace`],
      ["a metric with a slash", withMetrics({ "rtc/rtt": { counter: { unit: null, attrs: [], meaning: "m" } } }), `metric:counter/rtc/rtt: the name "rtc/rtt" is empty or holds ":", "/", "#" or whitespace`],
      ["an empty marker name", { ...BASE, markers: { "": { tag: "t", text: "x", meaning: "m" } } }, `marker:: the name "" is empty or holds ":", "/", "#" or whitespace`],
      ["a reserved ending with whitespace", { ...BASE, gaps: [], reservedEndings: { "went away": { ok: false, meaning: "m" } } }, `reservedEndings.went away: the name "went away" is empty or holds ":", "/", "#" or whitespace`],
    ])("reports %s", (_case, contract, problem) => {
      expect(contractProblems(contract)).toEqual([problem])
    })
  })

  describe("2. units", () => {
    it("reports a counter with a unit", () => {
      expect(contractProblems(withMetrics({ x: { counter: { unit: "millisecond", attrs: [], meaning: "m" } } }))).toEqual([
        `metric:counter/x: a counter has no unit, but this one declares "millisecond"`,
      ])
    })
    it("reports a distribution or a gauge without one", () => {
      expect(contractProblems(withMetrics({ x: { distribution: { unit: null, attrs: [], meaning: "m" } }, y: { gauge: { unit: null, attrs: [], meaning: "m" } } }))).toEqual([
        `metric:distribution/x: a distribution needs a unit, but this one declares null`,
        `metric:gauge/y: a gauge needs a unit, but this one declares null`,
      ])
    })
    it("reports two units under one name, and accepts a counter beside a distribution", () => {
      expect(contractProblems(withMetrics({ x: { distribution: { unit: "millisecond", attrs: [], meaning: "m" }, gauge: { unit: "second", attrs: [], meaning: "m" } } }))).toEqual([
        `metric:gauge/x: unit "second" differs from "millisecond" on metric:distribution/x; one name has one unit`,
      ])
    })
    it("reports a name with no kind", () => {
      expect(contractProblems(withMetrics({ x: {} }))).toEqual([`metrics.x: declares no kind (counter, distribution or gauge)`])
    })
  })

  it("3. reports a journey that declares a reserved ending", () => {
    expect(contractProblems(withJourneys({ payoff: journey(ended("shown", "interrupted")) }))).toEqual([
      `ending:payoff/interrupted: "interrupted" is a reserved ending, which the runtime sets on every journey; a journey must not declare it`,
    ])
  })

  it("4. reports a step pattern without exactly one {n}", () => {
    expect(contractProblems(withJourneys({ game: journey(ended("completed"), [], ["round", "round.{n}.{n}"]) }))).toEqual([
      `step:game/round: a step pattern holds exactly one "{n}", this one holds 0`,
      `step:game/round.{n}.{n}: a step pattern holds exactly one "{n}", this one holds 2`,
    ])
  })

  it("5. reports a journey with no endings", () => {
    expect(contractProblems(withJourneys({ humanity: journey({}, ["open"]) }))).toEqual([`journey:humanity: declares no endings`])
  })

  describe("6. rule reasons", () => {
    it("reports a reason-in or reason-not-in reason that reasons does not list", () => {
      const failures = {
        ...BASE.failures,
        "claim-failed": { meaning: "m", reasons: ["cancelled"], expected: { when: "reason-in", reasons: ["cancelled", "timeout"] }, actionable: { when: "reason-not-in", reasons: ["rejected"] } },
      } as const
      expect(contractProblems({ ...BASE, failures })).toEqual([
        `failure:claim-failed: the expected rule names reason "timeout", which is not in reasons (add it, or set openReasons)`,
        `failure:claim-failed: the actionable rule names reason "rejected", which is not in reasons (add it, or set openReasons)`,
      ])
    })
    it("reads a last-segment-in reason as the last segment of a declared reason, or the whole reason without a separator", () => {
      const failures = {
        ...BASE.failures,
        "permission-refused": { meaning: "m", reasons: ["camera.denied", "timeout"], expected: { when: "last-segment-in", separator: ".", reasons: ["denied", "timeout", "busy"] }, actionable: { when: "not-expected" } },
      } as const
      expect(contractProblems({ ...BASE, failures })).toEqual([
        `failure:permission-refused: the expected rule names reason "busy", which is not in reasons (add it, or set openReasons)`,
      ])
    })
    it("accepts any reason when openReasons is set", () => {
      expect(BASE.failures["host-call-failed"]?.reasons).toEqual([])
      expect(contractProblems(BASE)).toEqual([])
    })
  })

  describe("7. thresholds", () => {
    it("reports a threshold id twice in one kind, and accepts one id in two kinds", () => {
      const twice = { id: "slow", stat: "p95", op: ">", value: 1, window: "1h", where: "production", meaning: "m" } as const
      expect(contractProblems(withMetrics({ x: { distribution: { unit: "millisecond", attrs: [], meaning: "m", thresholds: [twice, twice] } } }))).toEqual([
        `metric:distribution/x: threshold "slow" is declared twice`,
      ])
    })
    it("reports stat count on a non-counter", () => {
      const count = { id: "many", stat: "count", op: ">", value: 1, window: "1h", where: "bots", meaning: "m" } as const
      expect(contractProblems(withMetrics({ x: { gauge: { unit: "byte", attrs: [], meaning: "m", thresholds: [count] } } }))).toEqual([
        `metric:gauge/x: threshold "many" uses stat "count", which only a counter has`,
      ])
    })
  })

  describe("8. gaps", () => {
    const gap = (id: `gap:${string}`, entry: Gap["entry"], cells: Gap["cells"]): Gap => ({ id, kind: "no-bot", entry, cells, reason: "r" })
    it("accepts a journey gap, a non-coverage gap and a gap on a reserved ending row", () => {
      expect(BASE.gaps.map((g) => g.entry)).toEqual(["journey:payoff", "metric:distribution/rtc.rtt_ms", "ending:game/interrupted"])
      expect(contractProblems(BASE)).toEqual([])
    })
    it("reports an entry that is not declared", () => {
      expect(contractProblems(withGaps(gap("gap:a", "ending:payoff/lost", ["exercised"]), gap("gap:b", "journey:lobby", ["reached"])))).toEqual([
        `gap:a: its entry ending:payoff/lost is not declared`,
        `gap:b: its entry journey:lobby is not declared`,
      ])
    })
    it("reports a cell that does not apply to the row", () => {
      expect(
        contractProblems(
          withGaps(
            gap("gap:a", "metric:counter/chain.health", ["reached"]),
            gap("gap:b", "ending:payoff/interrupted", ["reached"]),
            gap("gap:c", "marker:restart-card", ["seen"]),
            gap("gap:d", "step:payoff/draw.show", ["reached"]),
          ),
        ),
      ).toEqual([
        `gap:a: cell "reached" does not apply to metric:counter/chain.health`,
        `gap:b: cell "reached" does not apply to ending:payoff/interrupted`,
        `gap:c: cell "seen" does not apply to marker:restart-card`,
        `gap:d: cell "reached" does not apply to step:payoff/draw.show`,
      ])
    })
    it("accepts a journey gap's cell when it applies to one of the journey's ending or step rows", () => {
      const noSteps: ProductContract = { ...BASE, gaps: [gap("gap:a", "journey:game", ["reached", "exercised", "seen"])], wire: { ...WIRE, journeys: { ...JOURNEY_WIRE, stepOp: null, stepName: null } } }
      expect(contractProblems(noSteps)).toEqual([])
    })
    it("reads a Seen cell as n/a when the wire does not carry the section", () => {
      const noFailures: ProductContract = { ...BASE, wire: { ...WIRE, failures: null }, gaps: [gap("gap:a", "failure:claim-failed", ["seen"])] }
      expect(contractProblems(noFailures)).toEqual([`gap:a: cell "seen" does not apply to failure:claim-failed`])
    })
    it("reports a gap id declared twice", () => {
      expect(contractProblems(withGaps(gap("gap:payoff-no-machine", "ending:payoff/shown", ["reached"])))).toEqual([`gap:payoff-no-machine: the gap id is declared twice`])
    })
  })

  describe("9. the wire", () => {
    /** Humanity's shape: one constant root op, the journey in the root name, a constant step op */
    const FLOW: JourneyWire = { rootOp: "flow", rootName: "{journey}", endingKey: "flow.outcome", stepOp: "flow.stage", stepName: "{step}" }
    const flows = { "card.load": journey(ended("loaded"), ["chain.read"]), "username.claim": journey(ended("claimed"), ["sign"]) }

    it("accepts a constant root op when the root name carries {journey}", () => {
      expect(contractProblems(withWire({ journeys: FLOW, failures: null, metrics: null, logs: null, testTag: null, userKey: null }, flows))).toEqual([])
    })
    it("reports two journeys under one op and name without a where", () => {
      expect(contractProblems(withWire({ journeys: { ...FLOW, rootName: "flow" } }, flows))).toEqual([
        "journey:username.claim: its root span (op \"flow\", name \"flow\") cannot be told apart from journey:card.load's; give both a `where` that sets one key to different values",
      ])
    })
    it("accepts journeys under one op and name that a where tells apart, null meaning absent", () => {
      const signups = { "game-signup": journey(ended("landed")), person: journey(ended("bound")), "game.signup": journey(ended("renewed")) }
      const shared = { rootOp: "flow", rootName: "game.signup", where: { journey: "{journey}" } }
      const overrides = { "game-signup": shared, person: shared, "game.signup": { where: { journey: null } } }
      expect(contractProblems(withWire({ journeys: FLOW, journeyOverrides: overrides }, signups))).toEqual([])
    })
    it("reports a where on one journey only, or one that does not set a key to different values", () => {
      const two = { a: journey(ended("done")), b: journey(ended("done")) }
      const oneSided = { a: { rootName: "flow", where: { journey: "a" } }, b: { rootName: "flow" } }
      const sameValue = { a: { rootName: "flow", where: { kind: "x" } }, b: { rootName: "flow", where: { kind: "x" } } }
      const problem = "journey:b: its root span (op \"flow\", name \"flow\") cannot be told apart from journey:a's; give both a `where` that sets one key to different values"
      expect(contractProblems(withWire({ journeys: FLOW, journeyOverrides: oneSided }, two))).toEqual([problem])
      expect(contractProblems(withWire({ journeys: FLOW, journeyOverrides: sameValue }, two))).toEqual([problem])
    })
    it("accepts steps that are not spans, with stepOp and stepName both null", () => {
      expect(contractProblems(withWire({ journeys: { ...FLOW, stepOp: null, stepName: null } }, flows))).toEqual([])
    })
    it("reports stepOp and stepName when only one is null, and steps without {step}", () => {
      expect(contractProblems(withWire({ journeys: { ...FLOW, stepOp: null } }, { "card.load": journey(ended("loaded")) }))).toEqual([
        `journey:card.load: the wire's stepOp and stepName must both be null or both be set`,
      ])
      expect(contractProblems(withWire({ journeys: { ...FLOW, stepName: "stage" } }, { "card.load": journey(ended("loaded")) }))).toEqual([
        `journey:card.load: neither stepOp "flow.stage" nor stepName "stage" holds "{step}", so its steps cannot be told apart`,
      ])
    })
    it("checks each journey with its override, where a null step field counts as set", () => {
      const overrides = { "username.claim": { stepOp: null } }
      expect(contractProblems(withWire({ journeys: FLOW, journeyOverrides: overrides }, flows))).toEqual([
        `journey:username.claim: the wire's stepOp and stepName must both be null or both be set`,
      ])
    })
  })

  describe("10. texts", () => {
    it("reports a marker text or a screen text declared twice in its section", () => {
      const markers = { ...BASE.markers, again: { tag: "other", text: "late signal", meaning: "m" } }
      const screenText = { ...BASE.screenText, "join-again": { text: "Join", meaning: "m" } }
      expect(contractProblems({ ...BASE, markers, screenText })).toEqual([
        `marker:again: text "late signal" is already declared by marker:late-signal`,
        `text:join-again: text "Join" is already declared by text:join`,
      ])
    })
  })

  it("lists problems in rule order", () => {
    const broken = withJourneys({ lobby: journey({}, [], ["round"]) })
    expect(contractProblems(broken)).toEqual([
      `step:lobby/round: a step pattern holds exactly one "{n}", this one holds 0`,
      `journey:lobby: declares no endings`,
    ])
  })
})
