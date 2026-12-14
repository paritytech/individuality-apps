// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import { describe, expect, it } from "vitest"
import type { MetricDecl, ProductContract } from "../types"
import { metricsDocProblems, parseMetricsDocTables, renderMetricsDoc, type MetricsDocSections } from "./index"

// An invented product, built as a plain ProductContract: only `metrics` matters here.
const contractWith = (metrics: Readonly<Record<string, MetricDecl>>): ProductContract => ({
  version: 1,
  product: "demo",
  surfaces: ["app"],
  scopeAttrs: [],
  reservedEndings: {},
  wire: {
    journeys: { rootOp: "journey.{journey}", rootName: "journey.{journey}", endingKey: "journey.outcome", stepOp: null, stepName: null },
    failures: null,
    metrics: null,
    logs: null,
    testTag: null,
    userKey: null,
  },
  gaps: [],
  origin: {},
  journeys: {},
  failures: {},
  metrics,
  spans: {},
  logs: {},
  markers: {},
  screenText: {},
})

const DEMO = contractWith({
  "demo.load_ms": { distribution: { unit: "millisecond", attrs: ["demo.where", "demo.outcome"], meaning: "Time to load the demo screen." } },
  "demo.retries": { counter: { unit: null, attrs: ["demo.reason"], meaning: "A load that was tried again." } },
  // one name, two kinds: the distribution is declared first, so it renders first
  "demo.probe": {
    distribution: { unit: "millisecond", attrs: ["demo.where"], meaning: "Latency of each probe.", source: "`src/probe.ts`" },
    counter: { unit: null, attrs: ["demo.where"], meaning: "One per probe that failed." },
  },
  "demo.queue_depth": { gauge: { unit: "none", attrs: [], meaning: "Items waiting to be sent." } },
})

const SECTIONS: MetricsDocSections = { screen: ["demo.load_ms", "demo.retries"], health: ["demo.probe", "demo.queue_depth"] }

const TEMPLATE = ["# Demo metrics", "", "## Screen", "", "{{metrics:screen}}", "", "## Health", "", "Sent by the probe.", "", "{{metrics:health}}", ""].join("\n")

const RENDERED = [
  "# Demo metrics",
  "",
  "## Screen",
  "",
  "| Name | Kind | Unit | Attributes | Meaning |",
  "| :-- | :-- | :-- | :-- | :-- |",
  "| `demo.load_ms` | distribution | millisecond | `demo.where`, `demo.outcome` | Time to load the demo screen. |",
  "| `demo.retries` | counter | | `demo.reason` | A load that was tried again. |",
  "",
  "## Health",
  "",
  "Sent by the probe.",
  "",
  "| Name | Kind | Unit | Attributes | Meaning | Source |",
  "| :-- | :-- | :-- | :-- | :-- | :-- |",
  "| `demo.probe` | distribution | millisecond | `demo.where` | Latency of each probe. | `src/probe.ts` |",
  "| `demo.probe` | counter | | `demo.where` | One per probe that failed. | |",
  "| `demo.queue_depth` | gauge | none | | Items waiting to be sent. | |",
  "",
].join("\n")

describe("renderMetricsDoc", () => {
  it("replaces each placeholder line with one uniform table, Source only where a row has one", () => {
    expect(renderMetricsDoc(DEMO, TEMPLATE, SECTIONS)).toBe(RENDERED)
  })

  it("renders a name's kinds in the order its declaration lists them", () => {
    const reversed = contractWith({
      "demo.probe": {
        counter: { unit: null, attrs: [], meaning: "Failed." },
        distribution: { unit: "millisecond", attrs: [], meaning: "Latency." },
      },
    })
    const rows = renderMetricsDoc(reversed, "{{metrics:all}}", { all: ["demo.probe"] }).split("\n").slice(2, 4)
    expect(rows).toEqual(["| `demo.probe` | counter | | | Failed. |", "| `demo.probe` | distribution | millisecond | | Latency. |"])
  })

  it("writes a pipe inside a cell as \\|, and the parse reads the row back", () => {
    const piped = contractWith({ "demo.split_ms": { distribution: { unit: "millisecond", attrs: [], meaning: "Either p50 | p95." } } })
    const doc = renderMetricsDoc(piped, "{{metrics:all}}", { all: ["demo.split_ms"] })
    expect(doc).toContain("| Either p50 \\| p95. |")
    expect(parseMetricsDocTables(doc)).toEqual([{ name: "demo.split_ms", kind: "distribution", unit: "millisecond", line: 3 }])
  })

  it("throws on a placeholder without a section", () => {
    const template = TEMPLATE.replace("{{metrics:health}}", "{{metrics:missing}}")
    expect(() => renderMetricsDoc(DEMO, template, SECTIONS)).toThrow("template line 11: {{metrics:missing}} has no section missing")
  })

  it("throws on a section without a placeholder", () => {
    expect(() => renderMetricsDoc(DEMO, TEMPLATE, { ...SECTIONS, spare: [] })).toThrow("section spare has no {{metrics:spare}} line in the template")
  })

  it("throws on a placeholder used twice, or not alone on its line", () => {
    expect(() => renderMetricsDoc(DEMO, `${TEMPLATE}\n{{metrics:screen}}\n`, SECTIONS)).toThrow("template line 13: {{metrics:screen}} is used a second time")
    const inline = TEMPLATE.replace("{{metrics:screen}}", "See {{metrics:screen}}")
    expect(() => renderMetricsDoc(DEMO, inline, SECTIONS)).toThrow("template line 5: a metrics placeholder must be alone on its line")
  })

  it("throws with every metricsDocProblems() entry", () => {
    const sections = { ...SECTIONS, screen: ["demo.load_ms", "demo.nope"] }
    expect(() => renderMetricsDoc(DEMO, TEMPLATE, sections)).toThrow(
      "renderMetricsDoc: 2 problem(s):\n- section screen lists metric demo.nope, which the contract does not declare\n- metric demo.retries is declared but listed in no section",
    )
  })

  it("ends with exactly one newline, whatever the template ends with", () => {
    for (const ending of ["", "\n", "\n\n\n", "\n  \n"]) {
      const doc = renderMetricsDoc(DEMO, TEMPLATE.trimEnd() + ending, SECTIONS)
      expect(doc.endsWith("|\n")).toBe(true)
      expect(doc).toBe(RENDERED)
    }
  })

  it("reads a CRLF template as LF", () => {
    expect(renderMetricsDoc(DEMO, TEMPLATE.replaceAll("\n", "\r\n"), SECTIONS)).toBe(RENDERED)
  })
})

describe("metricsDocProblems", () => {
  it("is empty when every declared name is listed exactly once", () => {
    expect(metricsDocProblems(DEMO, SECTIONS)).toEqual([])
  })

  it("names a declared metric that no section lists", () => {
    expect(metricsDocProblems(DEMO, { ...SECTIONS, health: ["demo.probe"] })).toEqual(["metric demo.queue_depth is declared but listed in no section"])
  })

  it("names a metric listed twice, in two sections or in one", () => {
    expect(metricsDocProblems(DEMO, { ...SECTIONS, health: ["demo.probe", "demo.queue_depth", "demo.load_ms"] })).toEqual([
      "metric demo.load_ms is listed 2 times (sections screen, health); list it once",
    ])
    expect(metricsDocProblems(DEMO, { ...SECTIONS, health: ["demo.probe", "demo.queue_depth", "demo.probe"] })).toEqual([
      "metric demo.probe is listed 2 times (sections health, health); list it once",
    ])
  })

  it("names a listed metric the contract does not declare", () => {
    expect(metricsDocProblems(DEMO, { ...SECTIONS, extra: ["demo.nope"] })).toEqual(["section extra lists metric demo.nope, which the contract does not declare"])
  })

  it("names a metric with no kind, and a cell with a line break", () => {
    const broken = contractWith({
      "demo.empty": {},
      "demo.wrapped_ms": { distribution: { unit: "millisecond", attrs: [], meaning: "First line.\nSecond line." } },
    })
    expect(metricsDocProblems(broken, { all: ["demo.empty", "demo.wrapped_ms"] })).toEqual([
      "metric demo.empty declares no kind, so it would render no row",
      "metric:distribution/demo.wrapped_ms: its meaning holds a line break, which would end the table row",
    ])
  })
})

// Lines copied from today's hand-written apps/jollity-app/docs/metrics.md (:61, :67-68, :75, :80,
// :88 with its Meaning shortened, :207-210), with a table of another shape between them.
const TODAY = [
  "## WebRTC: per peer and round", // 1
  "", // 2
  "| Name | Kind | Unit | Attributes | Meaning |", // 3
  "| :-- | :-- | :-- | :-- | :-- |", // 4
  "| `rtc.in_fps`, `rtc.out_fps` | distribution | none | round summary, `stat` p50 | Frames per second received and sent. A paused peer's windows are left out. |", // 5
  "| `rtc.peer_paused` | counter | | round summary | Seconds the peer's video was paused (phone locked). The value is seconds. Sent only when above 0. |", // 6
  "| `rtc.span_first_ms`, `rtc.span_last_ms`, `rtc.span_readings` | attributes | — | round summary | The measured span of the round's summary. |", // 7
  "", // 8
  "| Lines | Content |", // 9
  "| :-- | :-- |", // 10
  "| 1 | `# Title` |", // 11
  "", // 12
  "| Name | Kind | Unit | Attributes | Meaning | Source |", // 13
  "| :-- | :-- | :-- | :-- | :-- | :-- |", // 14
  "| `chain.health` | distribution | millisecond | `chain.health.where`, `chain.health.outcome`, `chain.health.error_class` | Latency of each chain health probe. | `lib/game-source.ts` |", // 15
  "| `chain.health` | counter | | `chain.health.where`, `chain.health.outcome` | One per probe that was not healthy. Sent under the same name as the distribution above; filter by metric type. | `lib/telemetry/index.ts` |", // 16
].join("\n")

describe("parseMetricsDocTables", () => {
  it("splits a grouped Name cell into one row per name, and keeps the attributes pseudo-row", () => {
    expect(parseMetricsDocTables(TODAY)).toEqual([
      { name: "rtc.in_fps", kind: "distribution", unit: "none", line: 5 },
      { name: "rtc.out_fps", kind: "distribution", unit: "none", line: 5 },
      { name: "rtc.peer_paused", kind: "counter", unit: "", line: 6 },
      { name: "rtc.span_first_ms", kind: "attributes", unit: "—", line: 7 },
      { name: "rtc.span_last_ms", kind: "attributes", unit: "—", line: 7 },
      { name: "rtc.span_readings", kind: "attributes", unit: "—", line: 7 },
      { name: "chain.health", kind: "distribution", unit: "millisecond", line: 15 },
      { name: "chain.health", kind: "counter", unit: "", line: 16 },
    ])
  })

  it("reads back exactly the rows renderMetricsDoc wrote", () => {
    expect(parseMetricsDocTables(RENDERED)).toEqual([
      { name: "demo.load_ms", kind: "distribution", unit: "millisecond", line: 7 },
      { name: "demo.retries", kind: "counter", unit: "", line: 8 },
      { name: "demo.probe", kind: "distribution", unit: "millisecond", line: 16 },
      { name: "demo.probe", kind: "counter", unit: "", line: 17 },
      { name: "demo.queue_depth", kind: "gauge", unit: "none", line: 18 },
    ])
  })

  it("skips a table inside a code fence", () => {
    const fenced = ["```md", "| Name | Kind | Unit |", "| :-- | :-- | :-- |", "| `demo.x` | counter | |", "```"].join("\n")
    expect(parseMetricsDocTables(fenced)).toEqual([])
  })

  it("throws on an unknown kind, a Name cell with loose text, or a header without a delimiter row", () => {
    const header = "| Name | Kind | Unit | Attributes | Meaning |\n| :-- | :-- | :-- | :-- | :-- |\n"
    expect(() => parseMetricsDocTables(`${header}| \`demo.x\` | histogram | none | | X. |`)).toThrow("line 3: unknown kind \"histogram\"")
    expect(() => parseMetricsDocTables(`${header}| \`demo.x\` or \`demo.y\` | counter | | | X. |`)).toThrow("line 3: the Name cell must be backticked names")
    expect(() => parseMetricsDocTables(`${header}| demo.x | counter | | | X. |`)).toThrow("line 3: the Name cell must be backticked names")
    expect(() => parseMetricsDocTables("| Name | Kind | Unit |\n| `demo.x` | counter | |")).toThrow("line 2: the metrics table whose header is line 1 has no delimiter row")
  })
})
