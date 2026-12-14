// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Builds the contract coverage report: one row per coverage row of the
 * contract (coverageRows), with three cells each. Reached comes from the
 * machine tests' endings, Exercised from the latest bot run's guards and the
 * bots' own Sentry rows, and Seen from production Sentry counts. A cell is
 * "unknown" whenever its evidence could not be read, never "no", and a
 * declared gap explains a "no" or "unknown" but never hides "failing". Pure:
 * the caller reads the inputs and writes the file; `now` is passed in.
 */
import { contractDigest, coverageRows, parseEntryId, type CoverageRowSpec } from "../ids"
import type { CoverageCell, Gap, GapKind, ProductContract } from "../types"
import type { CellState, CoverageFile, CoverageInput, CoverageRow, MachineEndingsInput, SeenEntry, SeenEvidence } from "./types"

type ExercisedGuard = Extract<CoverageInput["exercised"], { ok: true }>["guards"][number]
type SeenInput = SeenEvidence | { ok: false; reason: string }
type UnknownKey = CoverageFile["unknownKeys"][number]

const CELLS = ["reached", "exercised", "seen"] as const satisfies readonly CoverageCell[]

/** The gap kinds that explain each cell. A gap explains a cell of a row when it covers the row,
 *  its `cells` list the cell, and its kind is listed here for that cell. */
const GAP_KINDS_FOR: Readonly<Record<CoverageCell, readonly GapKind[]>> = {
  reached: ["no-machine"],
  exercised: ["no-bot", "not-emitted"],
  seen: ["no-production-signal"],
}

/** Guard ids listed in evidence before "and N more". */
const LISTED_IDS = 3

const UNKNOWN_KEY_SOURCES: readonly UnknownKey["source"][] = ["exercised", "bot-rows", "seen"]

const compareText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0)

/** Evidence and reasons are one line: a markdown table cell cannot hold a line break. */
const oneLine = (text: string): string => text.replace(/\s+/g, " ").trim()

const own = <T>(record: Readonly<Record<string, T>>, key: string): T | undefined => (Object.hasOwn(record, key) ? record[key] : undefined)

const isSeenEvidence = (input: SeenInput): input is SeenEvidence => "version" in input

/** `ending:<j>/<e>` and `step:<j>/<s>` rows belong to journey `<j>`; other rows to none. */
const journeyOf = (id: string): string | null => {
  const parsed = parseEntryId(id)
  return parsed !== null && (parsed.section === "ending" || parsed.section === "step") ? parsed.journey : null
}

const endingOf = (id: string): string | null => {
  const parsed = parseEntryId(id)
  return parsed !== null && parsed.section === "ending" ? parsed.ending : null
}

/** A gap covers its own entry's row; a `journey:<j>` gap covers every ending and step row of `<j>`. */
const covers = (gap: Gap, row: CoverageRowSpec): boolean => {
  if (gap.entry === row.id) return true
  const journey = journeyOf(row.id)
  return journey !== null && gap.entry === `journey:${journey}`
}

const explainsCell = (gap: Gap, cell: CoverageCell): boolean => gap.cells.includes(cell) && GAP_KINDS_FOR[cell].includes(gap.kind)

/** The gap that explains this cell: one on the row's own id first, then a journey gap, each in contract order. */
const gapFor = (gaps: readonly Gap[], row: CoverageRowSpec, cell: CoverageCell): Gap | undefined => {
  const candidates = gaps.filter((gap) => explainsCell(gap, cell) && covers(gap, row))
  return candidates.find((gap) => gap.entry === row.id) ?? candidates[0]
}

const gapState = (gap: Gap): NonNullable<CellState["gap"]> =>
  gap.issue === undefined ? { id: gap.id, reason: oneLine(gap.reason) } : { id: gap.id, reason: oneLine(gap.reason), issue: gap.issue }

/** A gap turns "no" or "unknown" into "gap"; "yes", "failing", "gap" and "n/a" stay. */
const withGap = (raw: CellState, gap: Gap | undefined): CellState =>
  gap === undefined || (raw.value !== "no" && raw.value !== "unknown") ? raw : { value: "gap", evidence: raw.evidence, gap: gapState(gap) }

const listIds = (guards: readonly ExercisedGuard[]): string => {
  const ids = [...new Set(guards.map((guard) => guard.guardId))].sort(compareText)
  const shown = ids.slice(0, LISTED_IDS).join(", ")
  return ids.length > LISTED_IDS ? `${shown} and ${ids.length - LISTED_IDS} more` : shown
}

/** A fresh object per cell, so no two rows share one. */
const notApplicable = (): CellState => ({ value: "n/a", evidence: "" })

// ---- Inputs ------------------------------------------------------------------------------

interface SeenView {
  ok: boolean
  /** why it is not ok; "" when ok */
  reason: string
  evidence: SeenEvidence | null
}

/** Reads a Seen-format input. A failed read, another product's file, or (for Seen proper) a
 *  file with no environments is not ok: every cell it would fill reads "unknown". */
function seenView(input: SeenInput, product: string, label: string, needsEnvironments: boolean): SeenView {
  if (!isSeenEvidence(input)) return { ok: false, reason: oneLine(input.reason), evidence: null }
  if (input.product !== product) return { ok: false, reason: `${label} are for ${input.product}, not ${product}`, evidence: input }
  if (!input.ok) return { ok: false, reason: oneLine(input.reason ?? `the ${label} read failed`), evidence: input }
  if (needsEnvironments && input.environments.length === 0) return { ok: false, reason: "no production environments configured", evidence: input }
  return { ok: true, reason: "", evidence: input }
}

interface ExercisedView {
  ok: boolean
  reason: string
  /** "run <id> attempt <n>", or "" when there is no run */
  run: string
  staleResults: number
  guards: readonly ExercisedGuard[]
}

function exercisedView(input: CoverageInput["exercised"]): ExercisedView {
  if (!input.ok) return { ok: false, reason: oneLine(input.reason), run: "", staleResults: 0, guards: [] }
  return { ok: true, reason: "", run: `run ${input.source.runId} attempt ${input.source.attempt}`, staleResults: input.staleResults, guards: input.guards }
}

// ---- Cells -------------------------------------------------------------------------------

/** Reached, for a declared ending: a machine reaches it from the start state (yes), lists it
 *  `outside` (gap), the reports are missing (unknown), or no machine reaches it (no). */
function reachedCell(row: CoverageRowSpec, machines: readonly MachineEndingsInput[] | null, machinesReason: string): CellState {
  if (machines === null) return { value: "unknown", evidence: `machine reports missing: ${machinesReason}` }
  const journey = journeyOf(row.id)
  const ending = endingOf(row.id)
  const mine = machines.filter((machine) => machine.endings.journey === journey).sort((a, b) => compareText(a.machine, b.machine))
  if (ending === null || mine.length === 0) return { value: "no", evidence: `no machine models ${journey ?? row.id}` }
  for (const machine of mine) {
    const label = own(machine.endings.firstReachedBy, ending)
    if (label === undefined) continue
    const link = machine.linkTest === undefined ? " (reducer only)" : `; link test ${machine.linkTest}`
    return { value: "yes", evidence: oneLine(`${machine.machine} ${label}${link}`) }
  }
  for (const machine of mine) {
    const reason = own(machine.endings.outside, ending)
    if (reason === undefined) continue
    return { value: "gap", evidence: oneLine(`${machine.machine} cannot reach it: ${reason}`), gap: { id: `outside:${machine.machine}`, reason: oneLine(reason) } }
  }
  return { value: "no", evidence: `not reached from the start state by ${mine.map((machine) => machine.machine).join(", ")}` }
}

/** Exercised: the first match wins. 1 a failed guard (either polarity): failing. 2 a passed
 *  positive guard: yes. 3 a Sentry-visible row the bots' own rows counted (bucket above 0): yes.
 *  4 a positive guard not evaluated, a stale result, missing bot results, or (Sentry-visible)
 *  bot rows not read: unknown. 5 otherwise no. A passed negative guard never gives yes. */
function exercisedCell(row: CoverageRowSpec, guards: readonly ExercisedGuard[], exercised: ExercisedView, botRows: SeenView): CellState {
  const run = exercised.run === "" ? "" : ` (${exercised.run})`
  const failed = guards.filter((guard) => guard.status === "fail")
  if (failed.length > 0) return { value: "failing", evidence: `failed: ${listIds(failed)}${run}` }
  const passed = guards.filter((guard) => guard.polarity === "positive" && guard.status === "pass")
  if (passed.length > 0) return { value: "yes", evidence: `passed: ${listIds(passed)}${run}` }

  const sentryVisible = row.applicable.seen
  const entry: SeenEntry | undefined = sentryVisible && botRows.ok && botRows.evidence !== null ? own(botRows.evidence.entries, row.id) : undefined
  const window = botRows.evidence?.window ?? ""
  if (entry?.state === "counted" && entry.bucket !== "0") return { value: "yes", evidence: `bot rows: ${entry.bucket} in ${window}${run}` }

  const unknown: string[] = []
  if (!exercised.ok) unknown.push(`bot results missing: ${exercised.reason}`)
  const notEvaluated = guards.filter((guard) => guard.polarity === "positive" && guard.status === "not-evaluated")
  if (notEvaluated.length > 0) unknown.push(`not evaluated: ${listIds(notEvaluated)}`)
  if (exercised.staleResults > 0) unknown.push(`${exercised.staleResults} stale result(s) in ${exercised.run}`)
  if (sentryVisible) {
    if (!botRows.ok) unknown.push(`bot rows: ${botRows.reason}`)
    else if (entry === undefined) unknown.push("bot rows: no entry for this row")
    else if (entry.state === "unknown") unknown.push(`bot rows: ${oneLine(entry.reason)}`)
    else if (entry.state === "n/a") unknown.push("bot rows: the reader marked this row n/a")
  }
  if (unknown.length > 0) return { value: "unknown", evidence: unknown.join("; ") }

  const why = guards.length === 0 ? "no guard checks it" : `no positive guard passed: ${listIds(guards)}`
  const zero = entry?.state === "counted" ? `; bot rows: 0 in ${window}${run}` : ""
  return { value: "no", evidence: `${why}${zero}` }
}

/** Seen: bucket above 0 gives yes; bucket 0 gives no, or unknown on a sampled journey's endings
 *  and steps; a failed read, a missing entry or an unknown entry gives unknown, never no. */
function seenCell(row: CoverageRowSpec, sampled: boolean, seen: SeenView): CellState {
  if (!seen.ok || seen.evidence === null) return { value: "unknown", evidence: `Seen: ${seen.reason}` }
  const entry = own(seen.evidence.entries, row.id)
  const window = seen.evidence.window
  if (entry === undefined) return { value: "unknown", evidence: "Seen: no entry for this row" }
  if (entry.state === "unknown") return { value: "unknown", evidence: `Seen: ${oneLine(entry.reason)}` }
  if (entry.state === "n/a") return { value: "unknown", evidence: "Seen: the reader marked this row n/a" }
  const counted = oneLine(`${entry.bucket} in ${window}: ${entry.query}`)
  if (entry.bucket !== "0") return { value: "yes", evidence: counted }
  return sampled ? { value: "unknown", evidence: `sampled journey, so 0 proves nothing: ${counted}` } : { value: "no", evidence: counted }
}

/** Whether the wire samples the journey a row belongs to (its endings and steps). */
const sampledRow = (contract: ProductContract, row: CoverageRowSpec): boolean => {
  const journey = journeyOf(row.id)
  if (journey === null) return false
  const override = contract.wire.journeyOverrides === undefined ? undefined : own(contract.wire.journeyOverrides, journey)
  return (override?.sampled ?? contract.wire.journeys.sampled) === true
}

// ---- Lists -------------------------------------------------------------------------------

/** `<section>` and the text after `<section>:` of an id; "unparsed" when it has no section. */
const splitId = (id: string): { section: string; name: string } => {
  const colon = id.indexOf(":")
  return colon > 0 ? { section: id.slice(0, colon), name: id.slice(colon + 1) } : { section: "unparsed", name: id }
}

/** An undeclared ending of a journey that declares openEndings is expected drift. */
const expectedEnding = (contract: ProductContract, section: string, name: string): boolean => {
  if (section !== "ending") return false
  const journey = name.slice(0, name.indexOf("/"))
  return own(contract.journeys, journey)?.openEndings === true
}

const unknownKey = (contract: ProductContract, source: UnknownKey["source"], section: string, name: string, detail: string): UnknownKey =>
  expectedEnding(contract, section, name) ? { source, section, name, detail: oneLine(detail), expected: true } : { source, section, name, detail: oneLine(detail) }

/** Names a Seen-format file reported that the contract does not declare. */
function seenUnknownKeys(contract: ProductContract, source: UnknownKey["source"], view: SeenView, rowIds: ReadonlySet<string>): UnknownKey[] {
  if (!view.ok || view.evidence === null) return []
  const keys = view.evidence.undeclared.map((item) => unknownKey(contract, source, item.section, item.name, `bucket ${item.bucket}`))
  for (const [id, entry] of Object.entries(view.evidence.entries)) {
    if (rowIds.has(id) || entry.state !== "counted") continue
    const { section, name } = splitId(id)
    keys.push(unknownKey(contract, source, section, name, `bucket ${entry.bucket}, for an id the contract does not declare`))
  }
  return keys
}

const compareUnknownKeys = (a: UnknownKey, b: UnknownKey): number =>
  UNKNOWN_KEY_SOURCES.indexOf(a.source) - UNKNOWN_KEY_SOURCES.indexOf(b.source) ||
  compareText(a.section, b.section) ||
  compareText(a.name, b.name) ||
  compareText(a.detail, b.detail)

const dedupe = <T>(items: readonly T[]): T[] => {
  const seen = new Set<string>()
  return items.filter((item) => {
    const key = JSON.stringify(item)
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

// ---- The report --------------------------------------------------------------------------

export function buildCoverage(input: CoverageInput): CoverageFile {
  const { contract } = input
  const specs = coverageRows(contract)
  const rowIds = new Set<string>(specs.map((spec) => spec.id))
  const machines = Array.isArray(input.machines) ? input.machines : null
  const machinesReason = Array.isArray(input.machines) ? "" : oneLine(input.machines.reason)
  const exercised = exercisedView(input.exercised)
  const botRows = seenView(input.botRows, contract.product, "bot rows", false)
  const seen = seenView(input.seen, contract.product, "Seen counts", true)

  // Exercised guards: per row, per journey (journey-level guards set no cell), or drift.
  const guardsByRow = new Map<string, ExercisedGuard[]>()
  const journeyGuards: CoverageFile["journeyGuards"] = []
  const unknownKeys: UnknownKey[] = []
  for (const guard of exercised.guards) {
    for (const entry of guard.entries) {
      if (rowIds.has(entry)) {
        guardsByRow.set(entry, [...(guardsByRow.get(entry) ?? []), guard])
        continue
      }
      const { section, name } = splitId(entry)
      if (section === "journey" && own(contract.journeys, name) !== undefined) {
        journeyGuards.push({ journey: name, guardId: guard.guardId, polarity: guard.polarity, status: guard.status })
        continue
      }
      unknownKeys.push(unknownKey(contract, "exercised", section, name, `guard ${guard.guardId} (${guard.status})`))
    }
  }
  unknownKeys.push(...seenUnknownKeys(contract, "bot-rows", botRows, rowIds), ...seenUnknownKeys(contract, "seen", seen, rowIds))

  // Cells before gaps (to find stale gaps), then with gaps.
  const raw = specs.map((spec): Record<CoverageCell, CellState> => ({
    reached: spec.applicable.reached ? reachedCell(spec, machines, machinesReason) : notApplicable(),
    exercised: spec.applicable.exercised ? exercisedCell(spec, guardsByRow.get(spec.id) ?? [], exercised, botRows) : notApplicable(),
    seen: spec.applicable.seen ? seenCell(spec, sampledRow(contract, spec), seen) : notApplicable(),
  }))

  const rows = specs.map((spec, index): CoverageRow => {
    const before = raw[index] ?? { reached: notApplicable(), exercised: notApplicable(), seen: notApplicable() }
    const cells: Record<CoverageCell, CellState> = {
      reached: withGap(before.reached, gapFor(contract.gaps, spec, "reached")),
      exercised: withGap(before.exercised, gapFor(contract.gaps, spec, "exercised")),
      seen: withGap(before.seen, gapFor(contract.gaps, spec, "seen")),
    }
    const applicableCells = CELLS.filter((cell) => spec.applicable[cell])
    const complete = applicableCells.length > 0 && applicableCells.every((cell) => cells[cell].value === "yes")
    return { id: spec.id, section: spec.section, origin: spec.origin, cells, complete }
  })

  // Stale gaps: a coverage gap that names no row, lists a cell its kind cannot explain, or
  // explains a cell that is "yes".
  const staleGaps: CoverageFile["staleGaps"] = []
  for (const gap of contract.gaps) {
    if (gap.cells.length === 0) continue
    const covered = specs.map((spec, index) => ({ spec, index })).filter(({ spec }) => covers(gap, spec))
    if (covered.length === 0) {
      staleGaps.push({ gap: gap.id, why: `${gap.entry} names no coverage row` })
      continue
    }
    for (const cell of gap.cells) {
      if (!GAP_KINDS_FOR[cell].includes(gap.kind)) {
        staleGaps.push({ gap: gap.id, why: `a ${gap.kind} gap does not explain ${cell} (only ${GAP_KINDS_FOR[cell].join(", ")})` })
        continue
      }
      for (const { spec, index } of covered) {
        const state = raw[index]?.[cell]
        if (spec.applicable[cell] && state?.value === "yes") staleGaps.push({ gap: gap.id, why: oneLine(`${spec.id} ${cell} is yes: ${state.evidence}`) })
      }
    }
  }

  const applicableIn = (cell: CoverageCell): number => specs.filter((spec) => spec.applicable[cell]).length
  const yesIn = (cell: CoverageCell): number => rows.filter((row, index) => specs[index]?.applicable[cell] === true && row.cells[cell].value === "yes").length
  const complete = rows.filter((row) => row.complete).length
  const completeOrGapped = rows.filter((row, index) => {
    const cells = CELLS.filter((cell) => specs[index]?.applicable[cell] === true)
    return cells.length > 0 && cells.every((cell) => row.cells[cell].value === "yes" || row.cells[cell].value === "gap")
  }).length

  return {
    version: 1,
    product: contract.product,
    generatedAt: input.now,
    contractDigest: contractDigest(contract),
    inputs: {
      machines: machines === null ? { ok: false, reports: [], reason: machinesReason } : { ok: true, reports: machines.map((machine) => machine.machine).sort(compareText) },
      exercised: input.exercised.ok
        ? { ok: true, source: { runId: input.exercised.source.runId, attempt: input.exercised.source.attempt }, staleResults: input.exercised.staleResults }
        : { ok: false, source: null, staleResults: 0, reason: exercised.reason },
      botRows: botRows.ok ? { ok: true } : { ok: false, reason: botRows.reason },
      seen: {
        ok: seen.ok,
        window: seen.evidence?.window ?? "",
        environments: [...(seen.evidence?.environments ?? [])],
        ...(seen.ok ? {} : { reason: seen.reason }),
      },
    },
    headline: {
      rows: rows.length,
      complete,
      share: rows.length === 0 ? 0 : Math.round((complete / rows.length) * 1000) / 1000,
      completeOrGapped,
      byCell: {
        reached: { yes: yesIn("reached"), applicable: applicableIn("reached") },
        exercised: { yes: yesIn("exercised"), applicable: applicableIn("exercised") },
        seen: { yes: yesIn("seen"), applicable: applicableIn("seen") },
      },
    },
    rows,
    unknownKeys: dedupe(unknownKeys).sort(compareUnknownKeys),
    journeyGuards: dedupe(journeyGuards).sort((a, b) => compareText(a.journey, b.journey) || compareText(a.guardId, b.guardId)),
    staleGaps: dedupe(staleGaps),
  }
}
