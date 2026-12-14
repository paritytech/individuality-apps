// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * The journey endings a state machine reaches, typed against a contract: the
 * endings it reaches and the ones it declares `outside` must together be the
 * journey's endings plus the reserved ones, or the definition does not compile.
 * The Jollity state-machine framework (lib/state-machines/framework/types.ts)
 * keeps its own copy of DeclaredEndings, so it never imports this package; the
 * shapes are the same.
 */
import type { EndingName, JourneyName, ReservedEndingName } from "./names"
import type { ProductContract } from "./types"

export interface DeclaredEndings<Observation, StateKey extends string> {
  journey: string
  endings: readonly string[]
  outside: Readonly<Record<string, string>>
  endingOf(observation: Observation, after: StateKey): string | null
}

/**
 * `endingsFor(contract, journey)({ reached, outside, endingOf })`. The type rejects a missing
 * `outside` key (TS2741), an extra one (TS2353), an unknown journey (TS2345) and a `reached` name
 * the journey does not have (TS2322). At runtime it throws on the same mistakes, for callers that
 * bypass the types, and when `reached` repeats a name.
 */
export function endingsFor<C extends ProductContract, J extends JourneyName<C>>(
  contract: C,
  journey: J,
): <Observation, StateKey extends string, const R extends readonly EndingName<C, J>[]>(spec: {
  reached: R
  /** every ending of the journey (and every reserved one) not in `reached`, with the reason the machine cannot reach it */
  outside: { readonly [K in Exclude<EndingName<C, J> | ReservedEndingName<C>, R[number]>]: string }
  /** the ending a transition into `after` reached, read from the observation; null when none */
  endingOf(observation: Observation, after: StateKey): EndingName<C, J> | null
}) => DeclaredEndings<Observation, StateKey> {
  const decl = Object.hasOwn(contract.journeys, journey) ? contract.journeys[journey] : undefined
  if (decl === undefined) throw new Error(`endingsFor: "${journey}" is not a journey of the contract of "${contract.product}"`)
  const all = new Set([...Object.keys(decl.endings), ...Object.keys(contract.reservedEndings)])
  return (spec) => {
    const reached: string[] = [...spec.reached]
    const outside: Record<string, string> = { ...spec.outside }
    const problems: string[] = []
    const once = new Set<string>()
    for (const ending of reached) {
      if (once.has(ending)) problems.push(`"${ending}" is listed twice in reached`)
      once.add(ending)
      if (Object.hasOwn(outside, ending)) problems.push(`"${ending}" is both reached and outside`)
    }
    for (const ending of [...reached, ...Object.keys(outside)]) {
      if (!all.has(ending)) problems.push(`"${ending}" is not an ending of the journey`)
    }
    for (const ending of all) {
      if (!once.has(ending) && !Object.hasOwn(outside, ending)) problems.push(`"${ending}" is neither reached nor outside`)
    }
    if (problems.length > 0) throw new Error(`endingsFor(${journey}): ${problems.join("; ")}`)
    return { journey, endings: reached, outside, endingOf: (observation, after) => spec.endingOf(observation, after) }
  }
}
