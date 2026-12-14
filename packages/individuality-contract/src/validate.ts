// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * The ten ways a contract can be wrong, each found without running anything:
 * names that break the id scheme, units, reserved endings, step patterns,
 * journeys without endings, rule reasons, thresholds, gaps, a wire that cannot
 * tell journeys or steps apart, and texts declared twice. composeContract
 * throws on any of them; a hand-built contract can call this directly.
 */
import { coverageRows, entryIds, parseEntryId } from "./ids"
import { ruleHolds } from "./rules"
import { METRIC_KINDS, type ActionableRule, type FailureDecl, type JourneyWire, type ProductContract } from "./types"

/** `:` ends the section and `/` splits parent and child in an entry id (ids.ts); `#` starts a guard ordinal */
const BAD_NAME = /[:/#\s]/

/** Every problem, each as one sentence naming the entry id; [] when valid. */
export function contractProblems(contract: ProductContract): string[] {
  return [
    ...nameProblems(contract),
    ...unitProblems(contract),
    ...reservedEndingProblems(contract),
    ...stepPatternProblems(contract),
    ...endinglessProblems(contract),
    ...ruleReasonProblems(contract),
    ...thresholdProblems(contract),
    ...gapProblems(contract),
    ...wireProblems(contract),
    ...duplicateTextProblems(contract),
  ]
}

// 1. A name with `:`, `/`, `#` or whitespace (or an empty name).
function nameProblems(contract: ProductContract): string[] {
  const problems: string[] = []
  const check = (where: string, name: string): void => {
    if (name === "" || BAD_NAME.test(name)) {
      problems.push(`${where}: the name "${name}" is empty or holds ":", "/", "#" or whitespace`)
    }
  }
  for (const name of Object.keys(contract.reservedEndings)) check(`reservedEndings.${name}`, name)
  for (const [journey, decl] of Object.entries(contract.journeys)) {
    check(`journey:${journey}`, journey)
    for (const ending of Object.keys(decl.endings)) check(`ending:${journey}/${ending}`, ending)
    for (const step of [...decl.steps, ...(decl.stepPatterns ?? [])]) check(`step:${journey}/${step}`, step)
  }
  for (const name of Object.keys(contract.spans)) check(`span:${name}`, name)
  for (const name of Object.keys(contract.failures)) check(`failure:${name}`, name)
  for (const [name, decl] of Object.entries(contract.metrics)) {
    for (const kind of METRIC_KINDS) if (decl[kind] !== undefined) check(`metric:${kind}/${name}`, name)
  }
  for (const name of Object.keys(contract.logs)) check(`log:${name}`, name)
  for (const name of Object.keys(contract.markers)) check(`marker:${name}`, name)
  for (const name of Object.keys(contract.screenText)) check(`text:${name}`, name)
  return problems
}

// 2. A counter with a non-null unit, a distribution or gauge with a null unit, two different
//    non-null units under one name (or a name with no kind at all).
function unitProblems(contract: ProductContract): string[] {
  const problems: string[] = []
  for (const [name, decl] of Object.entries(contract.metrics)) {
    let first: { id: string; unit: string } | undefined
    let kinds = 0
    for (const kind of METRIC_KINDS) {
      const declared = decl[kind]
      if (declared === undefined) continue
      kinds += 1
      const id = `metric:${kind}/${name}`
      if (kind === "counter" && declared.unit !== null) {
        problems.push(`${id}: a counter has no unit, but this one declares "${declared.unit}"`)
      } else if (kind !== "counter" && declared.unit === null) {
        problems.push(`${id}: a ${kind} needs a unit, but this one declares null`)
      }
      if (declared.unit === null) continue
      if (first === undefined) first = { id, unit: declared.unit }
      else if (first.unit !== declared.unit) {
        problems.push(`${id}: unit "${declared.unit}" differs from "${first.unit}" on ${first.id}; one name has one unit`)
      }
    }
    if (kinds === 0) problems.push(`metrics.${name}: declares no kind (counter, distribution or gauge)`)
  }
  return problems
}

// 3. A journey that declares a reserved ending.
function reservedEndingProblems(contract: ProductContract): string[] {
  const problems: string[] = []
  for (const [journey, decl] of Object.entries(contract.journeys)) {
    for (const ending of Object.keys(decl.endings)) {
      if (Object.hasOwn(contract.reservedEndings, ending)) {
        problems.push(`ending:${journey}/${ending}: "${ending}" is a reserved ending, which the runtime sets on every journey; a journey must not declare it`)
      }
    }
  }
  return problems
}

// 4. A step pattern without exactly one `{n}`.
function stepPatternProblems(contract: ProductContract): string[] {
  const problems: string[] = []
  for (const [journey, decl] of Object.entries(contract.journeys)) {
    for (const pattern of decl.stepPatterns ?? []) {
      const count = pattern.split("{n}").length - 1
      if (count !== 1) problems.push(`step:${journey}/${pattern}: a step pattern holds exactly one "{n}", this one holds ${count}`)
    }
  }
  return problems
}

// 5. A journey with no endings.
function endinglessProblems(contract: ProductContract): string[] {
  return Object.entries(contract.journeys)
    .filter(([, decl]) => Object.keys(decl.endings).length === 0)
    .map(([journey]) => `journey:${journey}: declares no endings`)
}

// 6. A rule reason not in `reasons`, unless `openReasons`. A `last-segment-in` reason is a segment:
//    it is known when it is the last segment of a declared reason.
function ruleReasonProblems(contract: ProductContract): string[] {
  const problems: string[] = []
  for (const [kind, decl] of Object.entries(contract.failures)) {
    if (decl.openReasons === true) continue
    for (const [field, rule] of [["expected", decl.expected], ["actionable", decl.actionable]] as const) {
      for (const reason of unknownRuleReasons(decl, rule)) {
        problems.push(`failure:${kind}: the ${field} rule names reason "${reason}", which is not in reasons (add it, or set openReasons)`)
      }
    }
  }
  return problems
}

function unknownRuleReasons(decl: FailureDecl, rule: ActionableRule): readonly string[] {
  switch (rule.when) {
    case "reason-in":
    case "reason-not-in":
      return rule.reasons.filter((reason) => !decl.reasons.includes(reason))
    case "last-segment-in":
      return rule.reasons.filter(
        (segment) => !decl.reasons.some((reason) => ruleHolds({ when: "last-segment-in", separator: rule.separator, reasons: [segment] }, reason)),
      )
    case "always":
    case "never":
    case "not-expected":
      return []
  }
}

// 7. A duplicate threshold id within one metric kind, or `stat: "count"` on a non-counter.
function thresholdProblems(contract: ProductContract): string[] {
  const problems: string[] = []
  for (const [name, decl] of Object.entries(contract.metrics)) {
    for (const kind of METRIC_KINDS) {
      const ids = new Set<string>()
      for (const threshold of decl[kind]?.thresholds ?? []) {
        const id = `metric:${kind}/${name}`
        if (ids.has(threshold.id)) problems.push(`${id}: threshold "${threshold.id}" is declared twice`)
        ids.add(threshold.id)
        if (threshold.stat === "count" && kind !== "counter") {
          problems.push(`${id}: threshold "${threshold.id}" uses stat "count", which only a counter has`)
        }
      }
    }
  }
  return problems
}

// 8. A gap whose entry is not declared, whose cells include one that does not apply to that row
//    (coverageRows, which reads `applicable` in ids.ts), or whose id is duplicated. A `journey:<j>`
//    gap is checked against every ending and step row of `j`: a cell is accepted when it applies
//    to at least one of them.
function gapProblems(contract: ProductContract): string[] {
  const problems: string[] = []
  const rows = coverageRows(contract)
  const declared = new Set<string>([...entryIds(contract), ...rows.map((row) => row.id)])
  const seenIds = new Set<string>()
  for (const gap of contract.gaps) {
    if (seenIds.has(gap.id)) problems.push(`${gap.id}: the gap id is declared twice`)
    seenIds.add(gap.id)
    if (!declared.has(gap.entry)) {
      problems.push(`${gap.id}: its entry ${gap.entry} is not declared`)
      continue
    }
    const parsed = parseEntryId(gap.entry)
    const covered =
      parsed?.section === "journey"
        ? rows.filter((row) => {
            const rowId = parseEntryId(row.id)
            return (rowId?.section === "ending" || rowId?.section === "step") && rowId.journey === parsed.journey
          })
        : rows.filter((row) => row.id === gap.entry)
    for (const cell of gap.cells) {
      if (!covered.some((row) => row.applicable[cell])) {
        problems.push(`${gap.id}: cell "${cell}" does not apply to ${gap.entry}`)
      }
    }
  }
  return problems
}

// 9. A wire that cannot tell journeys or steps apart. Two journeys must differ on root op or name
//    (after journeyOverrides, with `{journey}` replaced); two that share both must each carry a
//    `where` with one key set to different values. stepOp and stepName are both null or both set,
//    and when set `{step}` is in one of them.
function wireProblems(contract: ProductContract): string[] {
  const problems: string[] = []
  const roots: Array<{ journey: string; op: string; name: string; where: Readonly<Record<string, string | null>> | undefined }> = []
  for (const journey of Object.keys(contract.journeys)) {
    const wire = journeyWire(contract, journey)
    const op = wire.rootOp.replaceAll("{journey}", journey)
    const name = wire.rootName.replaceAll("{journey}", journey)
    const where = wire.where === undefined ? undefined : replaceJourney(wire.where, journey)
    for (const other of roots) {
      if (other.op === op && other.name === name && !disjoint(other.where, where)) {
        problems.push(
          `journey:${journey}: its root span (op "${op}", name "${name}") cannot be told apart from journey:${other.journey}'s; give both a \`where\` that sets one key to different values`,
        )
      }
    }
    roots.push({ journey, op, name, where })
    if ((wire.stepOp === null) !== (wire.stepName === null)) {
      problems.push(`journey:${journey}: the wire's stepOp and stepName must both be null or both be set`)
    } else if (wire.stepOp !== null && wire.stepName !== null && !wire.stepOp.includes("{step}") && !wire.stepName.includes("{step}")) {
      problems.push(`journey:${journey}: neither stepOp "${wire.stepOp}" nor stepName "${wire.stepName}" holds "{step}", so its steps cannot be told apart`)
    }
  }
  return problems
}

/** The journey's wire: the base, with each field its override sets (a null stepOp or stepName counts as set). */
function journeyWire(contract: ProductContract, journey: string): JourneyWire {
  const base = contract.wire.journeys
  const override = contract.wire.journeyOverrides?.[journey]
  return {
    rootOp: override?.rootOp ?? base.rootOp,
    rootName: override?.rootName ?? base.rootName,
    endingKey: override?.endingKey ?? base.endingKey,
    where: override?.where ?? base.where,
    stepOp: override?.stepOp !== undefined ? override.stepOp : base.stepOp,
    stepName: override?.stepName !== undefined ? override.stepName : base.stepName,
    sampled: override?.sampled ?? base.sampled,
  }
}

function replaceJourney(where: Readonly<Record<string, string | null>>, journey: string): Record<string, string | null> {
  return Object.fromEntries(Object.entries(where).map(([key, value]) => [key, value === null ? null : value.replaceAll("{journey}", journey)]))
}

/** No row can match both: some key is in both `where`s with different values (null = absent). */
function disjoint(a: Readonly<Record<string, string | null>> | undefined, b: Readonly<Record<string, string | null>> | undefined): boolean {
  if (a === undefined || b === undefined) return false
  return Object.keys(a).some((key) => Object.hasOwn(b, key) && a[key] !== b[key])
}

// 10. A marker or screen-text `text` declared twice (within its section).
function duplicateTextProblems(contract: ProductContract): string[] {
  const problems: string[] = []
  for (const [prefix, section] of [["marker", contract.markers], ["text", contract.screenText]] as const) {
    const first = new Map<string, string>()
    for (const [name, decl] of Object.entries(section)) {
      const earlier = first.get(decl.text)
      if (earlier !== undefined) problems.push(`${prefix}:${name}: text "${decl.text}" is already declared by ${prefix}:${earlier}`)
      else first.set(decl.text, name)
    }
  }
  return problems
}
