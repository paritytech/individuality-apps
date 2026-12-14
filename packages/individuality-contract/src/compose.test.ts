// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import { describe, expect, it } from "vitest"
import { composeContract, defineFragment } from "./compose"
import { coverageRows, entryIds } from "./ids"
import type { ProductContract, Wire } from "./types"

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
    "game-signup": { meaning: "sign up", steps: ["route"], endings: { landed: { ok: true, meaning: "landed" } } },
  },
  failures: {
    "signup-failed": { meaning: "failed", reasons: [], openReasons: true, expected: { when: "never" }, actionable: { when: "always" } },
  },
  metrics: { "signup.retries": { counter: { unit: null, attrs: [], meaning: "a retry" } } },
  gaps: [{ id: "gap:signup-no-bot", kind: "no-bot", entry: "ending:game-signup/landed", cells: ["exercised"], reason: "no profile signs up twice" }],
})

const NAME_LINK = defineFragment({
  name: "shared-name-link",
  journeys: {
    "name-link": { meaning: "link a name", steps: [], endings: { linked: { ok: true, meaning: "linked" } } },
  },
  logs: { "name-link.state": { meaning: "a state", attrs: [] } },
})

const spec = {
  product: "toy",
  surfaces: ["app"],
  scopeAttrs: ["app.version"],
  reservedEndings: { interrupted: { ok: false, meaning: "the page went away first" } },
  wire: WIRE,
  journeys: {
    game: { meaning: "play", steps: ["report.submit"], stepPatterns: ["round.{n}"], endings: { completed: { ok: true, meaning: "done" } } },
  },
  metrics: {
    "chain.health": {
      counter: { unit: null, attrs: [], meaning: "a check" },
      distribution: { unit: "millisecond", attrs: [], meaning: "how long" },
    },
  },
  spans: { "network.turn-receipt": { op: "network.turn-receipt", meaning: "a receipt", attrs: [] } },
  markers: { "restart-card": { tag: "chain", text: "restart card shown", meaning: "the card showed" } },
  screenText: { join: { text: "Join", meaning: "the join button" } },
  gaps: [{ id: "gap:game-no-machine", kind: "no-machine", entry: "journey:game", cells: ["reached"], reason: "no machine models it" }],
} as const

describe("composeContract", () => {
  it("merges the product's sections with each fragment's, and keeps the spec's own fields", () => {
    const contract = composeContract(spec, [SIGNUP, NAME_LINK])
    expect(contract.version).toBe(1)
    expect(contract.product).toBe("toy")
    expect(contract.surfaces).toEqual(["app"])
    expect(contract.scopeAttrs).toEqual(["app.version"])
    expect(contract.reservedEndings).toBe(spec.reservedEndings)
    expect(contract.wire).toBe(WIRE)
    expect(Object.keys(contract.journeys)).toEqual(["game", "game-signup", "name-link"])
    expect(contract.journeys["game-signup"]).toBe(SIGNUP.journeys["game-signup"])
    expect(Object.keys(contract.failures)).toEqual(["signup-failed"])
    expect(Object.keys(contract.metrics)).toEqual(["chain.health", "signup.retries"])
    expect(Object.keys(contract.logs)).toEqual(["name-link.state"])
    expect(contract.gaps.map((gap) => gap.id)).toEqual(["gap:game-no-machine", "gap:signup-no-bot"])
  })

  it("records the product or the fragment as the origin of every entry id", () => {
    const contract = composeContract(spec, [SIGNUP, NAME_LINK])
    expect(contract.origin).toEqual({
      "journey:game": "product",
      "ending:game/completed": "product",
      "ending:game/interrupted": "product",
      "step:game/report.submit": "product",
      "step:game/round.{n}": "product",
      "journey:game-signup": "shared-signup",
      "ending:game-signup/landed": "shared-signup",
      "ending:game-signup/interrupted": "product",
      "step:game-signup/route": "shared-signup",
      "journey:name-link": "shared-name-link",
      "ending:name-link/linked": "shared-name-link",
      "ending:name-link/interrupted": "product",
      "span:network.turn-receipt": "product",
      "failure:signup-failed": "shared-signup",
      "metric:counter/chain.health": "product",
      "metric:distribution/chain.health": "product",
      "metric:counter/signup.retries": "shared-signup",
      "log:name-link.state": "shared-name-link",
      "marker:restart-card": "product",
      "text:join": "product",
    })
  })

  it("has an origin for exactly the ids entryIds and coverageRows give", () => {
    const contract: ProductContract = composeContract(spec, [SIGNUP, NAME_LINK])
    const ids = new Set<string>([...entryIds(contract), ...coverageRows(contract).map((row) => row.id)])
    expect(Object.keys(contract.origin).sort()).toEqual([...ids].sort())
  })

  it("composes a product with no fragments", () => {
    const contract = composeContract(spec, [])
    expect(Object.keys(contract.journeys)).toEqual(["game"])
    expect(contract.failures).toEqual({})
  })

  it("throws on a name the product and a fragment both declare, naming both", () => {
    const clash = { ...spec, journeys: { ...spec.journeys, "game-signup": SIGNUP.journeys["game-signup"] } }
    expect(() => composeContract(clash, [SIGNUP])).toThrow(`composeContract: journeys "game-signup" is declared by both product and shared-signup`)
  })

  it("throws on a name two fragments declare in one section, naming both", () => {
    const again = defineFragment({ name: "shared-other", metrics: { "signup.retries": { distribution: { unit: "millisecond", attrs: [], meaning: "another kind, same name" } } } })
    expect(() => composeContract(spec, [SIGNUP, again])).toThrow(`composeContract: metrics "signup.retries" is declared by both shared-signup and shared-other`)
  })

  it("lets two sections share a name", () => {
    const logs = defineFragment({ name: "shared-logs", logs: { "chain.health": { meaning: "a check, as a Logs record", attrs: [] } } })
    expect(composeContract(spec, [logs]).origin["log:chain.health"]).toBe("shared-logs")
  })

  it("throws on two fragments with one name, or a fragment named product", () => {
    expect(() => composeContract(spec, [SIGNUP, defineFragment({ name: "shared-signup" })])).toThrow(`composeContract: two parts are named "shared-signup"`)
    expect(() => composeContract(spec, [defineFragment({ name: "product" })])).toThrow(`composeContract: two parts are named "product"`)
  })

  it("throws on every contractProblems() finding, naming the product", () => {
    const broken = { ...spec, journeys: { ...spec.journeys, lobby: { meaning: "wait", steps: [], endings: {} } } }
    expect(() => composeContract(broken, [SIGNUP])).toThrow(`composeContract: the contract of "toy" has 1 problem(s):\n- journey:lobby: declares no endings`)
  })

  it("validates a fragment's gap against the composed contract", () => {
    const stray = defineFragment({ name: "shared-stray", gaps: [{ id: "gap:stray", kind: "no-bot", entry: "journey:lobby", cells: [], reason: "r" }] })
    expect(() => composeContract(spec, [stray])).toThrow(`gap:stray: its entry journey:lobby is not declared`)
  })
})

describe("defineFragment", () => {
  it("returns the fragment it is given", () => {
    expect(defineFragment(SIGNUP)).toBe(SIGNUP)
  })
})
