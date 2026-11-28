// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * A devicehood person who has just signed up reads as a candidate as soon as
 * the sign-up is at best, or on the wire from Jollity, rather than a
 * finality delay later. Every other state stays the finalized read's.
 */
import type { GameRegistration } from "@individuality/shared-records";
import { describe, expect, it } from "vitest";

import { withCandidateOverlay } from "@features/card/hooks/use-candidate-overlay.ts";
import {
  toHumanityCardResult,
  type HumanityCardReadInputs,
  type RawParticipant,
} from "@humanity/shared/card/humanity-card-data.ts";

const record = (phase: GameRegistration["phase"], surface: GameRegistration["surface"] = "chat"): GameRegistration => ({
  gameIndex: 1305,
  phase,
  surface,
  at: 0,
  attempt: 0,
});
const SENT = record("sent");
const BUSY = record("registering");

function participant(overrides: Partial<RawParticipant> = {}): RawParticipant {
  return {
    score: 0,
    streak: { type: "Attended", value: 0 },
    attendance_history: 0,
    credit: 0n,
    cashed_out: false,
    reached_personhood: false,
    has_ever_reached_personhood: false,
    recognition: { type: "NotRecognized", value: undefined },
    ...overrides,
  };
}

function card(overrides: Partial<HumanityCardReadInputs> = {}) {
  return toHumanityCardResult({
    primaryUsername: "Alice.dot",
    ownerAccount: "5Owner",
    gameAccount: "5Candidate",
    rawParticipant: null,
    litePerson: { ring_vrf_key: `0x${"ab".repeat(32)}`, method: { type: "Fee" } },
    membershipStanding: null,
    devicehoodRing: null,
    deviceKeyCheck: null,
    isUpgradedIdentity: false,
    personhoodThreshold: 6,
    absenceGraceRatio: "0x0506",
    ...overrides,
  });
}

describe("withCandidateOverlay", () => {
  it("leaves a devicehood card alone with nothing at best and no sign-up on the wire", () => {
    const devicehood = card();
    expect(withCandidateOverlay(devicehood, null, null)).toBe(devicehood);
    expect(withCandidateOverlay(devicehood, null, BUSY)).toBe(devicehood);
  });

  it("reads the participant at best as the card's", () => {
    const result = withCandidateOverlay(card(), participant({ score: 3, streak: { type: "Attended", value: 2 } }), null);
    expect(result?.kind === "card" && result.state).toEqual({
      kind: "candidate",
      score: 3,
      personhoodThreshold: 6,
      gamesRemaining: 1,
    });
  });

  it.each([
    ["on the wire from the chat", SENT],
    ["on the wire from the app", record("sent", "app")],
    ["landed for the chat", record("registered")],
  ])("shows a fresh candidate once Jollity's sign-up is %s", (_label, registration) => {
    const result = withCandidateOverlay(card(), null, registration);
    expect(result?.kind === "card" && result.state).toEqual({
      kind: "candidate",
      score: 0,
      personhoodThreshold: 6,
      gamesRemaining: 3,
    });
  });

  it("stays devicehood for a sign-up that failed", () => {
    const devicehood = card();
    expect(withCandidateOverlay(devicehood, null, record("failed"))).toBe(devicehood);
  });

  it("prefers the record at best over Jollity's sign-up", () => {
    const result = withCandidateOverlay(card(), participant({ score: 5 }), SENT);
    expect(result?.kind === "card" && result.state.kind === "candidate" && result.state.score).toBe(5);
  });

  it("never touches a card past candidate", () => {
    const member = card({
      rawParticipant: participant({
        score: 6,
        reached_personhood: true,
        has_ever_reached_personhood: true,
        recognition: { type: "Recognized", value: 1n },
        last_attended_game: 1305,
      }),
      membershipStanding: {
        source: "personhood-key",
        personalId: null,
        ringVrfKey: `0x${"ab".repeat(32)}`,
        position: { kind: "included", ringIndex: 0, ringPage: 0, ringPosition: 0 },
        ring: null,
      },
    });
    expect(withCandidateOverlay(member, participant({ score: 7 }), SENT)).toBe(member);
  });

  it("re-reads a candidate's games from the record at best once the chain has scored the game", () => {
    // The finalized read still holds the pre-game record (game 1304, score 3
    // on a streak of 2, threshold 6: one more game), but the game pallet has
    // already applied the attendance at best (#1096) — last_attended_game 1305,
    // score 6. The card must follow the newer record, not the finalized one.
    const finalized = card({
      rawParticipant: participant({
        score: 3,
        streak: { type: "Attended", value: 2 },
        last_attended_game: 1304,
      }),
    });
    expect(finalized.kind === "card" && finalized.state).toEqual({
      kind: "candidate",
      score: 3,
      personhoodThreshold: 6,
      gamesRemaining: 1,
    });
    const scoredAtBest = participant({
      score: 6,
      streak: { type: "Attended", value: 3 },
      attendance_history: 0b111,
      reached_personhood: true,
      has_ever_reached_personhood: true,
      last_attended_game: 1305,
    });
    const result = withCandidateOverlay(finalized, scoredAtBest, null);
    expect(result?.kind === "card" && result.state).toEqual({
      kind: "membership-ready",
      activeWeeks: 3,
      lastAttendedGame: 1305,
      attendanceHistory: 0b111,
      window: 6,
    });
  });

  it("keeps a candidate on the finalized record when best holds no newer game", () => {
    const finalized = card({
      rawParticipant: participant({
        score: 3,
        streak: { type: "Attended", value: 2 },
        last_attended_game: 1305,
      }),
    });
    const sameGameAtBest = participant({
      score: 3,
      streak: { type: "Attended", value: 2 },
      last_attended_game: 1305,
    });
    expect(withCandidateOverlay(finalized, sameGameAtBest, null)).toBe(finalized);
    // A best-block record for an older game must not roll the card back either.
    const olderAtBest = participant({ last_attended_game: 1304 });
    expect(withCandidateOverlay(finalized, olderAtBest, null)).toBe(finalized);
    expect(withCandidateOverlay(finalized, null, null)).toBe(finalized);
  });
});
