// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * The coverage report's file format and its inputs. buildCoverage (build.ts)
 * turns a CoverageInput into a CoverageFile; the renderers and the CLI that
 * gathers the inputs live elsewhere. Every type is plain JSON.
 */
import type { CoverageCell, EntryId, EntrySection, ProductContract } from "../index"

/** "gap": a declared gap (or a machine's `outside` reason) explains a "no" or "unknown";
 *  "n/a": the cell does not apply to this row (never counted). */
export type CellValue = "yes" | "no" | "gap" | "failing" | "unknown" | "n/a"

export interface CellState {
  value: CellValue
  /** one line: the machine and sequence, the guard ids and run, or the Seen bucket and query */
  evidence: string
  gap?: { id: string; reason: string; issue?: string }
}

export interface CoverageRow {
  id: EntryId
  section: Exclude<EntrySection, "journey">
  origin: string
  cells: Record<CoverageCell, CellState>
  /** every applicable cell is "yes" */
  complete: boolean
}

export interface CoverageFile {
  version: 1
  product: string
  generatedAt: string
  contractDigest: string
  inputs: {
    machines: { ok: boolean; reports: string[]; reason?: string }
    exercised: { ok: boolean; source: { runId: string; attempt: number } | null; staleResults: number; reason?: string }
    botRows: { ok: boolean; reason?: string }
    seen: { ok: boolean; window: string; environments: string[]; reason?: string }
  }
  headline: {
    rows: number
    complete: number
    /** complete / rows, 0..1, three decimals */
    share: number
    /** rows whose every applicable cell is "yes" or "gap" */
    completeOrGapped: number
    byCell: Record<CoverageCell, { yes: number; applicable: number }>
  }
  rows: CoverageRow[]
  /** names Sentry or the bots reported that the contract does not declare (drift);
   *  `expected` when the journey has openEndings. `name` is the text after `<section>:` for an
   *  entry id (`checkout/refunded`, `counter/cart.gone`), and the reader's name for `undeclared`. */
  unknownKeys: Array<{ source: "exercised" | "bot-rows" | "seen"; section: string; name: string; detail: string; expected?: true }>
  /** journey-level guards (an event guard on a journey without an ending attribute): no row, listed per journey */
  journeyGuards: Array<{ journey: string; guardId: string; polarity: "positive" | "negative"; status: "pass" | "fail" | "pending" | "not-evaluated" }>
  /** gaps that explain a cell that is "yes", or name no row */
  staleGaps: Array<{ gap: string; why: string }>
}

export interface MachineEndingsInput {
  machine: string
  endings: { journey: string; declared: string[]; outside: Record<string, string>; reached: Record<string, number>; firstReachedBy: Record<string, string> }
  /** the test that proves telemetry sends what the reducer reaches (e.g. a journey link test);
   *  absent: the Reached evidence says "reducer only" */
  linkTest?: string
}

export type SeenBucket = "0" | "1-9" | "10-99" | "100+"

/** the Sentry counts input (written by sentry/seen.ts) */
export interface SeenEvidence {
  version: 1
  product: string
  generatedAt: string
  window: string                         // "14d"
  environments: string[]                 // from configuration; [] -> every entry "unknown"
  ok: boolean
  reason?: string
  entries: Record<string, SeenEntry>     // key: EntryId
  /** found by grouping on names and keys only, never on a Logs message (its body carries a masked detail).
   *  `name`: an ending or a step as `<journey>/<name>`, a metric or a failure kind by its name */
  undeclared: Array<{ section: "metric" | "ending" | "step" | "failure"; name: string; bucket: SeenBucket }>
}
export type SeenEntry =
  | { state: "counted"; bucket: SeenBucket; query: string }   // query text without org, project or host
  | { state: "unknown"; reason: string }
  | { state: "n/a" }

export interface CoverageInput {
  contract: ProductContract
  machines: MachineEndingsInput[] | { ok: false; reason: string }
  exercised:
    | { ok: true; source: { runId: string; attempt: number }; staleResults: number; guards: Array<{ guardId: string; entries: string[]; polarity: "positive" | "negative"; status: "pass" | "fail" | "pending" | "not-evaluated" }> }
    | { ok: false; reason: string }
  /** the nightly telemetry wave's own rows in the test project, same format as Seen */
  botRows: SeenEvidence | { ok: false; reason: string }
  seen: SeenEvidence | { ok: false; reason: string }
  now: string
}
