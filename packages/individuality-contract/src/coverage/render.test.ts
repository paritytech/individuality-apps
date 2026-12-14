// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it } from "vitest"
import type { CoverageCell } from "../types"
import { renderCoverageMarkdown as fromEntry } from "./index"
import { renderCoverageMarkdown } from "./render"
import type { CellState, CellValue, CoverageFile, CoverageRow } from "./types"

/** fixtures/coverage.md is this line, then renderCoverageMarkdown(fixtures/coverage.json). */
const BANNER = "<!-- An invented example: renderCoverageMarkdown(coverage.json), pinned by render.test.ts. No real product, run or Sentry data. -->"

const fixture = (name: string): string => readFileSync(resolve(import.meta.dirname, "fixtures", name), "utf8")
const FIXTURE = JSON.parse(fixture("coverage.json")) as CoverageFile

/** Every key of CoverageFile and CoverageRow. If either type gains or loses a key, this stops
 *  compiling: change the fixture with it. */
const FILE_KEYS = {
  version: true,
  product: true,
  generatedAt: true,
  contractDigest: true,
  inputs: true,
  headline: true,
  rows: true,
  unknownKeys: true,
  journeyGuards: true,
  staleGaps: true,
} satisfies Record<keyof CoverageFile, true>
const ROW_KEYS = { id: true, section: true, origin: true, cells: true, complete: true } satisfies Record<keyof CoverageRow, true>

const CELLS: readonly CoverageCell[] = ["reached", "exercised", "seen"]
const TABLE_HEAD = "| Entry | Origin | Reached | Exercised | Seen |\n| :-- | :-- | :-- | :-- | :-- |"

const state = (value: CellValue, gap?: CellState["gap"]): CellState =>
  gap === undefined ? { value, evidence: `evidence for ${value}` } : { value, evidence: `evidence for ${value}`, gap }

/** A row whose cells read n/a, no, no unless given. */
const row = (id: CoverageRow["id"], section: CoverageRow["section"], cells: Partial<Record<CoverageCell, CellState>> = {}): CoverageRow => ({
  id,
  section,
  origin: "product",
  cells: { reached: state("n/a"), exercised: state("no"), seen: state("no"), ...cells },
  complete: false,
})

/** A file with every input read and no rows; a test patches what it looks at. */
const file = (patch: Partial<CoverageFile> = {}): CoverageFile => ({
  version: 1,
  product: "sample",
  generatedAt: "2026-01-02T03:04:05.000Z",
  contractDigest: "0123abcd",
  inputs: {
    machines: { ok: true, reports: ["a.json", "b.json"] },
    exercised: { ok: true, source: { runId: "42", attempt: 1 }, staleResults: 0 },
    botRows: { ok: true },
    seen: { ok: true, window: "14d", environments: ["production"] },
  },
  headline: {
    rows: 0,
    complete: 0,
    share: 0,
    completeOrGapped: 0,
    byCell: { reached: { yes: 0, applicable: 0 }, exercised: { yes: 0, applicable: 0 }, seen: { yes: 0, applicable: 0 } },
  },
  rows: [],
  unknownKeys: [],
  journeyGuards: [],
  staleGaps: [],
  ...patch,
})

const lines = (markdown: string): string[] => markdown.split("\n")

/** The table line of one entry. */
const rowLine = (markdown: string, id: string): string | undefined => lines(markdown).find((line) => line.startsWith(`| \`${id}\` |`))

describe("renderCoverageMarkdown: the committed example", () => {
  it("renders fixtures/coverage.md byte for byte", () => {
    const expected = fixture("coverage.md")
    expect(expected.startsWith(`${BANNER}\n`)).toBe(true)
    expect(renderCoverageMarkdown(FIXTURE)).toBe(expected.slice(BANNER.length + 1))
  })

  it("the example has exactly the keys of CoverageFile and CoverageRow", () => {
    expect(Object.keys(FIXTURE).sort()).toEqual(Object.keys(FILE_KEYS).sort())
    for (const entry of FIXTURE.rows) expect(Object.keys(entry).sort()).toEqual(Object.keys(ROW_KEYS).sort())
  })

  it("the example shows every cell value, guard status and polarity, both kinds of unknown key, a stale gap and an empty section", () => {
    const values = FIXTURE.rows.flatMap((entry) => CELLS.map((cell) => entry.cells[cell].value))
    expect([...new Set(values)].sort()).toEqual(["failing", "gap", "n/a", "no", "unknown", "yes"])
    expect([...new Set(FIXTURE.journeyGuards.map((guard) => guard.status))].sort()).toEqual(["fail", "not-evaluated", "pass", "pending"])
    expect([...new Set(FIXTURE.journeyGuards.map((guard) => guard.polarity))].sort()).toEqual(["negative", "positive"])
    expect(FIXTURE.unknownKeys.map((key) => key.expected === true)).toContain(true)
    expect(FIXTURE.unknownKeys.map((key) => key.expected === true)).toContain(false)
    expect(FIXTURE.staleGaps.length).toBeGreaterThan(0)
    expect(FIXTURE.rows.filter((entry) => entry.section === "span")).toEqual([])
  })

  it("the example's headline agrees with its rows (n/a cells do not apply)", () => {
    const applicable = (entry: CoverageRow): CoverageCell[] => CELLS.filter((cell) => entry.cells[cell].value !== "n/a")
    const isComplete = (entry: CoverageRow): boolean => applicable(entry).every((cell) => entry.cells[cell].value === "yes")
    const complete = FIXTURE.rows.filter(isComplete).length
    expect(FIXTURE.rows.map((entry) => entry.complete)).toEqual(FIXTURE.rows.map(isComplete))
    expect(FIXTURE.headline.rows).toBe(FIXTURE.rows.length)
    expect(FIXTURE.headline.complete).toBe(complete)
    expect(FIXTURE.headline.share).toBe(Math.round((complete / FIXTURE.rows.length) * 1000) / 1000)
    expect(FIXTURE.headline.completeOrGapped).toBe(
      FIXTURE.rows.filter((entry) => applicable(entry).every((cell) => entry.cells[cell].value === "yes" || entry.cells[cell].value === "gap")).length,
    )
    for (const cell of CELLS) {
      const rows = FIXTURE.rows.filter((entry) => entry.cells[cell].value !== "n/a")
      expect(FIXTURE.headline.byCell[cell]).toEqual({ yes: rows.filter((entry) => entry.cells[cell].value === "yes").length, applicable: rows.length })
    }
  })

  it("leaves the evidence out: other evidence gives the same bytes", () => {
    const other = JSON.parse(JSON.stringify(FIXTURE)) as CoverageFile
    for (const entry of other.rows) for (const cell of CELLS) entry.cells[cell].evidence = "EVIDENCE-MUST-NOT-SHOW"
    const text = renderCoverageMarkdown(other)
    expect(text).toBe(renderCoverageMarkdown(FIXTURE))
    expect(text).not.toContain("EVIDENCE-MUST-NOT-SHOW")
  })

  it("does not change the file and gives the same text twice", () => {
    const before = JSON.stringify(FIXTURE)
    const first = renderCoverageMarkdown(FIXTURE)
    expect(renderCoverageMarkdown(FIXTURE)).toBe(first)
    expect(JSON.stringify(FIXTURE)).toBe(before)
  })

  it("ends with one newline and has no carriage return, trailing space or double blank line", () => {
    const text = renderCoverageMarkdown(FIXTURE)
    expect(text.endsWith("\n")).toBe(true)
    expect(text.endsWith("\n\n")).toBe(false)
    expect(text).not.toMatch(/\r/)
    expect(text).not.toMatch(/[ \t]$/m)
    expect(text).not.toContain("\n\n\n")
  })
})

describe("renderCoverageMarkdown: layout", () => {
  it("lists the eight sections in order, then the names not in the contract and the stale gaps; an empty one says None.", () => {
    const text = renderCoverageMarkdown(file())
    const headings = lines(text).filter((line) => line.startsWith("## "))
    expect(headings).toEqual([
      "## Headline",
      "## Endings",
      "## Steps",
      "## Spans",
      "## Failures",
      "## Metrics",
      "## Logs",
      "## Markers",
      "## Screen text",
      "## Not in the contract",
      "## Stale gaps",
    ])
    for (const heading of headings.slice(1)) expect(text).toContain(`${heading}\n\nNone.\n`)
  })

  it("writes the title, the generated time, the digest and the headline", () => {
    const text = renderCoverageMarkdown(
      file({
        headline: {
          rows: 3,
          complete: 2,
          share: 0.667,
          completeOrGapped: 3,
          byCell: { reached: { yes: 1, applicable: 2 }, exercised: { yes: 3, applicable: 3 }, seen: { yes: 2, applicable: 3 } },
        },
      }),
    )
    expect(text.startsWith("# Contract coverage: sample\n\n- Generated: 2026-01-02T03:04:05.000Z\n- Contract digest: `0123abcd`\n- Inputs: ")).toBe(true)
    expect(text).toContain("## Headline\n\nComplete: 2 of 3 (66.7%). Complete or gapped: 3.\n\n- Reached 1/2\n- Exercised 3/3\n- Seen 2/3\n\n## Endings")
  })

  it.each([
    { share: 0, shown: "0.0%" },
    { share: 0.005, shown: "0.5%" },
    { share: 0.357, shown: "35.7%" },
    { share: 0.5, shown: "50.0%" },
    { share: 1, shown: "100.0%" },
  ])("shows a share of $share as $shown", ({ share, shown }) => {
    const text = renderCoverageMarkdown(file({ headline: { ...file().headline, share } }))
    expect(text).toContain(`Complete: 0 of 0 (${shown}). Complete or gapped: 0.`)
  })

  it("puts each row in its section's table, in the file's order", () => {
    const text = renderCoverageMarkdown(file({ rows: [row("metric:gauge/b.level", "metric"), row("log:x.done", "log"), row("metric:counter/a.count", "metric")] }))
    expect(text).toContain(
      [
        "## Metrics",
        "",
        TABLE_HEAD,
        "| `metric:gauge/b.level` | product | — | no | no |",
        "| `metric:counter/a.count` | product | — | no | no |",
        "",
        "## Logs",
        "",
        TABLE_HEAD,
        "| `log:x.done` | product | — | no | no |",
        "",
        "## Markers",
      ].join("\n"),
    )
  })
})

describe("renderCoverageMarkdown: cells", () => {
  it.each([
    { name: "yes", cell: state("yes"), shown: "yes" },
    { name: "no", cell: state("no"), shown: "no" },
    { name: "failing", cell: state("failing"), shown: "failing" },
    { name: "unknown", cell: state("unknown"), shown: "unknown" },
    { name: "n/a", cell: state("n/a"), shown: "—" },
    { name: "a gap, with its reason", cell: state("gap", { id: "gap:x", reason: "no bot opens it" }), shown: "gap: no bot opens it" },
    { name: "a gap with no gap record", cell: state("gap"), shown: "gap" },
    { name: "a gap with an empty reason", cell: state("gap", { id: "gap:x", reason: "" }), shown: "gap" },
    { name: "a yes that a stale gap also names", cell: state("yes", { id: "gap:x", reason: "stale" }), shown: "yes" },
  ])("$name reads $shown", ({ cell, shown }) => {
    const text = renderCoverageMarkdown(file({ rows: [row("span:net.probe", "span", { seen: cell })] }))
    expect(rowLine(text, "span:net.probe")).toBe(`| \`span:net.probe\` | product | — | no | ${shown} |`)
  })

  it("throws on a cell value it does not know", () => {
    const odd = row("span:net.probe", "span", { seen: { value: "maybe" as CellValue, evidence: "" } })
    expect(() => renderCoverageMarkdown(file({ rows: [odd] }))).toThrow(/unknown cell value "maybe"/)
  })
})

describe("renderCoverageMarkdown: endings and journey-level guards", () => {
  it("gives each journey its own ending table, with its guards under it", () => {
    const text = renderCoverageMarkdown(
      file({
        rows: [row("ending:a/done", "ending"), row("ending:b/done", "ending")],
        journeyGuards: [
          { journey: "a", guardId: "p#g1", polarity: "positive", status: "pass" },
          { journey: "a", guardId: "p#g2", polarity: "negative", status: "pending" },
        ],
      }),
    )
    expect(text).toContain(
      [
        "## Endings",
        "",
        "### Journey `a`",
        "",
        TABLE_HEAD,
        "| `ending:a/done` | product | — | no | no |",
        "",
        "Journey-level guards (they set no cell):",
        "",
        "- `p#g1` (positive): pass",
        "- `p#g2` (negative): pending",
        "",
        "### Journey `b`",
        "",
        TABLE_HEAD,
        "| `ending:b/done` | product | — | no | no |",
        "",
        "## Steps",
      ].join("\n"),
    )
  })

  it("gives a journey that has guards but no ending row a block of its own, after the others", () => {
    const text = renderCoverageMarkdown(
      file({ rows: [row("ending:a/done", "ending")], journeyGuards: [{ journey: "z", guardId: "p#g3", polarity: "positive", status: "fail" }] }),
    )
    expect(text).toContain(
      "| `ending:a/done` | product | — | no | no |\n\n### Journey `z`\n\nNo ending rows.\n\nJourney-level guards (they set no cell):\n\n- `p#g3` (positive): fail\n\n## Steps",
    )
  })

  it("throws on a row in the ending section whose id is not an ending", () => {
    expect(() => renderCoverageMarkdown(file({ rows: [row("step:a/load", "ending")] }))).toThrow(/"step:a\/load" is in the ending section but is not an ending id/)
  })
})

describe("renderCoverageMarkdown: the inputs line", () => {
  const unread: CoverageFile["inputs"] = {
    machines: { ok: false, reports: [] },
    exercised: { ok: false, source: null, staleResults: 0 },
    botRows: { ok: false },
    seen: { ok: false, window: "14d", environments: [] },
  }
  it.each([
    { name: "every input read", inputs: file().inputs, shown: "machines: 2 reports; exercised: run 42 attempt 1; bot rows: read; seen: 14d in production" },
    {
      name: "one report, one stale result, two environments",
      inputs: {
        ...file().inputs,
        machines: { ok: true, reports: ["a.json"] },
        exercised: { ok: true, source: { runId: "42", attempt: 3 }, staleResults: 1 },
        seen: { ok: true, window: "7d", environments: ["production", "staging"] },
      },
      shown: "machines: 1 report; exercised: run 42 attempt 3, 1 stale result; bot rows: read; seen: 7d in production, staging",
    },
    {
      name: "read with no run and no environment",
      inputs: { ...file().inputs, exercised: { ok: true, source: null, staleResults: 2 }, seen: { ok: true, window: "14d", environments: [] } },
      shown: "machines: 2 reports; exercised: no run, 2 stale results; bot rows: read; seen: 14d in no environment",
    },
    {
      name: "nothing read, each with its reason",
      inputs: {
        machines: { ...unread.machines, reason: "no machine report" },
        exercised: { ...unread.exercised, reason: "no nightly run" },
        botRows: { ...unread.botRows, reason: "telemetry was off" },
        seen: { ...unread.seen, reason: "no production environments configured" },
      },
      shown:
        "machines: unavailable (no machine report); exercised: unavailable (no nightly run); bot rows: unavailable (telemetry was off); seen: unavailable (no production environments configured)",
    },
    { name: "nothing read, no reasons", inputs: unread, shown: "machines: unavailable; exercised: unavailable; bot rows: unavailable; seen: unavailable" },
    {
      name: "a reason on an input that was read",
      inputs: { ...file().inputs, botRows: { ok: true, reason: "2 rows dropped" } },
      shown: "machines: 2 reports; exercised: run 42 attempt 1; bot rows: read (2 rows dropped); seen: 14d in production",
    },
  ])("$name", ({ inputs, shown }) => {
    expect(lines(renderCoverageMarkdown(file({ inputs })))).toContain(`- Inputs: ${shown}`)
  })
})

describe("renderCoverageMarkdown: escaping", () => {
  it("keeps a reason with markdown, HTML and a line break in its cell, on one line", () => {
    const reason = "a | b <!-- c --> *d* _e_ [f](g) `h`\nnext \\ end"
    const text = renderCoverageMarkdown(file({ rows: [row("span:net.probe", "span", { seen: state("gap", { id: "gap:x", reason }) })] }))
    expect(rowLine(text, "span:net.probe")).toBe(
      "| `span:net.probe` | product | — | no | gap: a \\| b &lt;!-- c --&gt; \\*d\\* \\_e\\_ \\[f\\](g) \\`h\\` next \\\\ end |",
    )
  })

  it("writes a name that a code span cannot hold as escaped text", () => {
    const text = renderCoverageMarkdown(
      file({
        unknownKeys: [
          { source: "seen", section: "metric", name: "a`b", detail: "x" },
          { source: "seen", section: "metric", name: "a|b", detail: "x" },
          { source: "seen", section: "metric", name: "<b>", detail: "x" },
        ],
      }),
    )
    expect(lines(text)).toContain("| seen | metric | a\\`b | x | no |")
    expect(lines(text)).toContain("| seen | metric | a\\|b | x | no |")
    expect(lines(text)).toContain("| seen | metric | `<b>` | x | no |")
  })

  it("escapes the product, an origin and a stale gap's reason", () => {
    const text = renderCoverageMarkdown(
      file({ product: "<x>", rows: [{ ...row("text:t", "text"), origin: "@scope/a_b" }], staleGaps: [{ gap: "gap:g", why: "it is *yes*" }] }),
    )
    expect(text.startsWith("# Contract coverage: &lt;x&gt;\n")).toBe(true)
    expect(rowLine(text, "text:t")).toBe("| `text:t` | @scope/a\\_b | — | no | no |")
    expect(lines(text)).toContain("| `gap:g` | it is \\*yes\\* |")
  })
})

describe("renderCoverageMarkdown: the file", () => {
  it("throws on a version other than 1", () => {
    expect(() => renderCoverageMarkdown({ ...file(), version: 2 } as unknown as CoverageFile)).toThrow(/version 2 is not 1/)
  })

  it("is exported from the ./coverage entry", () => {
    expect(fromEntry).toBe(renderCoverageMarkdown)
  })
})
