// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import { describe, expect, it } from "vitest"
import { readyToRegister } from "@parity/product-sdk-individuality"
import { AT, chain, NOW_MS, rowsFor, RULE_SETS, TAKING_PART } from "./fixtures.test-support"
import { restoreReadiness, restoring } from "./restore"
import { playerStanding, type ChainStanding, type StandingRules } from "./standing"

describe.each(Object.entries(RULE_SETS))("whether a suspended Membership is restored now, on the %s rules", (_, rules: StandingRules) => {
  const rows = rowsFor(rules)
  const of = (overrides: Partial<ChainStanding>, signUpOnItsWay: boolean | null = false, standingRules: StandingRules | null = rules) =>
    restoreReadiness(playerStanding(chain(overrides), standingRules, TAKING_PART, NOW_MS), signUpOnItsWay)

  it("sends it as soon as no sign-up is on its way, a sign-up window open or not", () => {
    expect(of({ row: rows.suspendedReady })).toEqual({ restore: "send" })
    expect(of({ row: rows.suspendedReady, seat: { list: "players", registration: "Registered" } })).toEqual({ restore: "send" })
  })

  it("is the guard the SDK's readyToRegister does not make for a Suspended participant", () => {
    expect(readyToRegister(rows.suspendedReady.participant, rules.personhoodThreshold)).toBe(false)
  })

  it("waits only while a sign-up of any surface is on its way, or the records that say so are unread", () => {
    expect(of({ row: rows.suspendedReady }, true)).toEqual({ restore: "wait", on: "sign-up" })
    expect(of({ row: rows.suspendedReady }, null)).toEqual({ restore: "wait", on: "sign-up-unread" })
  })

  it("is not sent for anyone else, and says why", () => {
    expect(of({ row: rows.member })).toEqual({ restore: "no", why: "not-suspended" })
    expect(of({ row: rows.qualified })).toEqual({ restore: "no", why: "not-suspended" })
    expect(of({ row: rows.member, ring: "suspended" })).toEqual({ restore: "no", why: "administrative" })
    expect(of({ row: rows.suspendedPlay })).toEqual({ restore: "no", why: "needs-games" })
    expect(of({ row: rows.suspendedPlay }, false, null)).toEqual({ restore: "no", why: "rules-unread" })
    // parked: ready is unreachable on the runtime, so it reads play
    expect(of({ row: rows.suspendedReady, seat: { list: "archived", archivedSince: AT.number - 10 } })).toEqual({ restore: "no", why: "needs-games" })
    expect(of({ row: rows.suspendedReady, seat: { list: "none" } })).toEqual({ restore: "no", why: "no-seat" })
    expect(of({ row: rows.suspendedReady, seat: undefined })).toEqual({ restore: "no", why: "seat-unread" })
  })

  it("sends it for a member who sits out, whose seat is still in Game.Players", () => {
    const standing = playerStanding(chain({ row: rows.suspendedReady }), rules, { state: "opted-out" }, NOW_MS)
    expect(restoreReadiness(standing, false)).toEqual({ restore: "send" })
  })

  it("reads as restoring exactly when only a sign-up is waited on", () => {
    const standing = (overrides: Partial<ChainStanding>) => playerStanding(chain(overrides), rules, TAKING_PART, NOW_MS)
    expect(restoring(standing({ row: rows.suspendedReady }))).toBe(true)
    expect(restoring(standing({ row: rows.suspendedPlay }))).toBe(false)
    expect(restoring(standing({ row: rows.suspendedReady, seat: { list: "archived", archivedSince: AT.number - 10 } }))).toBe(false)
    expect(restoring(standing({ row: rows.member, ring: "suspended" }))).toBe(false)
    expect(restoring(standing({ row: rows.member }))).toBe(false)
  })
})
