// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import { describe, expect, it } from "vitest"
import { composeContract, defineFragment } from "./compose"
import { endingsFor, type DeclaredEndings } from "./endings"
import type { Wire } from "./types"

// Each `@ts-expect-error` below is a compile-time test: if the type stops rejecting the
// mistake, the directive is unused and `npm run typecheck -w @individuality/contract` fails
// with TS2578. The same calls also run, and must throw, so a caller that casts past the
// types is still stopped.

const WIRE = {
  journeys: { rootOp: "journey.{journey}", rootName: "journey.{journey}", endingKey: "journey.outcome", stepOp: "{journey}.{step}", stepName: "{step}" },
  failures: null,
  metrics: null,
  logs: null,
  testTag: null,
  userKey: null,
} as const satisfies Wire

const SIGNUP = defineFragment({
  name: "shared-signup",
  journeys: {
    "game-signup": {
      meaning: "the player signs up for the next game",
      steps: [],
      endings: { landed: { ok: true, meaning: "the sign-up landed" }, failed: { ok: false, meaning: "it did not" } },
    },
  },
})

const CONTRACT = composeContract(
  {
    product: "toy",
    surfaces: ["app"],
    scopeAttrs: [],
    reservedEndings: { interrupted: { ok: false, meaning: "the page went away first" } },
    wire: WIRE,
    journeys: {
      payoff: {
        meaning: "the game's payoff is shown",
        steps: [],
        endings: { shown: { ok: true, meaning: "the payoff showed" }, stalled: { ok: false, meaning: "it did not" } },
      },
    },
  },
  [SIGNUP],
)

type PayoffState = "loading" | "shown" | "stalled"
type PayoffObservation = { commands: readonly string[] }

/** the ending a transition into `after` reached: here, the state key itself when it is an ending */
const payoffEnding = (_observation: PayoffObservation, after: PayoffState): "shown" | "stalled" | null =>
  after === "shown" || after === "stalled" ? after : null

describe("endingsFor", () => {
  it("builds the framework's DeclaredEndings from a complete split", () => {
    const declared: DeclaredEndings<PayoffObservation, PayoffState> = endingsFor(CONTRACT, "payoff")({
      reached: ["shown", "stalled"],
      outside: { interrupted: "set by the page-lifecycle hook, not by the machine" },
      endingOf: payoffEnding,
    })
    expect(declared.journey).toBe("payoff")
    expect(declared.endings).toEqual(["shown", "stalled"])
    expect(declared.outside).toEqual({ interrupted: "set by the page-lifecycle hook, not by the machine" })
    expect(declared.endingOf({ commands: [] }, "stalled")).toBe("stalled")
    expect(declared.endingOf({ commands: [] }, "loading")).toBeNull()
  })

  it("types a fragment's journey like the product's own", () => {
    const declared = endingsFor(CONTRACT, "game-signup")({
      reached: ["landed"],
      outside: { failed: "no failure is modelled", interrupted: "set by the runtime" },
      endingOf: (_observation: unknown, after: string) => (after === "done" ? "landed" : null),
    })
    expect(declared.endings).toEqual(["landed"])
    expect(Object.keys(declared.outside).sort()).toEqual(["failed", "interrupted"])
  })

  it("rejects an outside list that misses an ending (TS2741)", () => {
    expect(() =>
      endingsFor(CONTRACT, "payoff")({
        reached: ["shown", "stalled"],
        // @ts-expect-error TS2741: `interrupted` is neither reached nor outside
        outside: {},
        endingOf: payoffEnding,
      }),
    ).toThrow(`endingsFor(payoff): "interrupted" is neither reached nor outside`)
  })

  it("rejects an outside key the journey does not have (TS2353)", () => {
    expect(() =>
      endingsFor(CONTRACT, "payoff")({
        reached: ["shown", "stalled"],
        outside: {
          interrupted: "set by the runtime",
          // @ts-expect-error TS2353: `landed` is another journey's ending
          landed: "not this journey's",
        },
        endingOf: payoffEnding,
      }),
    ).toThrow(`endingsFor(payoff): "landed" is not an ending of the journey`)
  })

  it("rejects a journey the contract does not declare (TS2345)", () => {
    expect(() =>
      // @ts-expect-error TS2345: not a journey of the contract
      endingsFor(CONTRACT, "no-such-journey"),
    ).toThrow(`endingsFor: "no-such-journey" is not a journey of the contract of "toy"`)
  })

  it("rejects a reached name the journey does not have (TS2322)", () => {
    expect(() =>
      endingsFor(CONTRACT, "payoff")({
        // @ts-expect-error TS2322: `landed` is another journey's ending
        reached: ["shown", "landed"],
        outside: { interrupted: "set by the runtime" },
        endingOf: payoffEnding,
      }),
    ).toThrow(`endingsFor(payoff): "landed" is not an ending of the journey`)
  })

  it("throws when reached repeats a name, which the type cannot see", () => {
    expect(() =>
      endingsFor(CONTRACT, "payoff")({
        reached: ["shown", "shown", "stalled"],
        outside: { interrupted: "set by the runtime" },
        endingOf: payoffEnding,
      }),
    ).toThrow(`endingsFor(payoff): "shown" is listed twice in reached`)
  })

  it("throws when an ending is both reached and outside, past a cast", () => {
    const outside = { interrupted: "set by the runtime", shown: "contradicts reached" } as { interrupted: string }
    expect(() =>
      endingsFor(CONTRACT, "payoff")({ reached: ["shown", "stalled"], outside, endingOf: payoffEnding }),
    ).toThrow(`endingsFor(payoff): "shown" is both reached and outside`)
  })
})
