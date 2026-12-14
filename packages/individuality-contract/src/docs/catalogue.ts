// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * The whole contract as one markdown catalogue, for a product to keep next to
 * its metrics doc: each journey with its steps and its endings (ok and
 * meaning), the reserved endings, each failure kind with its expected and
 * actionable rules in words, then the spans, Logs records, markers, screen
 * text and gaps. Metrics are only counted here, because renderMetricsDoc
 * lists them. Named entries are written in code-unit order of their names
 * (gaps by id), so the text depends on what the contract declares, not on the
 * order it was declared in; lists inside an entry keep the contract's order.
 * A pure function: the caller writes the file, with its own title and banner
 * above the output.
 */
import { METRIC_KINDS, type ActionableRule, type EndingDecl, type ProductContract } from "../types"

/** The contract fields the catalogue writes, each checked for line breaks first. */
const WRITTEN = ["product", "surfaces", "journeys", "reservedEndings", "failures", "spans", "logs", "markers", "screenText", "gaps"] as const satisfies readonly (keyof ProductContract)[]

const LINE_BREAK = /[\r\n]/
const NONE = "None declared."

/** One `## ` section of the catalogue: its title, its entry count for the summary, an optional intro and its lines. */
interface Part {
  readonly title: string
  readonly count: number
  readonly intro: string
  readonly body: readonly string[]
}

const codeUnitOrder = (left: string, right: string): number => (left < right ? -1 : left > right ? 1 : 0)

/** A record's entries in code-unit order of their names. */
const sorted = <T>(record: Readonly<Record<string, T>>): Array<[string, T]> => Object.entries(record).sort(([left], [right]) => codeUnitOrder(left, right))

/** `text` as one inline code span, whatever backticks or edge spaces it holds (CommonMark code spans). */
const code = (text: string): string => {
  const longest = (text.match(/`+/g) ?? []).reduce((most, run) => Math.max(most, run.length), 0)
  const fence = "`".repeat(longest + 1)
  const pad = text.startsWith("`") || text.endsWith("`") || (text.startsWith(" ") && text.endsWith(" ") && text.trim() !== "") ? " " : ""
  return `${fence}${pad}${text}${pad}${fence}`
}

const codeList = (values: readonly string[]): string => values.map(code).join(", ")

/** A `|` inside a table cell would end it; a GFM table writes it `\|`, inside a code span too. */
const escapeCell = (text: string): string => text.replaceAll("|", "\\|")

/** renderMetricsDoc's row format: an empty cell is one space. */
const tableRow = (cells: readonly string[]): string => `|${cells.map((cell) => (cell === "" ? " " : ` ${escapeCell(cell)} `)).join("|")}|`

const table = (header: readonly string[], rows: ReadonlyArray<readonly string[]>): string[] => [tableRow(header), tableRow(header.map(() => ":--")), ...rows.map(tableRow)]

/** Blocks of lines with one blank line between each two. */
const joinBlocks = (blocks: ReadonlyArray<readonly string[]>): string[] => blocks.flatMap((block, index) => (index === 0 ? [...block] : ["", ...block]))

const yesNo = (value: boolean): string => (value ? "yes" : "no")

/** Who declared an entry: the product's own name, a fragment's name, or "not recorded" when `origin` lacks the id. */
const declaredBy = (contract: ProductContract, id: string): string => {
  const origin = Object.hasOwn(contract.origin, id) ? contract.origin[id] : undefined
  if (origin === undefined) return "not recorded"
  return code(origin === "product" ? contract.product : origin)
}

/** A failure rule in words, as the catalogue's Expected and Actionable cells write it. */
export function describeRule(rule: ActionableRule): string {
  switch (rule.when) {
    case "always":
      return "always"
    case "never":
      return "never"
    case "not-expected":
      return "whenever it is not expected"
    case "reason-in":
      return rule.reasons.length === 0 ? "never (the rule lists no reason)" : `when the reason is one of ${codeList(rule.reasons)}`
    case "reason-not-in":
      return rule.reasons.length === 0 ? "always (the rule lists no reason)" : `when the reason is not one of ${codeList(rule.reasons)}`
    case "last-segment-in":
      return rule.reasons.length === 0
        ? "never (the rule lists no reason)"
        : `when the reason's text after its last ${code(rule.separator)}, or the whole reason without one, is one of ${codeList(rule.reasons)}`
  }
}

const knownReasons = (reasons: readonly string[], open: boolean): string => {
  if (reasons.length === 0) return open ? "any (open)" : "none"
  return open ? `${codeList(reasons)}, and others (open)` : codeList(reasons)
}

const endingsTable = (endings: Readonly<Record<string, EndingDecl>>): string[] =>
  table(["Ending", "ok", "Meaning"], sorted(endings).map(([name, ending]) => [code(name), yesNo(ending.ok), ending.meaning]))

const journeyBlocks = (contract: ProductContract): string[][] =>
  sorted(contract.journeys).map(([name, journey]) => {
    const patterns = journey.stepPatterns ?? []
    return [
      `### ${code(name)}`,
      "",
      journey.meaning,
      "",
      `- Declared by: ${declaredBy(contract, `journey:${name}`)}`,
      `- Steps, in order: ${journey.steps.length === 0 ? "none" : codeList(journey.steps)}`,
      ...(patterns.length === 0 ? [] : [`- Step patterns: ${codeList(patterns)}`]),
      ...(journey.openEndings === true ? ["- Open endings: the code can also end it with endings not listed here"] : []),
      "",
      ...endingsTable(journey.endings),
    ]
  })

/** How many name and kind pairs the metrics declare (a name sent as two kinds counts twice). */
const metricPairs = (contract: ProductContract): number =>
  Object.values(contract.metrics).reduce((total, decl) => total + METRIC_KINDS.filter((kind) => decl[kind] !== undefined).length, 0)

function parts(contract: ProductContract): Part[] {
  const metricNames = Object.keys(contract.metrics).length
  return [
    {
      title: "Journeys",
      count: Object.keys(contract.journeys).length,
      intro: "",
      body: joinBlocks(journeyBlocks(contract)),
    },
    {
      title: "Reserved endings",
      count: Object.keys(contract.reservedEndings).length,
      intro: "Any journey can also end with one of these. The runtime sets them, not a call in the product's code.",
      body: Object.keys(contract.reservedEndings).length === 0 ? [] : endingsTable(contract.reservedEndings),
    },
    {
      title: "Failure kinds",
      count: Object.keys(contract.failures).length,
      intro: "Each rule is decided by the failure's reason. Known reasons are those the code is known to send; open means other reasons occur too.",
      body:
        Object.keys(contract.failures).length === 0
          ? []
          : table(
              ["Kind", "Expected", "Actionable", "Known reasons", "Meaning", "Declared by"],
              sorted(contract.failures).map(([name, failure]) => [
                code(name),
                describeRule(failure.expected),
                describeRule(failure.actionable),
                knownReasons(failure.reasons, failure.openReasons === true),
                failure.meaning,
                declaredBy(contract, `failure:${name}`),
              ]),
            ),
    },
    {
      title: "Metrics",
      count: metricNames,
      intro: "",
      body:
        metricNames === 0
          ? []
          : [`Declared metric names: ${metricNames}, sent as ${metricPairs(contract)} name and kind pairs. The metrics catalogue lists each with its unit, attributes and meaning; this catalogue does not.`],
    },
    {
      title: "Spans",
      count: Object.keys(contract.spans).length,
      intro: "Spans that are neither a journey nor a step.",
      body:
        Object.keys(contract.spans).length === 0
          ? []
          : table(
              ["Span", "Op", "Attributes", "Meaning", "Declared by"],
              sorted(contract.spans).map(([name, span]) => [code(name), code(span.op), codeList(span.attrs), span.meaning, declaredBy(contract, `span:${name}`)]),
            ),
    },
    {
      title: "Logs records",
      count: Object.keys(contract.logs).length,
      intro: "",
      body:
        Object.keys(contract.logs).length === 0
          ? []
          : table(
              ["Record", "Attributes", "Meaning", "Declared by"],
              sorted(contract.logs).map(([name, log]) => [code(name), codeList(log.attrs), log.meaning, declaredBy(contract, `log:${name}`)]),
            ),
    },
    {
      title: "Markers",
      count: Object.keys(contract.markers).length,
      intro: "A marker is a local log line that a bot reads, by its tag and its text.",
      body:
        Object.keys(contract.markers).length === 0
          ? []
          : table(
              ["Marker", "Tag", "Text", "Meaning", "Declared by"],
              sorted(contract.markers).map(([name, marker]) => [code(name), code(marker.tag), code(marker.text), marker.meaning, declaredBy(contract, `marker:${name}`)]),
            ),
    },
    {
      title: "Screen text",
      count: Object.keys(contract.screenText).length,
      intro: "Text a player sees that a bot waits for or forbids.",
      body:
        Object.keys(contract.screenText).length === 0
          ? []
          : table(
              ["Entry", "Text", "Meaning", "Declared by"],
              sorted(contract.screenText).map(([name, text]) => [code(name), code(text.text), text.meaning, declaredBy(contract, `text:${name}`)]),
            ),
    },
    {
      title: "Gaps",
      count: contract.gaps.length,
      intro: "A gap is a known shortfall the contract declares on purpose: its kind, the entry and coverage cells it explains, and why.",
      body:
        contract.gaps.length === 0
          ? []
          : table(
              ["Gap", "Kind", "Entry", "Cells", "Surface", "Reason", "Issue"],
              [...contract.gaps]
                .sort((left, right) => codeUnitOrder(left.id, right.id))
                .map((gap) => [code(gap.id), code(gap.kind), code(gap.entry), codeList(gap.cells), gap.surface === undefined ? "" : code(gap.surface), gap.reason, gap.issue ?? ""]),
            ),
    },
  ]
}

/** Every string under `value` that holds a line break, by its path; a name counts too. */
function lineBreaks(value: unknown, path: string, problems: string[]): void {
  if (typeof value === "string") {
    if (LINE_BREAK.test(value)) problems.push(`${path} holds a line break, and every catalogue text is one line`)
  } else if (Array.isArray(value)) {
    value.forEach((item, index) => lineBreaks(item, `${path}[${index}]`, problems))
  } else if (typeof value === "object" && value !== null) {
    for (const [key, item] of Object.entries(value)) {
      if (LINE_BREAK.test(key)) problems.push(`${path} has a name with a line break, ${JSON.stringify(key)}`)
      lineBreaks(item, `${path}.${key}`, problems)
    }
  }
}

/** The contract as a markdown catalogue: a summary table of entry counts, then one `## ` section each
 *  for journeys, reserved endings, failure kinds, metrics (a count only), spans, Logs records, markers,
 *  screen text and gaps, in that order. Every section is present; one with no entry says "None
 *  declared.". Entries are sorted by name (gaps by id); a fragment's entry names its fragment under
 *  "Declared by". Starts at a `## ` heading, so the caller writes the title and any generated-file
 *  banner above it. Throws, listing every one, when a written text holds a line break. Output ends
 *  with exactly one newline. */
export function renderContractCatalogue(contract: ProductContract): string {
  const problems: string[] = []
  for (const field of WRITTEN) lineBreaks(contract[field], field, problems)
  if (problems.length > 0) throw new Error(`renderContractCatalogue: ${problems.length} problem(s):\n${problems.map((problem) => `- ${problem}`).join("\n")}`)
  const sections = parts(contract)
  const surfaces = contract.surfaces.length === 0 ? "none" : codeList(contract.surfaces)
  const lines = [
    "## Summary",
    "",
    `Product: ${code(contract.product)}. Surfaces: ${surfaces}.`,
    "",
    ...table(["Section", "Entries"], sections.map((part) => [part.title, String(part.count)])),
    ...sections.flatMap((part) => ["", `## ${part.title}`, "", ...(part.body.length === 0 ? [NONE] : [...(part.intro === "" ? [] : [part.intro, ""]), ...part.body])]),
  ]
  return `${lines.join("\n").trimEnd()}\n`
}
