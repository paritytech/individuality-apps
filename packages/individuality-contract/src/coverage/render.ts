// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * The coverage report as markdown, for a CI job summary and for the file kept
 * next to coverage.json. The layout: the title and the inputs, the headline,
 * one table per section (ending, step, span, failure, metric, log, marker,
 * text; the endings split by journey, each journey's own guards under its
 * table), the names the contract does not declare, and the stale gaps. A cell
 * reads yes, no, gap: <reason>, failing, unknown, or — when it does not apply.
 * The evidence behind a cell is left out: the HTML page shows it. A pure
 * function of the file, so the same file always gives the same bytes.
 */
import { parseEntryId } from "../ids"
import type { CoverageCell } from "../types"
import type { CellState, CoverageFile, CoverageRow } from "./types"

type RowSection = CoverageRow["section"]
type JourneyGuard = CoverageFile["journeyGuards"][number]

/** The sections in report order. */
const SECTION_ORDER = ["ending", "step", "span", "failure", "metric", "log", "marker", "text"] as const satisfies readonly RowSection[]

const SECTION_TITLES: Readonly<Record<RowSection, string>> = {
  ending: "Endings",
  step: "Steps",
  span: "Spans",
  failure: "Failures",
  metric: "Metrics",
  log: "Logs",
  marker: "Markers",
  text: "Screen text",
}

/** The three cells in column order, with their names. */
const CELLS: ReadonlyArray<readonly [CoverageCell, string]> = [
  ["reached", "Reached"],
  ["exercised", "Exercised"],
  ["seen", "Seen"],
]

const ROW_HEADER = ["Entry", "Origin", ...CELLS.map(([, title]) => title)]
const UNKNOWN_HEADER = ["Source", "Section", "Name", "Detail", "Expected"]
const STALE_HEADER = ["Gap", "Why"]

/** What an empty list or section says. */
const NONE = "None."

/** Free text as markdown: a character markdown or HTML would read is escaped and a line break
 *  becomes a space, so a reason, or a name Sentry reported, cannot open a tag, a comment, a link
 *  or a new table cell. */
const plain = (value: string): string =>
  value
    .replaceAll("\\", "\\\\")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll("|", "\\|")
    .replaceAll("[", "\\[")
    .replaceAll("]", "\\]")
    .replaceAll("`", "\\`")
    .replaceAll("*", "\\*")
    .replaceAll("_", "\\_")
    .replaceAll(/\r\n?|\n/g, " ")

/** A name or an id in a code span. Text a code span cannot hold as it is (empty, a backtick, a
 *  pipe, a line break, or a space at either end) is written as escaped free text instead. */
const code = (value: string): string =>
  value === "" || /[`|\r\n]/.test(value) || value.startsWith(" ") || value.endsWith(" ") ? plain(value) : `\`${value}\``

/** One table row; an empty cell is one space, as in the package's other tables. */
const tableRow = (cells: readonly string[]): string => `|${cells.map((cell) => (cell === "" ? " " : ` ${cell} `)).join("|")}|`

const table = (header: readonly string[], rows: ReadonlyArray<readonly string[]>): string =>
  [tableRow(header), tableRow(header.map(() => ":--")), ...rows.map(tableRow)].join("\n")

/** "1 report", "2 reports". */
const count = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`

/** A share from 0 to 1 as a percentage with one decimal: 0.357 gives "35.7%". */
const percent = (share: number): string => `${(Math.round(share * 1000) / 10).toFixed(1)}%`

/** A cell's text. Only a gap carries words of its own: its reason. */
function cellText(state: CellState): string {
  const { value } = state
  switch (value) {
    case "yes":
    case "no":
    case "failing":
    case "unknown":
      return value
    case "gap":
      return state.gap !== undefined && state.gap.reason !== "" ? `gap: ${plain(state.gap.reason)}` : "gap"
    case "n/a":
      return "—"
    default:
      throw new Error(`renderCoverageMarkdown: unknown cell value ${JSON.stringify(value satisfies never)}`)
  }
}

const rowCells = (row: CoverageRow): string[] => [code(row.id), plain(row.origin), ...CELLS.map(([cell]) => cellText(row.cells[cell]))]

/** One input: what it read, or "unavailable"; then its reason, if it gave one. */
function inputPart(label: string, ok: boolean, read: string, reason: string | undefined): string {
  return `${label}: ${ok ? read : "unavailable"}${reason !== undefined && reason !== "" ? ` (${plain(reason)})` : ""}`
}

function inputsLine(inputs: CoverageFile["inputs"]): string {
  const { machines, exercised, botRows, seen } = inputs
  const run = exercised.source === null ? "no run" : `run ${plain(exercised.source.runId)} attempt ${exercised.source.attempt}`
  const stale = exercised.staleResults > 0 ? `, ${count(exercised.staleResults, "stale result", "stale results")}` : ""
  const environments = seen.environments.length > 0 ? seen.environments.map((name) => plain(name)).join(", ") : "no environment"
  return [
    inputPart("machines", machines.ok, count(machines.reports.length, "report", "reports"), machines.reason),
    inputPart("exercised", exercised.ok, `${run}${stale}`, exercised.reason),
    inputPart("bot rows", botRows.ok, "read", botRows.reason),
    inputPart("seen", seen.ok, `${plain(seen.window)} in ${environments}`, seen.reason),
  ].join("; ")
}

/** The journey of an ending row, read from its id. */
function journeyOf(row: CoverageRow): string {
  const parsed = parseEntryId(row.id)
  if (parsed?.section !== "ending") throw new Error(`renderCoverageMarkdown: ${JSON.stringify(row.id)} is in the ending section but is not an ending id`)
  return parsed.journey
}

function append<T>(map: Map<string, T[]>, key: string, item: T): void {
  const list = map.get(key)
  if (list === undefined) map.set(key, [item])
  else list.push(item)
}

/** The endings, one table per journey in the order the rows name them, each followed by its
 *  journey-level guards. A journey that has guards but no ending row comes after the others. */
function endingBlocks(file: CoverageFile): string[] {
  const rowsOf = new Map<string, CoverageRow[]>()
  for (const row of file.rows) if (row.section === "ending") append(rowsOf, journeyOf(row), row)
  const guardsOf = new Map<string, JourneyGuard[]>()
  for (const guard of file.journeyGuards) append(guardsOf, guard.journey, guard)
  const journeys = [...new Set([...rowsOf.keys(), ...guardsOf.keys()])]
  if (journeys.length === 0) return [NONE]
  const blocks: string[] = []
  for (const journey of journeys) {
    const rows = rowsOf.get(journey) ?? []
    const guards = guardsOf.get(journey) ?? []
    blocks.push(`### Journey ${code(journey)}`, rows.length > 0 ? table(ROW_HEADER, rows.map(rowCells)) : "No ending rows.")
    if (guards.length > 0) {
      blocks.push(
        "Journey-level guards (they set no cell):",
        guards.map((guard) => `- ${code(guard.guardId)} (${plain(guard.polarity)}): ${plain(guard.status)}`).join("\n"),
      )
    }
  }
  return blocks
}

/** The coverage report as markdown. Throws on a file whose version is not 1, a cell value it
 *  does not know, or an ending row whose id is not an ending id. Output ends with one newline. */
export function renderCoverageMarkdown(file: CoverageFile): string {
  if (file.version !== 1) throw new Error(`renderCoverageMarkdown: coverage file version ${JSON.stringify(file.version)} is not 1`)
  const { headline } = file
  const blocks: string[] = [
    `# Contract coverage: ${plain(file.product)}`,
    [`- Generated: ${plain(file.generatedAt)}`, `- Contract digest: ${code(file.contractDigest)}`, `- Inputs: ${inputsLine(file.inputs)}`].join("\n"),
    "## Headline",
    `Complete: ${headline.complete} of ${headline.rows} (${percent(headline.share)}). Complete or gapped: ${headline.completeOrGapped}.`,
    CELLS.map(([cell, title]) => `- ${title} ${headline.byCell[cell].yes}/${headline.byCell[cell].applicable}`).join("\n"),
  ]
  for (const section of SECTION_ORDER) {
    blocks.push(`## ${SECTION_TITLES[section]}`)
    if (section === "ending") {
      blocks.push(...endingBlocks(file))
      continue
    }
    const rows = file.rows.filter((row) => row.section === section)
    blocks.push(rows.length > 0 ? table(ROW_HEADER, rows.map(rowCells)) : NONE)
  }
  blocks.push(
    "## Not in the contract",
    file.unknownKeys.length > 0
      ? table(
          UNKNOWN_HEADER,
          file.unknownKeys.map((key) => [plain(key.source), plain(key.section), code(key.name), plain(key.detail), key.expected === true ? "yes" : "no"]),
        )
      : NONE,
    "## Stale gaps",
    file.staleGaps.length > 0 ? table(STALE_HEADER, file.staleGaps.map((stale) => [code(stale.gap), plain(stale.why)])) : NONE,
  )
  return `${blocks.join("\n\n")}\n`
}
