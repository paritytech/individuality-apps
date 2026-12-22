// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import { describe, expect, it } from "vitest";

import type { HumanityCardState } from "@humanity/shared/card/humanity-card-state.ts";
import { lookOf } from "@humanity/shared/card-looks/look.ts";
import { TENURE_RANKS } from "@humanity/shared/card-looks/tenure.ts";
import { toPocketFaceState } from "@humanity/shared/pocket/pocket-face-state.ts";

type Member = Extract<HumanityCardState, { stage: "member" }>;
type Suspended = Extract<HumanityCardState, { stage: "suspended" }>;

const member = (overrides: Partial<Member> = {}): HumanityCardState =>
  ({
    stage: "member",
    origin: "games",
    atRisk: false,
    tenureGames: 26,
    recent: { history: 0b111, window: 4 },
    seat: "playing",
    activeWeeks: 3,
    lastAttendedGame: 42,
    ...overrides,
  }) as HumanityCardState;

const suspended = (overrides: Partial<Suspended> = {}): HumanityCardState =>
  ({ stage: "suspended", cause: "missed-games", restore: "play", tenureGames: 13, seat: "playing", ...overrides }) as HumanityCardState;

const OUT = { seat: "out", deadline: null, comeBack: null } as const;
const REMOVABLE = { seat: "removable", deadline: { afterBlock: 9, aroundMs: null }, comeBack: null } as const;

describe("toPocketFaceState", () => {
  it("draws a new person's card whether or not the app has set it up", () => {
    expect(toPocketFaceState({ stage: "new", devicehood: true, personhoodThreshold: 5 })).toEqual({ stage: "new" });
    expect(toPocketFaceState({ stage: "new", devicehood: false, personhoodThreshold: 5 })).toEqual({ stage: "new" });
  });

  it("hands a candidate's score and threshold over, whatever their seat", () => {
    const candidate = { stage: "candidate", gamesToMembership: 2, progress: { score: 3, threshold: 5 } } as const;
    expect(toPocketFaceState({ ...candidate, seat: "playing" })).toEqual({ stage: "candidate", score: 3, threshold: 5 });
    expect(toPocketFaceState({ ...candidate, ...OUT })).toEqual({ stage: "candidate", score: 3, threshold: 5 });
  });

  it("hands the tenure to the face of every stage that holds or held Membership", () => {
    expect(toPocketFaceState(member())).toEqual({ stage: "member", tenureGames: 26, mark: null });
    const finishing = { stage: "finishing", step: "ring", reachedPersonhood: true, tenureGames: 8, seat: "playing", activeWeeks: 3, lastAttendedGame: 42, recent: null, atRisk: false } as const;
    // The wait on the ring is not the player's: the card is a member's already.
    expect(toPocketFaceState(finishing)).toEqual({ stage: "member", tenureGames: 8, mark: null });
    expect(toPocketFaceState(suspended())).toEqual({ stage: "suspended", tenureGames: 13, restoring: false });
    // The row is gone with the Membership.
    expect(toPocketFaceState({ stage: "removed" })).toEqual({ stage: "removed", tenureGames: null });
  });

  it("marks a member whose key waits on the ring after a restore at risk, as a member", () => {
    const finishing = { stage: "finishing", step: "ring", reachedPersonhood: true, tenureGames: 8, seat: "playing", activeWeeks: 3, lastAttendedGame: 42, recent: null, atRisk: true } as const;
    expect(toPocketFaceState(finishing)).toEqual({ stage: "member", tenureGames: 8, mark: "at-risk" });
  });

  it("marks a member by the seat first, then by the risk", () => {
    expect(toPocketFaceState(member({ atRisk: true }))).toMatchObject({ mark: "at-risk" });
    expect(toPocketFaceState(member({ atRisk: true, seat: "sitting-out", why: "skipping", held: false } as Partial<Member>))).toMatchObject({ mark: "at-risk" });
    expect(toPocketFaceState(member({ ...OUT } as Partial<Member>))).toMatchObject({ mark: "out" });
    // Out of the games no miss is recorded: the card says not playing, not at risk.
    expect(toPocketFaceState(member({ atRisk: true, ...OUT } as Partial<Member>))).toMatchObject({ mark: "out" });
    expect(toPocketFaceState(member({ ...REMOVABLE } as Partial<Member>))).toMatchObject({ mark: "removable" });
    // The grace window unread: no claim either way.
    expect(toPocketFaceState(member({ atRisk: null }))).toMatchObject({ mark: null });
  });

  it("says restoring only for a restore that is sent: ready, and still seated among the players", () => {
    expect(toPocketFaceState(suspended({ restore: "ready" }))).toMatchObject({ restoring: true });
    expect(toPocketFaceState(suspended({ restore: "ready", seat: "sitting-out", why: "opted-out", held: false } as Partial<Suspended>))).toMatchObject({ restoring: true });
    // Out of the games nothing is sent until they sign up again.
    expect(toPocketFaceState(suspended({ restore: "ready", ...OUT } as Partial<Suspended>))).toMatchObject({ restoring: false });
    expect(toPocketFaceState(suspended({ restore: "play" }))).toMatchObject({ restoring: false });
    expect(toPocketFaceState(suspended({ restore: null, cause: "administrative" }))).toMatchObject({ restoring: false });
  });

  it("ranks the face by the tenure, not by the streak", () => {
    const face = toPocketFaceState(member({ activeWeeks: 0, tenureGames: 52 }));
    expect(lookOf(face).rank?.id).toBe("veteran");
  });

  it("reads a stored state whose tenure is no count of games as one whose tenure is not known", () => {
    const stored = [member({ tenureGames: undefined }), suspended({ tenureGames: undefined }), member({ tenureGames: "52" as unknown as number })];
    for (const state of stored) {
      const face = toPocketFaceState(state);
      expect(face).toEqual(expect.objectContaining({ tenureGames: null }));
      expect(lookOf(face).rank).toBeNull();
    }
  });

  it("hands on a tenure of no games, which is the first rank", () => {
    const face = toPocketFaceState(member({ tenureGames: 0 }));
    expect(face).toEqual(expect.objectContaining({ tenureGames: 0 }));
    expect(lookOf(face).rank?.id).toBe(TENURE_RANKS[0]!.id);
  });
});
