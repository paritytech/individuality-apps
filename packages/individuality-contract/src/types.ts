// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

// EntryId is declared in ids.ts; a type-only import, so the two files form no runtime cycle
import type { EntryId } from "./ids"

/** The kinds a metric is sent as. "counter" is the word docs/metrics.md uses. */
export type MetricKind = "counter" | "distribution" | "gauge"
export const METRIC_KINDS = ["counter", "distribution", "gauge"] as const satisfies readonly MetricKind[]

/** The units the Jollity doorway accepts today (apps/jollity-app/lib/telemetry/metrics.ts:50). */
export type MetricUnit = "millisecond" | "second" | "percent" | "byte" | "none"

export type AlertWindow = "1h" | "24h" | "7d"

/** How one journey ended. */
export interface EndingDecl {
  /** whether the player got what the journey is for (Humanity's FlowOutcome.ok, flow.ts:72-78) */
  readonly ok: boolean
  readonly meaning: string
}

export interface JourneyDecl {
  readonly meaning: string
  readonly steps: readonly string[]
  /** step names with one `{n}` for a number: Jollity's `round.{n}` (journeys.ts:75) */
  readonly stepPatterns?: readonly string[]
  /** every ending a product call can set; the contract's reservedEndings are added by the runtime */
  readonly endings: Readonly<Record<string, EndingDecl>>
  /** the code can also end the journey with values not listed (Humanity's fail(error) ends a flow
   *  with the error's kind). Undeclared endings Sentry reports then go to unknownKeys as expected
   *  drift, and the emitted-names scan accepts a non-literal ending without a names list. */
  readonly openEndings?: true
}

/** When a reason makes a failure expected (or actionable). */
export type ReasonRule =
  | { readonly when: "always" }
  | { readonly when: "never" }
  | { readonly when: "reason-in"; readonly reasons: readonly string[] }
  | { readonly when: "reason-not-in"; readonly reasons: readonly string[] }
  /** the reason's text after the last `separator` (failure-policy.ts:15, permission-refused) */
  | { readonly when: "last-segment-in"; readonly separator: string; readonly reasons: readonly string[] }

export type ActionableRule = ReasonRule | { readonly when: "not-expected" }

export interface FailureDecl {
  readonly meaning: string
  /** reasons the code is known to send */
  readonly reasons: readonly string[]
  /** reasons are free text (error classes, stages), so `reasons` is not the whole set */
  readonly openReasons?: true
  readonly expected: ReasonRule
  readonly actionable: ActionableRule
}

export interface ThresholdDecl {
  /** unique within one metric kind */
  readonly id: string
  readonly stat: "p50" | "p95" | "avg" | "max" | "count"
  readonly op: ">" | "<"
  readonly value: number
  readonly window: AlertWindow
  /** production players, or the bots' test project */
  readonly where: "production" | "bots"
  /** attribute equality filters, e.g. { "chain.health.outcome": "timeout" } */
  readonly filter?: Readonly<Record<string, string>>
  readonly meaning: string
}

export interface MetricKindDecl {
  /** null for a counter; one non-null unit per name across its kinds */
  readonly unit: MetricUnit | null
  readonly attrs: readonly string[]
  readonly meaning: string
  /** the doc's Source cell, transcribed from docs/metrics.md (e.g. "`lib/journeys/rtc-link.ts`"); doc text only */
  readonly source?: string
  readonly thresholds?: readonly ThresholdDecl[]
}

/** Keyed by metric name: a name may be sent as more than one kind (chain.health, docs/metrics.md:209-210). */
export type MetricDecl = { readonly [K in MetricKind]?: MetricKindDecl }

/** A span that is not a journey or a step (Jollity's network.turn-receipt, telemetry/index.ts:167). */
export interface SpanDecl {
  readonly op: string
  readonly meaning: string
  readonly attrs: readonly string[]
}

/** A Logs record by its name (the body's first field, log-event.ts:29). */
export interface LogDecl {
  readonly meaning: string
  readonly attrs: readonly string[]
}

/** A local log line a bot reads (a devLog line: tag and text). */
export interface MarkerDecl {
  readonly tag: string
  readonly text: string
  readonly meaning: string
}

/** Text a player sees that a bot waits for or forbids. */
export interface ScreenTextDecl {
  readonly text: string
  readonly meaning: string
}

export type CoverageCell = "reached" | "exercised" | "seen"

export type GapKind =
  /** declared, not emitted by any code yet */
  | "not-emitted"
  /** the runtime catalogue (JOURNEYS, FAILURE_KINDS) lacks an entry the code emits */
  | "catalogue-lag"
  /** no state machine models this journey */
  | "no-machine"
  /** no bot profile exercises it, on purpose */
  | "no-bot"
  /** Sentry cannot count it for this product */
  | "no-production-signal"
  /** a surface's failure policy differs from the contract's */
  | "policy-divergence"
  /** a name or key that Sentry's default scrubbing blanks */
  | "masked-name"
  // No guard kind: why a pending guard is pending lives with the bots' guards,
  // because an unresolved guard has no contract entry a Gap could name.

export interface Gap {
  /** stable id, `gap:<kebab-text>` */
  readonly id: `gap:${string}`
  readonly kind: GapKind
  /** the entry it explains. A `journey:<j>` gap applies to every ending and step row of that
   *  journey (reserved endings included), so "no machine models this journey" is one entry. */
  readonly entry: EntryId
  /** the coverage cells it explains; empty for a non-coverage gap (policy-divergence, masked-name) */
  readonly cells: readonly CoverageCell[]
  /** the surface, for policy-divergence (e.g. "worker") */
  readonly surface?: string
  readonly reason: string
  /** `#123` in this repository's tracker, when there is one */
  readonly issue?: `#${number}`
}

// ---- Wire: how this product's names reach Sentry --------------------------------------

/** Templates may be constant. `{journey}` and `{step}` are replaced where they appear. */
export interface JourneyWire {
  /** root span op. Jollity "journey.{journey}" (journeys.ts:166); Humanity the constant "flow" (packages/humanity-shared/src/telemetry/flow.ts:176) */
  readonly rootOp: string
  /** root span name. Jollity "journey.{journey}" (journeys.ts:165); Humanity "{journey}" (flow.ts:175, the FlowName) */
  readonly rootName: string
  /** the root attribute that carries the ending. Jollity "journey.outcome" (journeys.ts:482); Humanity "flow.outcome" (flow.ts:223) */
  readonly endingKey: string
  /** attribute equality that tells journeys sharing an op and name apart; `{journey}` is replaced;
   *  null means "the attribute is absent" (query `!has:<key>`) */
  readonly where?: Readonly<Record<string, string | null>>
  /** step span op; null when steps are not spans. Jollity "{journey}.{step}" (journeys.ts:402);
   *  Humanity the constant "flow.stage" (flow.ts:198) */
  readonly stepOp: string | null
  /** step span name; null exactly when stepOp is null. Jollity "{step}" (journeys.ts:401); Humanity "{step}" (flow.ts:197) */
  readonly stepName: string | null
  /** the product samples this journey's root spans (Humanity: every flow but card.load and pocket.open,
   *  packages/humanity-shared/src/telemetry/sentry.ts:111-112). A Seen bucket of 0 then reads `unknown`. */
  readonly sampled?: boolean
}

/** Jollity (failures.ts:104-149): actionable -> error event tagged kind/reason;
 *  otherwise a `metric` counter with the same attributes plus a Logs record. */
export type FailureWire = { readonly via: "event-or-metric"; readonly kindKey: string; readonly reasonKey: string; readonly metric: string }

export type MetricsWire = { readonly via: "tracemetrics" }

export type LogsWire = { readonly via: "body-prefix" }

export interface Wire {
  readonly journeys: JourneyWire
  readonly journeyOverrides?: Readonly<Record<string, Partial<JourneyWire>>>
  /** null when failures do not reach Sentry as countable rows (Humanity, until that is known) */
  readonly failures: FailureWire | null
  /** null when metrics do not reach Sentry as metrics. Humanity's "metric {name}={value}" lines are
   *  LogTape records below `error`, which its sink turns into breadcrumbs only (sentry-sink.ts:7) */
  readonly metrics: MetricsWire | null
  readonly logs: LogsWire | null
  /** how bots mark their rows; null when the product has no such tag */
  readonly testTag: { readonly key: string; readonly value: string } | null
  /** the attribute with the player's account on each row; null when unknown */
  readonly userKey: string | null
  /** rows with any of these attribute values belong to another surface and are left out of every
   *  Seen and bot-row query. Jollity: { surface: "chat" }, the chat worker's tag
   *  (apps/jollity-worker/src/telemetry.ts:362), whose ops and names overlap the app's. */
  readonly excludeRows?: Readonly<Record<string, string>>
}

// ---- Fragments and the product contract -----------------------------------------------

export interface ContractSections {
  readonly journeys: Readonly<Record<string, JourneyDecl>>
  readonly failures: Readonly<Record<string, FailureDecl>>
  readonly metrics: Readonly<Record<string, MetricDecl>>
  readonly spans: Readonly<Record<string, SpanDecl>>
  readonly logs: Readonly<Record<string, LogDecl>>
  readonly markers: Readonly<Record<string, MarkerDecl>>
  readonly screenText: Readonly<Record<string, ScreenTextDecl>>
}
export type SectionName = keyof ContractSections

/** A part of a contract owned by a shared package; composed into each product that runs it. */
export interface ContractFragment extends Partial<ContractSections> {
  /** the owning package, e.g. "@individuality/sign-up" */
  readonly name: string
  readonly gaps?: readonly Gap[]
}

/** What a product writes; composeContract adds the fragments. */
export interface ProductSpec extends Partial<ContractSections> {
  readonly product: string
  /** the surfaces whose names this contract declares and the scan reads. Jollity: ["app"] until the
   *  chat worker's names are declared; its rows are kept out by wire.excludeRows */
  readonly surfaces: readonly string[]
  /** attributes on every row (Jollity: SCOPE_TAGS, scope-tags.ts:18-59) */
  readonly scopeAttrs: readonly string[]
  /** endings any journey can have, set by the runtime (Jollity: interrupted, journeys.ts:319) */
  readonly reservedEndings: Readonly<Record<string, EndingDecl>>
  readonly wire: Wire
  readonly gaps?: readonly Gap[]
}

export interface ProductContract extends ContractSections {
  readonly version: 1
  readonly product: string
  readonly surfaces: readonly string[]
  readonly scopeAttrs: readonly string[]
  readonly reservedEndings: Readonly<Record<string, EndingDecl>>
  readonly wire: Wire
  readonly gaps: readonly Gap[]
  /** the fragment (or "product") that declared each entry */
  readonly origin: Readonly<Record<string, string>>
}
