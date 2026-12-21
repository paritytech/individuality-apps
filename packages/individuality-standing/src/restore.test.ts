// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import { describe, expect, it } from "vitest"
import { readyToRegister } from "@parity/product-sdk-individuality"
import { AT, chain, NOW_MS, rowsFor, RULE_SETS, TAKING_PART } from "./fixtures.test-support"
import type { GameRead } from "./next-game"
import { restoreReadiness, restoring } from "./restore"
import { playerStanding, type ChainStanding, type StandingRules } from "./standing"

const NOW = 1_800_000_000
const between: GameRead = { kind: "none", lastIndex: 6, next: { startAt: NOW + 3_600 } }
const playing: GameRead = { kind: "game", index: 7, phase: "reporting", startAt: NOW - 60, registrationEndsAt: NOW - 360, playEndsAt: NOW + 600, registered: true, next: null }
const signUpOpen: GameRead = { ...playing, phase: "registration", startAt: NOW + 600, registrationEndsAt: NOW + 300, registered: false }

describe.each(Object.entries(RULE_SETS))("whether a suspended Membership is restored now, on the %s rules", (_, rules: StandingRules) => {
  const rows = rowsFor(rules)
  const of = (overrides: Partial<ChainStanding>, game: GameRead | null = between, standingRules: StandingRules | null = rules) =>
    restoreReadiness(playerStanding(chain(overrides), standingRules, TAKING_PART, NOW_MS), game, NOW)

  it("sends it for a seated member the score suspended, whose score passes the guard, outside a sign-up window", () => {
    expect(of({ row: rows.suspendedReady })).toEqual({ restore: "send" })
    expect(of({ row: rows.suspendedReady }, playing)).toEqual({ restore: "send" })
    // a window whose clock has run out is no window, though the phase still says so
    expect(of({ row: rows.suspendedReady }, { ...signUpOpen, registrationEndsAt: NOW })).toEqual({ restore: "send" })
  })

  it("is the guard the SDK's readyToRegister does not make for a Suspended participant", () => {
    expect(readyToRegister(rows.suspendedReady.participant, rules.personhoodThreshold)).toBe(false)
  })

  it("waits while a sign-up window is open, or the game is unread", () => {
    expect(of({ row: rows.suspendedReady }, signUpOpen)).toEqual({ restore: "wait", on: "sign-up-window" })
    expect(of({ row: rows.suspendedReady }, null)).toEqual({ restore: "wait", on: "game-unread" })
  })

  it("is not sent for anyone else, and says why", () => {
    expect(of({ row: rows.member })).toEqual({ restore: "no", why: "not-suspended" })
    expect(of({ row: rows.qualified })).toEqual({ restore: "no", why: "not-suspended" })
    expect(of({ row: rows.member, ring: "suspended" })).toEqual({ restore: "no", why: "administrative" })
    expect(of({ row: rows.suspendedPlay })).toEqual({ restore: "no", why: "needs-games" })
    expect(of({ row: rows.suspendedPlay }, between, null)).toEqual({ restore: "no", why: "rules-unread" })
    expect(of({ row: rows.suspendedReady, seat: { list: "archived", archivedSince: AT.number - 10 } })).toEqual({ restore: "no", why: "no-seat" })
    expect(of({ row: rows.suspendedReady, seat: { list: "none" } })).toEqual({ restore: "no", why: "no-seat" })
    expect(of({ row: rows.suspendedReady, seat: undefined })).toEqual({ restore: "no", why: "seat-unread" })
  })

  it("sends it for a member who sits out, whose seat is still in Game.Players", () => {
    const standing = playerStanding(chain({ row: rows.suspendedReady }), rules, { state: "opted-out" }, NOW_MS)
    expect(restoreReadiness(standing, between, NOW)).toEqual({ restore: "send" })
  })

  it("reads as restoring exactly when only the game is waited on", () => {
    const standing = (overrides: Partial<ChainStanding>) => playerStanding(chain(overrides), rules, TAKING_PART, NOW_MS)
    expect(restoring(standing({ row: rows.suspendedReady }))).toBe(true)
    expect(restoring(standing({ row: rows.suspendedPlay }))).toBe(false)
    expect(restoring(standing({ row: rows.suspendedReady, seat: { list: "archived", archivedSince: AT.number - 10 } }))).toBe(false)
    expect(restoring(standing({ row: rows.member, ring: "suspended" }))).toBe(false)
    expect(restoring(standing({ row: rows.member }))).toBe(false)
  })
})
