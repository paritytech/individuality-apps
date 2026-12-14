// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import { describe, expect, it } from "vitest"
import { composeContract, defineFragment } from "../compose"
import type { ActionableRule, ProductContract } from "../types"
import { describeRule, renderContractCatalogue } from "./catalogue"
import { renderContractCatalogue as fromDocsEntry } from "./index"

// An invented fragment and product, composed as a real product composes its fragments. Records
// are declared out of name order on purpose: the catalogue must sort them.
const GREETING = defineFragment({
  name: "@demo/greeting",
  journeys: {
    greet: {
      meaning: "The player is asked to say hello.",
      steps: ["ask", "answer"],
      endings: {
        skipped: { ok: false, meaning: "The player closed the prompt." },
        said: { ok: true, meaning: "The player said hello." },
      },
      openEndings: true,
    },
  },
  failures: {
    "greet-failed": { meaning: "The greeting could not be sent.", reasons: [], openReasons: true, expected: { when: "always" }, actionable: { when: "never" } },
  },
  metrics: {
    "greet.shown": { counter: { unit: null, attrs: ["greet.where"], meaning: "One per greeting shown." } },
  },
  logs: {
    "greet.sent": { attrs: ["greet.where"], meaning: "A greeting went out." },
  },
})

const DEMO = composeContract(
  {
    product: "demo",
    surfaces: ["app"],
    scopeAttrs: ["demo.build"],
    reservedEndings: { interrupted: { ok: false, meaning: "The page went away before the journey ended." } },
    wire: {
      journeys: { rootOp: "journey.{journey}", rootName: "journey.{journey}", endingKey: "journey.outcome", stepOp: "{journey}.{step}", stepName: "{step}" },
      failures: { via: "event-or-metric", kindKey: "failure.kind", reasonKey: "failure.reason", metric: "failure" },
      metrics: { via: "tracemetrics" },
      logs: { via: "body-prefix" },
      testTag: null,
      userKey: null,
    },
    journeys: {
      open: {
        meaning: "The app opens and shows its first screen.",
        steps: ["boot", "first-paint"],
        stepPatterns: ["round.{n}"],
        endings: {
          stalled: { ok: false, meaning: "The first screen did not show in time." },
          shown: { ok: true, meaning: "The first screen showed." },
        },
      },
    },
    failures: {
      "sync-lost": { meaning: "The clock lost its sync.", reasons: [], expected: { when: "never" }, actionable: { when: "always" } },
      "load-failed": {
        meaning: "A screen could not load.",
        reasons: ["offline", "timeout"],
        expected: { when: "reason-in", reasons: ["offline"] },
        actionable: { when: "not-expected" },
      },
      "permission-refused": {
        meaning: "The player or the device refused a permission.",
        reasons: ["camera.denied", "camera.busy"],
        openReasons: true,
        expected: { when: "last-segment-in", separator: ".", reasons: ["denied"] },
        actionable: { when: "reason-not-in", reasons: ["camera.busy"] },
      },
    },
    metrics: {
      "demo.load_ms": { distribution: { unit: "millisecond", attrs: ["demo.where"], meaning: "Time to load a screen." } },
      "demo.probe": {
        distribution: { unit: "millisecond", attrs: [], meaning: "Latency of a probe." },
        counter: { unit: null, attrs: [], meaning: "One per failed probe." },
      },
    },
    spans: { "demo.receipt": { op: "network.receipt", attrs: ["demo.where"], meaning: "One relay receipt, outside any journey." } },
    logs: { "demo.saved": { attrs: ["demo.bytes"], meaning: "A save finished." } },
    markers: { "load-done": { tag: "demo", text: "load done stage=complete", meaning: "The load reached its last stage." } },
    screenText: { "retry-button": { text: "Try again", meaning: "The button a failed load shows." } },
    gaps: [
      { id: "gap:retry-button-no-bot", kind: "no-bot", entry: "text:retry-button", cells: ["exercised"], reason: "No bot fails a load on purpose." },
      { id: "gap:open-no-machine", kind: "no-machine", entry: "journey:open", cells: ["reached"], reason: "No machine models the open journey yet.", issue: "#12" },
      { id: "gap:greet-failed-worker", kind: "policy-divergence", entry: "failure:greet-failed", cells: [], surface: "worker", reason: "The worker raises every greet-failed as an error." },
    ],
  },
  [GREETING],
)

const RENDERED = [
  "## Summary",
  "",
  "Product: `demo`. Surfaces: `app`.",
  "",
  "| Section | Entries |",
  "| :-- | :-- |",
  "| Journeys | 2 |",
  "| Reserved endings | 1 |",
  "| Failure kinds | 4 |",
  "| Metrics | 3 |",
  "| Spans | 1 |",
  "| Logs records | 2 |",
  "| Markers | 1 |",
  "| Screen text | 1 |",
  "| Gaps | 3 |",
  "",
  "## Journeys",
  "",
  "### `greet`",
  "",
  "The player is asked to say hello.",
  "",
  "- Declared by: `@demo/greeting`",
  "- Steps, in order: `ask`, `answer`",
  "- Open endings: the code can also end it with endings not listed here",
  "",
  "| Ending | ok | Meaning |",
  "| :-- | :-- | :-- |",
  "| `said` | yes | The player said hello. |",
  "| `skipped` | no | The player closed the prompt. |",
  "",
  "### `open`",
  "",
  "The app opens and shows its first screen.",
  "",
  "- Declared by: `demo`",
  "- Steps, in order: `boot`, `first-paint`",
  "- Step patterns: `round.{n}`",
  "",
  "| Ending | ok | Meaning |",
  "| :-- | :-- | :-- |",
  "| `shown` | yes | The first screen showed. |",
  "| `stalled` | no | The first screen did not show in time. |",
  "",
  "## Reserved endings",
  "",
  "Any journey can also end with one of these. The runtime sets them, not a call in the product's code.",
  "",
  "| Ending | ok | Meaning |",
  "| :-- | :-- | :-- |",
  "| `interrupted` | no | The page went away before the journey ended. |",
  "",
  "## Failure kinds",
  "",
  "Each rule is decided by the failure's reason. Known reasons are those the code is known to send; open means other reasons occur too.",
  "",
  "| Kind | Expected | Actionable | Known reasons | Meaning | Declared by |",
  "| :-- | :-- | :-- | :-- | :-- | :-- |",
  "| `greet-failed` | always | never | any (open) | The greeting could not be sent. | `@demo/greeting` |",
  "| `load-failed` | when the reason is one of `offline` | whenever it is not expected | `offline`, `timeout` | A screen could not load. | `demo` |",
  "| `permission-refused` | when the reason's text after its last `.`, or the whole reason without one, is one of `denied` | when the reason is not one of `camera.busy` | `camera.denied`, `camera.busy`, and others (open) | The player or the device refused a permission. | `demo` |",
  "| `sync-lost` | never | always | none | The clock lost its sync. | `demo` |",
  "",
  "## Metrics",
  "",
  "Declared metric names: 3, sent as 4 name and kind pairs. The metrics catalogue lists each with its unit, attributes and meaning; this catalogue does not.",
  "",
  "## Spans",
  "",
  "Spans that are neither a journey nor a step.",
  "",
  "| Span | Op | Attributes | Meaning | Declared by |",
  "| :-- | :-- | :-- | :-- | :-- |",
  "| `demo.receipt` | `network.receipt` | `demo.where` | One relay receipt, outside any journey. | `demo` |",
  "",
  "## Logs records",
  "",
  "| Record | Attributes | Meaning | Declared by |",
  "| :-- | :-- | :-- | :-- |",
  "| `demo.saved` | `demo.bytes` | A save finished. | `demo` |",
  "| `greet.sent` | `greet.where` | A greeting went out. | `@demo/greeting` |",
  "",
  "## Markers",
  "",
  "A marker is a local log line that a bot reads, by its tag and its text.",
  "",
  "| Marker | Tag | Text | Meaning | Declared by |",
  "| :-- | :-- | :-- | :-- | :-- |",
  "| `load-done` | `demo` | `load done stage=complete` | The load reached its last stage. | `demo` |",
  "",
  "## Screen text",
  "",
  "Text a player sees that a bot waits for or forbids.",
  "",
  "| Entry | Text | Meaning | Declared by |",
  "| :-- | :-- | :-- | :-- |",
  "| `retry-button` | `Try again` | The button a failed load shows. | `demo` |",
  "",
  "## Gaps",
  "",
  "A gap is a known shortfall the contract declares on purpose: its kind, the entry and coverage cells it explains, and why.",
  "",
  "| Gap | Kind | Entry | Cells | Surface | Reason | Issue |",
  "| :-- | :-- | :-- | :-- | :-- | :-- | :-- |",
  "| `gap:greet-failed-worker` | `policy-divergence` | `failure:greet-failed` | | `worker` | The worker raises every greet-failed as an error. | |",
  "| `gap:open-no-machine` | `no-machine` | `journey:open` | `reached` | | No machine models the open journey yet. | #12 |",
  "| `gap:retry-button-no-bot` | `no-bot` | `text:retry-button` | `exercised` | | No bot fails a load on purpose. | |",
  "",
].join("\n")

const SECTION_HEADINGS = ["## Summary", "## Journeys", "## Reserved endings", "## Failure kinds", "## Metrics", "## Spans", "## Logs records", "## Markers", "## Screen text", "## Gaps"]

const headings = (doc: string): string[] => doc.split("\n").filter((line) => line.startsWith("## "))

// A plain ProductContract with nothing declared; a test spreads in what it needs.
const plain = (parts: Partial<ProductContract>): ProductContract => ({
  version: 1,
  product: "solo",
  surfaces: [],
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
  metrics: {},
  spans: {},
  logs: {},
  markers: {},
  screenText: {},
  ...parts,
})

const EMPTY_RENDERED = [
  "## Summary",
  "",
  "Product: `solo`. Surfaces: none.",
  "",
  "| Section | Entries |",
  "| :-- | :-- |",
  "| Journeys | 0 |",
  "| Reserved endings | 0 |",
  "| Failure kinds | 0 |",
  "| Metrics | 0 |",
  "| Spans | 0 |",
  "| Logs records | 0 |",
  "| Markers | 0 |",
  "| Screen text | 0 |",
  "| Gaps | 0 |",
  ...SECTION_HEADINGS.slice(1).flatMap((heading) => ["", heading, "", "None declared."]),
  "",
].join("\n")

/** The same record with its keys in the opposite order. */
const reversed = <T>(record: Readonly<Record<string, T>>): Record<string, T> => Object.fromEntries(Object.entries(record).reverse())

describe("renderContractCatalogue", () => {
  it("renders an invented composed contract byte for byte, ending with one newline", () => {
    const doc = renderContractCatalogue(DEMO)
    expect(doc).toBe(RENDERED)
    expect(doc.endsWith("|\n") && !doc.endsWith("\n\n")).toBe(true)
  })

  it("writes every section, in order, even when the contract declares nothing", () => {
    expect(headings(renderContractCatalogue(DEMO))).toEqual(SECTION_HEADINGS)
    expect(renderContractCatalogue(plain({}))).toBe(EMPTY_RENDERED)
  })

  it("shows the fragment that declared an entry, the product's name for its own, and says when origin lacks one", () => {
    const doc = renderContractCatalogue(DEMO).split("\n")
    expect(doc).toContain("- Declared by: `@demo/greeting`")
    expect(doc).toContain("| `greet-failed` | always | never | any (open) | The greeting could not be sent. | `@demo/greeting` |")
    expect(doc).toContain("| `greet.sent` | `greet.where` | A greeting went out. | `@demo/greeting` |")
    expect(doc).toContain("| `demo.saved` | `demo.bytes` | A save finished. | `demo` |")
    const unrecorded = plain({ journeys: { solo: { meaning: "Alone.", steps: [], endings: { done: { ok: true, meaning: "Done." } } } } })
    const lines = renderContractCatalogue(unrecorded).split("\n")
    expect(lines).toContain("- Declared by: not recorded")
    expect(lines).toContain("- Steps, in order: none")
  })

  it("does not depend on the order the contract declares its entries in", () => {
    const base: ProductContract = DEMO
    const shuffled: ProductContract = {
      ...base,
      journeys: Object.fromEntries(Object.entries(reversed(base.journeys)).map(([name, journey]) => [name, { ...journey, endings: reversed(journey.endings) }])),
      failures: reversed(base.failures),
      spans: reversed(base.spans),
      logs: reversed(base.logs),
      markers: reversed(base.markers),
      screenText: reversed(base.screenText),
      gaps: [...base.gaps].reverse(),
    }
    expect(renderContractCatalogue(shuffled)).toBe(RENDERED)
  })

  it("writes a pipe in a table cell as \\|, and keeps backticks and edge spaces inside a code span", () => {
    const doc = renderContractCatalogue(
      plain({
        origin: { "marker:tick": "product" },
        markers: { tick: { tag: "rtc", text: "`ready` | set", meaning: "Either p50 | p95." } },
        screenText: { padded: { text: " OK ", meaning: "Spaces kept." } },
      }),
    ).split("\n")
    expect(doc).toContain("| `tick` | `rtc` | `` `ready` \\| set `` | Either p50 \\| p95. | `solo` |")
    expect(doc).toContain("| `padded` | `  OK  ` | Spaces kept. | not recorded |")
  })

  it("throws, naming every written text or name that holds a line break", () => {
    const broken = plain({
      journeys: { open: { meaning: "First.\nSecond.", steps: [], endings: { "shown\n": { ok: true, meaning: "Shown." } } } },
      gaps: [{ id: "gap:open-no-bot", kind: "no-bot", entry: "journey:open", cells: [], reason: "One\r\ntwo." }],
    })
    expect(() => renderContractCatalogue(broken)).toThrow(
      [
        "renderContractCatalogue: 3 problem(s):",
        "- journeys.open.meaning holds a line break, and every catalogue text is one line",
        '- journeys.open.endings has a name with a line break, "shown\\n"',
        "- gaps[0].reason holds a line break, and every catalogue text is one line",
      ].join("\n"),
    )
  })

  it("is exported from the ./docs entry", () => {
    expect(fromDocsEntry).toBe(renderContractCatalogue)
  })
})

describe("describeRule", () => {
  it("says every rule kind in words", () => {
    const cases: Array<readonly [ActionableRule, string]> = [
      [{ when: "always" }, "always"],
      [{ when: "never" }, "never"],
      [{ when: "not-expected" }, "whenever it is not expected"],
      [{ when: "reason-in", reasons: ["denied", "busy"] }, "when the reason is one of `denied`, `busy`"],
      [{ when: "reason-in", reasons: [] }, "never (the rule lists no reason)"],
      [{ when: "reason-not-in", reasons: ["denied", "timeout"] }, "when the reason is not one of `denied`, `timeout`"],
      [{ when: "reason-not-in", reasons: [] }, "always (the rule lists no reason)"],
      [{ when: "last-segment-in", separator: ".", reasons: ["denied"] }, "when the reason's text after its last `.`, or the whole reason without one, is one of `denied`"],
      [{ when: "last-segment-in", separator: ".", reasons: [] }, "never (the rule lists no reason)"],
    ]
    for (const [rule, words] of cases) expect(describeRule(rule)).toBe(words)
  })
})
