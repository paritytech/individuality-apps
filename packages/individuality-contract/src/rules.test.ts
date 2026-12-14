// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import { describe, expect, it } from "vitest"
import { actionableHolds, isActionableBy, isExpectedBy, ruleHolds } from "./rules"
import type { ActionableRule, FailureDecl, ProductContract, ReasonRule } from "./types"

/** A contract with only failures declared. */
function withFailures(failures: Readonly<Record<string, FailureDecl>>): ProductContract {
  return {
    version: 1,
    product: "sample",
    surfaces: ["app"],
    scopeAttrs: [],
    reservedEndings: {},
    wire: {
      journeys: { rootOp: "journey.{journey}", rootName: "journey.{journey}", endingKey: "journey.outcome", stepOp: null, stepName: null },
      failures: null,
      metrics: null,
      logs: null,
      testTag: null,
      userKey: null,
    },
    journeys: {},
    failures,
    metrics: {},
    spans: {},
    logs: {},
    markers: {},
    screenText: {},
    gaps: [],
    origin: {},
  }
}

function failure(expected: ReasonRule, actionable: ActionableRule): FailureDecl {
  return { meaning: "a failure", reasons: [], openReasons: true, expected, actionable }
}

/** Each rule kind as a product declares it; the shapes follow the rules Jollity's
 *  lib/telemetry/failure-policy.ts (isExpected) and lib/telemetry/failures.ts (isActionable) hold. */
const CONTRACT = withFailures({
  "permission-refused": failure({ when: "last-segment-in", separator: ".", reasons: ["denied", "blocked", "busy", "no-camera", "timeout"] }, { when: "not-expected" }),
  "camera-unavailable": failure({ when: "reason-in", reasons: ["denied"] }, { when: "reason-not-in", reasons: ["denied", "timeout"] }),
  "claim-failed": failure({ when: "reason-in", reasons: ["cancelled"] }, { when: "always" }),
  "turn-unavailable": failure({ when: "never" }, { when: "reason-in", reasons: ["bad-request", "proof-failed"] }),
  "mesh-isolated": failure({ when: "never" }, { when: "never" }),
  "render-crash": failure({ when: "never" }, { when: "always" }),
  "signup-failed": failure({ when: "reason-in", reasons: ["signing-refused", "not-eligible"] }, { when: "not-expected" }),
  "draw-skipped": failure({ when: "always" }, { when: "never" }),
})

describe("ruleHolds", () => {
  it("always and never ignore the reason", () => {
    for (const reason of ["", "denied", "a.b"]) {
      expect(ruleHolds({ when: "always" }, reason)).toBe(true)
      expect(ruleHolds({ when: "never" }, reason)).toBe(false)
    }
  })

  it("reason-in and reason-not-in compare the whole reason", () => {
    const listed = { reasons: ["denied", "timeout"] }
    expect(ruleHolds({ when: "reason-in", ...listed }, "denied")).toBe(true)
    expect(ruleHolds({ when: "reason-in", ...listed }, "camera.denied")).toBe(false)
    expect(ruleHolds({ when: "reason-in", ...listed }, "")).toBe(false)
    expect(ruleHolds({ when: "reason-in", reasons: [] }, "denied")).toBe(false)
    expect(ruleHolds({ when: "reason-not-in", ...listed }, "timeout")).toBe(false)
    expect(ruleHolds({ when: "reason-not-in", ...listed }, "busy")).toBe(true)
    expect(ruleHolds({ when: "reason-not-in", reasons: [] }, "busy")).toBe(true)
  })

  it("last-segment-in reads the text after the last separator", () => {
    const rule: ReasonRule = { when: "last-segment-in", separator: ".", reasons: ["denied"] }
    expect(ruleHolds(rule, "camera.denied")).toBe(true)
    expect(ruleHolds(rule, "host.camera.denied")).toBe(true)
    expect(ruleHolds(rule, ".denied")).toBe(true)
    expect(ruleHolds(rule, "denied.camera")).toBe(false)
    expect(ruleHolds(rule, "camera.")).toBe(false)
  })

  it("last-segment-in reads a reason without the separator whole (failure-policy.ts:15 slices from lastIndexOf + 1 = 0)", () => {
    const rule: ReasonRule = { when: "last-segment-in", separator: ".", reasons: ["denied"] }
    expect(ruleHolds(rule, "denied")).toBe(true)
    expect(ruleHolds(rule, "refused")).toBe(false)
  })

  it("last-segment-in skips the whole of a separator longer than one character", () => {
    const rule: ReasonRule = { when: "last-segment-in", separator: ": ", reasons: ["busy"] }
    expect(ruleHolds(rule, "host: busy")).toBe(true)
    expect(ruleHolds(rule, "host: camera: busy")).toBe(true)
    expect(ruleHolds(rule, "busy")).toBe(true)
    expect(ruleHolds(rule, "host:busy")).toBe(false)
  })
})

describe("isExpectedBy and isActionableBy", () => {
  it.each([
    // kind, reason, expected, actionable
    ["permission-refused", "camera.denied", true, false],
    ["permission-refused", "denied", true, false],
    ["permission-refused", "microphone.timeout", true, false],
    ["permission-refused", "camera.error", false, true],
    ["permission-refused", "denied.camera", false, true],
    ["camera-unavailable", "denied", true, false],
    ["camera-unavailable", "timeout", false, false],
    ["camera-unavailable", "in-use", false, true],
    // expected and still actionable: the rules are independent unless the actionable one is not-expected
    ["claim-failed", "cancelled", true, true],
    ["claim-failed", "rejected", false, true],
    ["turn-unavailable", "bad-request", false, true],
    ["turn-unavailable", "proof-failed", false, true],
    ["turn-unavailable", "timeout", false, false],
    ["mesh-isolated", "no-peers", false, false],
    ["render-crash", "TypeError", false, true],
    ["signup-failed", "signing-refused", true, false],
    ["signup-failed", "not-eligible", true, false],
    ["signup-failed", "chain-error", false, true],
    ["draw-skipped", "no-ticket", true, false],
  ] as const)("%s with reason %j: expected %s, actionable %s", (kind, reason, expected, actionable) => {
    expect(isExpectedBy(CONTRACT, kind, reason)).toBe(expected)
    expect(isActionableBy(CONTRACT, kind, reason)).toBe(actionable)
  })

  it("not-expected is exactly the negation of the expected rule", () => {
    for (const kind of ["permission-refused", "signup-failed"]) {
      for (const reason of ["", "denied", "camera.denied", "camera.error", "signing-refused", "not-eligible", "chain-error"]) {
        expect(isActionableBy(CONTRACT, kind, reason)).toBe(!isExpectedBy(CONTRACT, kind, reason))
      }
    }
  })

  it.each(["no-such-kind", "", "toString", "constructor", "__proto__", "hasOwnProperty"])(
    "an undeclared kind %j is not expected and is actionable",
    (kind) => {
      expect(isExpectedBy(CONTRACT, kind, "denied")).toBe(false)
      expect(isActionableBy(CONTRACT, kind, "denied")).toBe(true)
    },
  )
})

describe("actionableHolds", () => {
  it("not-expected reads only the expected flag", () => {
    expect(actionableHolds({ when: "not-expected" }, true, "anything")).toBe(false)
    expect(actionableHolds({ when: "not-expected" }, false, "anything")).toBe(true)
  })

  it("any other rule reads only the reason", () => {
    const rule: ActionableRule = { when: "reason-in", reasons: ["bad-request"] }
    for (const expected of [true, false]) {
      expect(actionableHolds(rule, expected, "bad-request")).toBe(true)
      expect(actionableHolds(rule, expected, "timeout")).toBe(false)
      expect(actionableHolds({ when: "always" }, expected, "timeout")).toBe(true)
      expect(actionableHolds({ when: "never" }, expected, "timeout")).toBe(false)
    }
  })
})
