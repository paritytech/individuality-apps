// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * One id scheme for every contract entry, used alike by the contract, the
 * coverage report, gaps, bot guards and Sentry counts: the section, `:`, then
 * the name, with `/` between a parent and its child (`ending:payoff/shown`,
 * `metric:distribution/rtc.rtt_ms`). A name never holds `:`, `/`, `#` or
 * whitespace, so every id parses back to exactly one entry.
 */
import { METRIC_KINDS, type CoverageCell, type MetricKind, type ProductContract, type SectionName } from "./types"

export type EntryId =
  | `journey:${string}`
  | `ending:${string}/${string}`
  | `step:${string}/${string}`
  | `span:${string}`
  | `failure:${string}`
  | `metric:${MetricKind}/${string}`
  | `log:${string}`
  | `marker:${string}`
  | `text:${string}`

export type EntrySection = "journey" | "ending" | "step" | "span" | "failure" | "metric" | "log" | "marker" | "text"

export type ParsedEntryId =
  | { section: "journey"; journey: string }
  | { section: "ending"; journey: string; ending: string }
  | { section: "step"; journey: string; step: string }
  | { section: "metric"; kind: MetricKind; name: string }
  | { section: "span" | "failure" | "log" | "marker" | "text"; name: string }

/** The contract section each single-name entry section reads its names from. */
export const SECTION_OF: Readonly<Record<Exclude<EntrySection, "journey" | "ending" | "step">, SectionName>> = {
  span: "spans",
  failure: "failures",
  metric: "metrics",
  log: "logs",
  marker: "markers",
  text: "screenText",
}

/** A name part of an id: at least one character, none of them `:`, `/`, `#` or whitespace. */
const NAME = /^[^\s:/#]+$/u

function isName(text: string): boolean {
  return NAME.test(text)
}

function isMetricKind(text: string): text is MetricKind {
  return (METRIC_KINDS as readonly string[]).includes(text)
}

/** The entry an id names, or null when the id is not one this scheme can produce. */
export function parseEntryId(id: string): ParsedEntryId | null {
  const colon = id.indexOf(":")
  if (colon < 0) return null
  const section = id.slice(0, colon)
  const rest = id.slice(colon + 1)
  switch (section) {
    case "journey":
      return isName(rest) ? { section, journey: rest } : null
    case "span":
    case "failure":
    case "log":
    case "marker":
    case "text":
      return isName(rest) ? { section, name: rest } : null
    case "ending":
    case "step":
    case "metric": {
      const slash = rest.indexOf("/")
      if (slash < 0) return null
      const parent = rest.slice(0, slash)
      const child = rest.slice(slash + 1)
      if (!isName(parent) || !isName(child)) return null
      if (section === "ending") return { section, journey: parent, ending: child }
      if (section === "step") return { section, journey: parent, step: child }
      return isMetricKind(parent) ? { section, kind: parent, name: child } : null
    }
    default:
      return null
  }
}

/** The id of a parsed entry; the inverse of parseEntryId. It does not check the names. */
export function formatEntryId(entry: ParsedEntryId): EntryId {
  switch (entry.section) {
    case "journey":
      return `journey:${entry.journey}`
    case "ending":
      return `ending:${entry.journey}/${entry.ending}`
    case "step":
      return `step:${entry.journey}/${entry.step}`
    case "metric":
      return `metric:${entry.kind}/${entry.name}`
    default:
      return `${entry.section}:${entry.name}`
  }
}

/** The section of an id. Throws on a string that is not an entry id. */
export function sectionOfId(id: EntryId): EntrySection {
  const parsed = parseEntryId(id)
  if (!parsed) throw new Error(`not a contract entry id: ${JSON.stringify(id)}`)
  return parsed.section
}

/** Code-unit order: the same on every machine and locale. */
function byCodeUnit(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}

/** The distinct names, in code-unit order. */
function sortedNames(names: Iterable<string>): string[] {
  return [...new Set(names)].sort(byCodeUnit)
}

/** One entry, with what coverageRows needs beyond its id. */
interface Listed {
  readonly id: EntryId
  readonly section: EntrySection
  /** the journey of an ending or step row */
  readonly journey: string | null
  /** an ending from contract.reservedEndings */
  readonly reserved: boolean
}

/** Every entry in id order: the sections in EntrySection order, then the names (parent, then child). */
function listEntries(contract: ProductContract): Listed[] {
  const out: Listed[] = []
  const journeys = sortedNames(Object.keys(contract.journeys))
  const reserved = new Set(Object.keys(contract.reservedEndings))
  for (const journey of journeys) {
    out.push({ id: formatEntryId({ section: "journey", journey }), section: "journey", journey: null, reserved: false })
  }
  for (const journey of journeys) {
    const decl = contract.journeys[journey]
    const own = decl ? Object.keys(decl.endings) : []
    for (const ending of sortedNames([...own, ...reserved])) {
      out.push({ id: formatEntryId({ section: "ending", journey, ending }), section: "ending", journey, reserved: reserved.has(ending) })
    }
  }
  for (const journey of journeys) {
    const decl = contract.journeys[journey]
    const steps = decl ? [...decl.steps, ...(decl.stepPatterns ?? [])] : []
    for (const step of sortedNames(steps)) {
      out.push({ id: formatEntryId({ section: "step", journey, step }), section: "step", journey, reserved: false })
    }
  }
  for (const section of ["span", "failure"] as const) {
    for (const name of sortedNames(Object.keys(contract[SECTION_OF[section]]))) {
      out.push({ id: formatEntryId({ section, name }), section, journey: null, reserved: false })
    }
  }
  for (const name of sortedNames(Object.keys(contract.metrics))) {
    const decl = contract.metrics[name]
    for (const kind of METRIC_KINDS) {
      if (decl?.[kind] === undefined) continue
      out.push({ id: formatEntryId({ section: "metric", kind, name }), section: "metric", journey: null, reserved: false })
    }
  }
  for (const section of ["log", "marker", "text"] as const) {
    for (const name of sortedNames(Object.keys(contract[SECTION_OF[section]]))) {
      out.push({ id: formatEntryId({ section, name }), section, journey: null, reserved: false })
    }
  }
  return out
}

/** Every id the contract declares, journeys included, in a stable order (section, then name). */
export function entryIds(contract: ProductContract): EntryId[] {
  return listEntries(contract).map((entry) => entry.id)
}

export interface CoverageRowSpec {
  id: EntryId
  section: Exclude<EntrySection, "journey">
  /** reserved endings get reached = n/a */
  reserved: boolean
  origin: string
  applicable: Readonly<Record<CoverageCell, boolean>>
}

/** The wire one journey's rows are read through: the product's, with that journey's override. */
function journeyWire(wire: ProductContract["wire"], journey: string): ProductContract["wire"] {
  const override = wire.journeyOverrides?.[journey]
  return override ? { ...wire, journeys: { ...wire.journeys, ...override } } : wire
}

/** The rows of the coverage report: every id except `journey:` ones, reserved endings for every journey.
 *  An ending or step row is judged through its journey's wire (`journeyOverrides` applied). Its origin
 *  is `contract.origin[id]`, else its journey's origin (not for a reserved ending), else "product". */
export function coverageRows(contract: ProductContract): CoverageRowSpec[] {
  const rows: CoverageRowSpec[] = []
  for (const entry of listEntries(contract)) {
    if (entry.section === "journey") continue
    const parent = entry.journey !== null && !entry.reserved ? contract.origin[`journey:${entry.journey}`] : undefined
    const wire = entry.journey !== null ? journeyWire(contract.wire, entry.journey) : contract.wire
    rows.push({
      id: entry.id,
      section: entry.section,
      reserved: entry.reserved,
      origin: contract.origin[entry.id] ?? parent ?? "product",
      applicable: applicable(entry.section, entry.reserved, wire),
    })
  }
  return rows
}

/** Whether rows of this section can be counted in Sentry through this wire. */
function seenApplies(section: Exclude<EntrySection, "journey">, wire: ProductContract["wire"]): boolean {
  switch (section) {
    case "ending":
    case "span":
      return true
    case "step":
      return wire.journeys.stepOp !== null
    case "failure":
      return wire.failures !== null
    case "metric":
      return wire.metrics !== null
    case "log":
      return wire.logs !== null
    case "marker":
    case "text":
      return false
  }
}

/**
 * Which cells of a row apply; a cell that does not apply is n/a and never counts.
 * - Reached: a declared ending only. It is a machine's evidence, and the runtime sets a reserved
 *   ending, so `reserved` matters for endings only.
 * - Exercised: every row.
 * - Seen: endings and spans; steps unless `wire.journeys.stepOp` is null; failures, metrics and
 *   logs unless `wire.failures`, `wire.metrics` or `wire.logs` is null; never markers or screen
 *   text, which stay on the phone.
 */
export function applicable(
  section: Exclude<EntrySection, "journey">,
  reserved: boolean,
  wire: ProductContract["wire"],
): Readonly<Record<CoverageCell, boolean>> {
  return {
    reached: section === "ending" && !reserved,
    exercised: true,
    seen: seenApplies(section, wire),
  }
}

/** JSON with object keys sorted at every level; arrays keep their order. */
export function stableJson(value: unknown): string {
  const text = writeJson(value, new Set())
  if (text === undefined) throw new TypeError("stableJson: the value has no JSON form")
  return text
}

/** As JSON.stringify, with sorted keys: undefined, functions and symbols are left out of
 *  objects and become null in arrays; toJSON is honoured; a cycle throws. */
function writeJson(value: unknown, ancestors: Set<object>): string | undefined {
  if (value === null) return "null"
  if (value === undefined || typeof value === "function" || typeof value === "symbol") return undefined
  if (typeof value !== "object") return JSON.stringify(value)
  const withToJson = value as { toJSON?: unknown }
  if (typeof withToJson.toJSON === "function") return writeJson((withToJson.toJSON as () => unknown).call(value), ancestors)
  if (ancestors.has(value)) throw new TypeError("stableJson: the value is circular")
  ancestors.add(value)
  const text = Array.isArray(value) ? writeArray(value, ancestors) : writeObject(value as Record<string, unknown>, ancestors)
  ancestors.delete(value)
  return text
}

function writeArray(items: readonly unknown[], ancestors: Set<object>): string {
  return `[${items.map((item) => writeJson(item, ancestors) ?? "null").join(",")}]`
}

function writeObject(record: Readonly<Record<string, unknown>>, ancestors: Set<object>): string {
  const fields: string[] = []
  for (const key of Object.keys(record).sort(byCodeUnit)) {
    const field = writeJson(record[key], ancestors)
    if (field !== undefined) fields.push(`${JSON.stringify(key)}:${field}`)
  }
  return `{${fields.join(",")}}`
}

/** FNV-1a 32-bit, 8 lowercase hex characters. It hashes UTF-16 code units, as the
 *  repository's other FNV-1a helpers do; for ASCII text that is the usual byte-wise FNV-1a. */
export function fnv1a32(text: string): string {
  let hash = 0x811c9dc5
  for (let at = 0; at < text.length; at += 1) {
    hash ^= text.charCodeAt(at)
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return hash.toString(16).padStart(8, "0")
}

/** fnv1a32(stableJson(contract)), for reports and caches. */
export function contractDigest(contract: ProductContract): string {
  return fnv1a32(stableJson(contract))
}
