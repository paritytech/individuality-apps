// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * The failure policy a contract declares, as functions: whether a failure is
 * expected (the player's own "no") and whether one occurrence is worth an
 * issue. The defaults for a kind the contract does not declare are the
 * runtime's: not expected, and actionable.
 */
import type { ActionableRule, FailureDecl, ProductContract, ReasonRule } from "./types"

/** Whether the rule holds for this reason. `last-segment-in` reads the text after the last
 *  separator, or the whole reason when it has none. */
export function ruleHolds(rule: ReasonRule, reason: string): boolean {
  switch (rule.when) {
    case "always":
      return true
    case "never":
      return false
    case "reason-in":
      return rule.reasons.includes(reason)
    case "reason-not-in":
      return !rule.reasons.includes(reason)
    case "last-segment-in": {
      const at = reason.lastIndexOf(rule.separator)
      return rule.reasons.includes(at < 0 ? reason : reason.slice(at + rule.separator.length))
    }
  }
}

/** The kind's declaration; an own key only, so a kind named like an Object method
 *  ("toString") is unknown. */
function failureOf(contract: ProductContract, kind: string): FailureDecl | undefined {
  return Object.prototype.hasOwnProperty.call(contract.failures, kind) ? contract.failures[kind] : undefined
}

/** Unknown kind -> false (failure-policy.ts:28-29 default). */
export function isExpectedBy(contract: ProductContract, kind: string, reason: string): boolean {
  const decl = failureOf(contract, kind)
  return decl ? ruleHolds(decl.expected, reason) : false
}

/** Unknown kind -> true (failures.ts:72-73 default). "not-expected" -> !isExpectedBy. */
export function isActionableBy(contract: ProductContract, kind: string, reason: string): boolean {
  const decl = failureOf(contract, kind)
  return decl ? actionableHolds(decl.actionable, ruleHolds(decl.expected, reason), reason) : true
}

/** `not-expected` is the negation of `expected`; any other rule is read from the reason alone. */
export function actionableHolds(rule: ActionableRule, expected: boolean, reason: string): boolean {
  return rule.when === "not-expected" ? !expected : ruleHolds(rule, reason)
}
