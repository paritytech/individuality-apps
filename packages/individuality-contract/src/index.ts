// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * A product's reliability contract: what it declares once about its expected
 * behaviour (./types.ts), the one id scheme every report keys its entries by
 * (./ids.ts), the failure rules as functions (./rules.ts), and the
 * type-level name helpers that turn a contract into literal unions
 * (./names.ts). A product's spec and its fragments are composed by
 * ./compose.ts and checked by ./validate.ts; ./endings.ts types the journey
 * endings a state machine reaches. Pure data and functions: nothing here does I/O.
 */
export {
  METRIC_KINDS,
  type ActionableRule,
  type AlertWindow,
  type ContractFragment,
  type ContractSections,
  type CoverageCell,
  type EndingDecl,
  type FailureDecl,
  type FailureWire,
  type Gap,
  type GapKind,
  type JourneyDecl,
  type JourneyWire,
  type LogDecl,
  type LogsWire,
  type MarkerDecl,
  type MetricDecl,
  type MetricKind,
  type MetricKindDecl,
  type MetricUnit,
  type MetricsWire,
  type ProductContract,
  type ProductSpec,
  type ReasonRule,
  type ScreenTextDecl,
  type SectionName,
  type SpanDecl,
  type ThresholdDecl,
  type Wire,
} from "./types"
export {
  applicable,
  contractDigest,
  coverageRows,
  entryIds,
  fnv1a32,
  parseEntryId,
  sectionOfId,
  stableJson,
  SECTION_OF,
  type CoverageRowSpec,
  type EntryId,
  type EntrySection,
  type ParsedEntryId,
} from "./ids"
export { actionableHolds, isActionableBy, isExpectedBy, ruleHolds } from "./rules"
export type {
  Assert,
  EndingName,
  FailureKindOf,
  IsEqual,
  JourneyName,
  LogName,
  MetricName,
  ReservedEndingName,
  StepName,
  UnitOf,
} from "./names"
export { composeContract, defineFragment, type Composed } from "./compose"
export { contractProblems } from "./validate"
export { endingsFor, type DeclaredEndings } from "./endings"
