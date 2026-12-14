// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Type-level names of a contract: the journeys, endings, steps, failure
 * kinds, metrics and Logs records it declares, as literal unions. They are
 * literal only on a contract whose section types are literal (declared with
 * `as const`, or inferred through a `const` type parameter); on a plain
 * ProductContract each of them is `string`. Nothing here exists at runtime.
 */
import type { MetricKind, MetricKindDecl, ProductContract } from "./types"

type Expand<P extends string> = P extends `${infer A}{n}${infer B}` ? `${A}${number}${B}` : P

export type JourneyName<C extends ProductContract> = keyof C["journeys"] & string
export type EndingName<C extends ProductContract, J extends JourneyName<C>> = keyof C["journeys"][J]["endings"] & string
export type ReservedEndingName<C extends ProductContract> = keyof C["reservedEndings"] & string
export type StepName<C extends ProductContract, J extends JourneyName<C>> =
  | C["journeys"][J]["steps"][number]
  | (C["journeys"][J] extends { readonly stepPatterns: readonly (infer P extends string)[] } ? Expand<P> : never)
export type FailureKindOf<C extends ProductContract> = keyof C["failures"] & string
export type MetricName<C extends ProductContract, K extends MetricKind> = {
  [N in keyof C["metrics"] & string]: C["metrics"][N] extends { readonly [P in K]: MetricKindDecl } ? N : never
}[keyof C["metrics"] & string]
export type UnitOf<C extends ProductContract, N extends keyof C["metrics"], K extends MetricKind> =
  C["metrics"][N] extends { readonly [P in K]: { readonly unit: infer U } } ? Exclude<U, null> : never
export type LogName<C extends ProductContract> = keyof C["logs"] & string

/** compile-time assertions for tests (`Assert<IsEqual<A, B>>`) */
export type IsEqual<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false
export type Assert<T extends true> = T
