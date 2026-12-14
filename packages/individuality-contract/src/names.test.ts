// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import { describe, expect, it } from "vitest"
import { composeContract, defineFragment } from "./compose"
import type {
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
import type { Wire } from "./types"
import { contractProblems } from "./validate"

// The name helpers are only worth having if they stay literal on a contract built the way
// products build theirs: composeContract over a spec and a fragment. Each `Assert` below is a
// compile-time check (`npm run typecheck -w @individuality/contract`); vitest strips types.

const WIRE = {
  journeys: { rootOp: "journey.{journey}", rootName: "journey.{journey}", endingKey: "journey.outcome", stepOp: "{journey}.{step}", stepName: "{step}" },
  failures: { via: "event-or-metric", kindKey: "failure.kind", reasonKey: "failure.reason", metric: "failure" },
  metrics: { via: "tracemetrics" },
  logs: { via: "body-prefix" },
  testTag: { key: "test.tag", value: "bot" },
  userKey: "user.id",
} as const satisfies Wire

const SIGNUP = defineFragment({
  name: "shared-signup",
  journeys: {
    "game-signup": {
      meaning: "the player signs up for the next game",
      steps: ["route", "tx.landed"],
      endings: { landed: { ok: true, meaning: "the sign-up landed" }, failed: { ok: false, meaning: "it did not" } },
    },
  },
  failures: {
    "signup-failed": { meaning: "the sign-up failed", reasons: ["signing-refused"], openReasons: true, expected: { when: "reason-in", reasons: ["signing-refused"] }, actionable: { when: "not-expected" } },
  },
  metrics: {
    "signup.retries": { counter: { unit: null, attrs: ["signup.retry_reason"], meaning: "a sign-up retried" } },
  },
  logs: { "signup.state": { meaning: "the sign-up's state changed", attrs: [] } },
})

const CONTRACT = composeContract(
  {
    product: "toy",
    surfaces: ["app"],
    scopeAttrs: ["app.version"],
    reservedEndings: { interrupted: { ok: false, meaning: "the page went away first" } },
    wire: WIRE,
    journeys: {
      payoff: {
        meaning: "the game's payoff is shown",
        steps: ["draw.show"],
        endings: { shown: { ok: true, meaning: "the payoff showed" }, stalled: { ok: false, meaning: "it did not" } },
      },
      game: {
        meaning: "the game is played",
        steps: ["report.submit"],
        stepPatterns: ["round.{n}"],
        endings: { completed: { ok: true, meaning: "the game ended" }, abandoned: { ok: false, meaning: "the player left" } },
      },
    },
    failures: {
      "clock-drift": { meaning: "the clock drifted", reasons: ["ahead", "behind"], expected: { when: "never" }, actionable: { when: "never" } },
    },
    metrics: {
      "rtc.rtt_ms": { distribution: { unit: "millisecond", attrs: ["rtc.path"], meaning: "round-trip time" } },
      "chain.health": {
        counter: { unit: null, attrs: ["chain.health.outcome"], meaning: "a chain health check" },
        distribution: { unit: "millisecond", attrs: ["chain.health.outcome"], meaning: "how long the check took" },
      },
    },
    logs: { "chain.health": { meaning: "a chain health check", attrs: ["chain.health.outcome"] } },
  },
  [SIGNUP],
)
type C = typeof CONTRACT

export type JourneysAreLiteral = Assert<IsEqual<JourneyName<C>, "payoff" | "game" | "game-signup">>
export type ProductEndingsAreLiteral = Assert<IsEqual<EndingName<C, "payoff">, "shown" | "stalled">>
export type FragmentEndingsAreLiteral = Assert<IsEqual<EndingName<C, "game-signup">, "landed" | "failed">>
export type ReservedEndingsAreLiteral = Assert<IsEqual<ReservedEndingName<C>, "interrupted">>
export type StepsKeepTheirPattern = Assert<IsEqual<StepName<C, "game">, "report.submit" | `round.${number}`>>
export type FailureKindsAreLiteral = Assert<IsEqual<FailureKindOf<C>, "clock-drift" | "signup-failed">>
export type LogNamesAreLiteral = Assert<IsEqual<LogName<C>, "chain.health" | "signup.state">>
export type CountersIncludeTheTwoKindName = Assert<IsEqual<MetricName<C, "counter">, "chain.health" | "signup.retries">>
export type DistributionsIncludeTheTwoKindName = Assert<IsEqual<MetricName<C, "distribution">, "rtc.rtt_ms" | "chain.health">>
export type NoGauges = Assert<IsEqual<MetricName<C, "gauge">, never>>
export type DistributionUnit = Assert<IsEqual<UnitOf<C, "rtc.rtt_ms", "distribution">, "millisecond">>
export type TwoKindNameUnit = Assert<IsEqual<UnitOf<C, "chain.health", "distribution">, "millisecond">>
export type CounterHasNoUnit = Assert<IsEqual<UnitOf<C, "chain.health", "counter">, never>>

describe("the name helpers on a composed contract", () => {
  it("is a valid ProductContract whose sections hold the product's and the fragment's names", () => {
    expect(contractProblems(CONTRACT)).toEqual([])
    expect(Object.keys(CONTRACT.journeys)).toEqual(["payoff", "game", "game-signup"])
    expect(Object.keys(CONTRACT.metrics)).toEqual(["rtc.rtt_ms", "chain.health", "signup.retries"])
    expect(Object.keys(CONTRACT.logs)).toEqual(["chain.health", "signup.state"])
    expect(Object.keys(CONTRACT.reservedEndings)).toEqual(["interrupted"])
  })
})
