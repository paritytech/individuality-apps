// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * The metrics catalogue as markdown. renderMetricsDoc fills each
 * `{{metrics:<section-id>}}` line of a hand-kept template with one uniform
 * table; metricsDocProblems says which declared names the sections miss,
 * repeat or cannot render; parseMetricsDocTables reads such tables back,
 * today's hand-written ones included, so a transcription can be compared with
 * the contract. Pure functions on strings: the caller reads and writes the
 * files. A subpath of its own, because only a docs script and its tests need
 * it. renderContractCatalogue (catalogue.ts) writes the rest of the contract
 * (journeys, reserved endings, failure kinds, spans, Logs records, markers,
 * screen text and gaps) as a second catalogue.
 */
import { METRIC_KINDS, type MetricDecl, type MetricKind, type MetricKindDecl, type ProductContract } from "../types"

export { renderContractCatalogue } from "./catalogue"

/** Which declared metric names each doc section lists, in order. A name with two kinds
 *  (chain.health) is listed once and rendered as one row per kind. */
export type MetricsDocSections = Readonly<Record<string, readonly string[]>>

/** One parsed row of a markdown table whose header starts `| Name | Kind | Unit |`. A Name cell may
 *  hold several backticked names ("`rtc.in_fps`, `rtc.out_fps`"); each becomes its own row. */
export interface ParsedMetricRow {
  readonly name: string
  /** "attributes" is today's pseudo-row kind (e.g. docs/metrics.md:88); it names attribute keys, not metrics */
  readonly kind: MetricKind | "attributes"
  /** "" for a counter, as in today's doc */
  readonly unit: string
  readonly line: number
}

const PLACEHOLDER_OPEN = "{{metrics:"
const PLACEHOLDER = /^\{\{metrics:([A-Za-z0-9._-]+)\}\}$/
const COLUMNS = ["Name", "Kind", "Unit", "Attributes", "Meaning"] as const
const BACKTICKED = /`([^`]+)`/g
const DELIMITER_CELL = /^:?-+:?$/

const isMetricKind = (value: string): value is MetricKind => METRIC_KINDS.some((kind) => kind === value)

/** The kinds a name declares, in the order the declaration lists them. */
const kindsOf = (decl: MetricDecl): Array<readonly [MetricKind, MetricKindDecl]> => {
  const kinds: Array<readonly [MetricKind, MetricKindDecl]> = []
  for (const key of Object.keys(decl)) {
    if (!isMetricKind(key)) continue
    const kindDecl = decl[key]
    if (kindDecl !== undefined) kinds.push([key, kindDecl])
  }
  return kinds
}

const declOf = (contract: ProductContract, name: string): MetricDecl | undefined =>
  Object.hasOwn(contract.metrics, name) ? contract.metrics[name] : undefined

const code = (text: string): string => `\`${text}\``

/** A `|` inside a cell would end it; markdown tables write it `\|`. */
const escapeCell = (text: string): string => text.replaceAll("|", "\\|")

/** Today's row format: an empty cell is one space (docs/metrics.md:80). */
const tableRow = (cells: readonly string[]): string => `|${cells.map((cell) => (cell === "" ? " " : ` ${cell} `)).join("|")}|`

const hasSource = (kindDecl: MetricKindDecl): boolean => (kindDecl.source ?? "") !== ""

function metricsTable(contract: ProductContract, names: readonly string[]): string[] {
  const rows: Array<readonly [string, MetricKind, MetricKindDecl]> = []
  for (const name of names) {
    const decl = declOf(contract, name)
    if (decl === undefined) continue
    for (const [kind, kindDecl] of kindsOf(decl)) rows.push([name, kind, kindDecl])
  }
  const withSource = rows.some(([, , kindDecl]) => hasSource(kindDecl))
  const header: readonly string[] = withSource ? [...COLUMNS, "Source"] : COLUMNS
  return [
    tableRow(header),
    tableRow(header.map(() => ":--")),
    ...rows.map(([name, kind, kindDecl]) => {
      const cells = [code(name), kind, kindDecl.unit ?? "", kindDecl.attrs.map(code).join(", "), kindDecl.meaning]
      if (withSource) cells.push(kindDecl.source ?? "")
      return tableRow(cells.map(escapeCell))
    }),
  ]
}

/** Every declared metric name is in exactly one section; every listed name is declared.
 *  Also: every declared name has a kind, and no meaning, source or attribute holds a line break,
 *  since either would render a wrong table without an error. One sentence per problem. */
export function metricsDocProblems(contract: ProductContract, sections: MetricsDocSections): string[] {
  const problems: string[] = []
  const listedIn = new Map<string, string[]>()
  for (const [section, names] of Object.entries(sections)) {
    for (const name of names) {
      listedIn.set(name, [...(listedIn.get(name) ?? []), section])
      if (declOf(contract, name) === undefined) problems.push(`section ${section} lists metric ${name}, which the contract does not declare`)
    }
  }
  for (const [name, decl] of Object.entries(contract.metrics)) {
    const where = listedIn.get(name) ?? []
    if (where.length === 0) problems.push(`metric ${name} is declared but listed in no section`)
    if (where.length > 1) problems.push(`metric ${name} is listed ${where.length} times (sections ${where.join(", ")}); list it once`)
    const kinds = kindsOf(decl)
    if (kinds.length === 0) problems.push(`metric ${name} declares no kind, so it would render no row`)
    for (const [kind, kindDecl] of kinds) {
      const cells: Array<readonly [string, string]> = [["meaning", kindDecl.meaning], ["source", kindDecl.source ?? ""], ...kindDecl.attrs.map((attr) => ["attribute", attr] as const)]
      for (const [cell, text] of cells) {
        if (/[\r\n]/.test(text)) problems.push(`metric:${kind}/${name}: its ${cell} holds a line break, which would end the table row`)
      }
    }
  }
  return problems
}

/** `{{metrics:<section-id>}}` in the template is replaced by that section's table. Columns:
 *  Name | Kind | Unit | Attributes | Meaning, plus Source when any row of the section has one.
 *  Throws on a placeholder without a section, a section without a placeholder, or
 *  metricsDocProblems(). Output ends with exactly one newline.
 *
 *  A placeholder is a line of its own (any other line holding `{{metrics:` throws, as does a
 *  second placeholder for one section). A name's kinds render in the order its MetricDecl lists
 *  them; a counter's Unit cell is empty; each attribute is backticked and joined by ", "; the
 *  Source cell is MetricKindDecl.source verbatim. A `|` in a cell is written `\|`. CRLF in the
 *  template is read as LF. */
export function renderMetricsDoc(contract: ProductContract, template: string, sections: MetricsDocSections): string {
  const problems = metricsDocProblems(contract, sections)
  const used = new Set<string>()
  const out: string[] = []
  template
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .forEach((line, index) => {
      if (!line.includes(PLACEHOLDER_OPEN)) {
        out.push(line)
        return
      }
      const at = `template line ${index + 1}`
      const id = PLACEHOLDER.exec(line)?.[1]
      const names = id !== undefined && Object.hasOwn(sections, id) ? sections[id] : undefined
      if (id === undefined) problems.push(`${at}: a metrics placeholder must be alone on its line, as {{metrics:<section-id>}}`)
      else if (names === undefined) problems.push(`${at}: {{metrics:${id}}} has no section ${id}`)
      else if (used.has(id)) problems.push(`${at}: {{metrics:${id}}} is used a second time`)
      else {
        used.add(id)
        out.push(...metricsTable(contract, names))
      }
    })
  for (const id of Object.keys(sections)) {
    if (!used.has(id)) problems.push(`section ${id} has no {{metrics:${id}}} line in the template`)
  }
  if (problems.length > 0) throw new Error(`renderMetricsDoc: ${problems.length} problem(s):\n${problems.map((problem) => `- ${problem}`).join("\n")}`)
  return `${out.join("\n").trimEnd()}\n`
}

/** The cells of a table row, trimmed, with `\|` read as `|`. The text before the first pipe and
 *  a blank text after the last one are not cells. */
const rowCells = (line: string): string[] => {
  const cells: string[] = []
  let cell = ""
  for (let at = 0; at < line.length; at += 1) {
    const char = line.charAt(at)
    if (char === "\\" && line.charAt(at + 1) === "|") {
      cell += "|"
      at += 1
    } else if (char === "|") {
      cells.push(cell)
      cell = ""
    } else {
      cell += char
    }
  }
  cells.push(cell)
  const inner = cells.slice(1)
  if (inner.length > 0 && (inner[inner.length - 1] ?? "").trim() === "") inner.pop()
  return inner.map((text) => text.trim())
}

const isMetricsHeader = (line: string): boolean => {
  if (!line.startsWith("|")) return false
  const [name, kind, unit] = rowCells(line)
  return name === "Name" && kind === "Kind" && unit === "Unit"
}

const isDelimiterRow = (line: string): boolean => {
  if (!line.startsWith("|")) return false
  const cells = rowCells(line)
  return cells.length > 0 && cells.every((cell) => DELIMITER_CELL.test(cell))
}

const isFence = (line: string): boolean => /^ {0,3}(```|~~~)/.test(line)

function parseRow(line: string, lineNumber: number): ParsedMetricRow[] {
  const [nameCell, kind, unit] = rowCells(line)
  if (nameCell === undefined || kind === undefined || unit === undefined) {
    throw new Error(`line ${lineNumber}: a metrics row needs a Name, a Kind and a Unit cell`)
  }
  if (kind !== "attributes" && !isMetricKind(kind)) {
    throw new Error(`line ${lineNumber}: unknown kind "${kind}" (expected ${[...METRIC_KINDS, "attributes"].join(", ")})`)
  }
  const names = [...nameCell.matchAll(BACKTICKED)].map((match) => match[1] ?? "")
  const between = nameCell.replace(BACKTICKED, "").split(",")
  if (names.length === 0 || between.some((text) => text.trim() !== "")) {
    throw new Error(`line ${lineNumber}: the Name cell must be backticked names joined by ", ", got "${nameCell}"`)
  }
  return names.map((name) => ({ name, kind, unit, line: lineNumber }))
}

/** Parses every such table of a markdown text: today's hand-written doc and the generated one alike. */
export function parseMetricsDocTables(markdown: string): ParsedMetricRow[] {
  const lines = markdown.replace(/\r\n?/g, "\n").split("\n")
  const rows: ParsedMetricRow[] = []
  let inFence = false
  let at = 0
  while (at < lines.length) {
    const line = lines[at] ?? ""
    if (isFence(line)) inFence = !inFence
    if (inFence || !isMetricsHeader(line)) {
      at += 1
      continue
    }
    if (!isDelimiterRow(lines[at + 1] ?? "")) {
      throw new Error(`line ${at + 2}: the metrics table whose header is line ${at + 1} has no delimiter row`)
    }
    // the rows run to the first line that does not start with a pipe
    for (at += 2; at < lines.length && (lines[at] ?? "").startsWith("|"); at += 1) {
      rows.push(...parseRow(lines[at] ?? "", at + 1))
    }
  }
  return rows
}
