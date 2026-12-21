// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * A devicehood person who has just signed up reads as a candidate as soon as
 * the sign-up is at best, or on the wire from Jollity, rather than a
 * finality delay later. A candidate reads the game the chain has already
 * scored the same way. Every other state stays the finalized read's.
 */
import type { GameRegistration } from "@individuality/shared-records";
import { afterEach, describe, expect, it, vi } from "vitest";

import { useCandidateOverlay, withCandidateOverlay } from "@features/card/hooks/use-candidate-overlay.ts";
import {
  toChainRow,
  toHumanityCardResult,
  type HumanityCardReadInputs,
  type RawParticipant,
} from "@humanity/shared/card/humanity-card-data.ts";
import type { HumanityCardResult } from "@humanity/shared/card/read-humanity-card.ts";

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

/** The finalized card read: `rawParticipant` is the score row under the game account, none by default. */
function card({ rawParticipant = null, ...overrides }: Partial<HumanityCardReadInputs> & { rawParticipant?: RawParticipant | null } = {}) {
  return toHumanityCardResult({
    primaryUsername: "Alice.dot",
    ownerAccount: "5Owner",
    gameAccount: "5Candidate",
    standing: {
      at: { hash: "0xf17a", number: 500, timestampMs: 1_800_000_000_000 },
      row: rawParticipant === null ? null : toChainRow(rawParticipant),
      // the finalized read sees the seat a finality delay after the sign-up
      seat: rawParticipant === null ? { list: "none" } : { list: "players", registration: "Registered" },
      ring: null,
    },
    rules: { personhoodThreshold: 6, absence: { allowedMisses: 5, window: 6 }, kickoutDelayBlocks: 1_000, blockTimeMs: null },
    litePerson: { ring_vrf_key: `0x${"ab".repeat(32)}`, method: { type: "Fee" } },
    membershipStanding: null,
    devicehoodRing: null,
    deviceKeyCheck: null,
    isUpgradedIdentity: false,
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
    expect(result?.kind === "card" && result.state).toMatchObject({
      stage: "candidate",
      progress: { score: 3, threshold: 6 },
      gamesToMembership: 1,
    });
  });

  it.each([
    ["on the wire from the chat", SENT],
    ["on the wire from the app", record("sent", "app")],
    ["landed for the chat", record("registered")],
  ])("shows a fresh candidate once Jollity's sign-up is %s", (_label, registration) => {
    const result = withCandidateOverlay(card(), null, registration);
    expect(result?.kind === "card" && result.state).toMatchObject({
      stage: "candidate",
      progress: { score: 0, threshold: 6 },
      gamesToMembership: 3,
    });
  });

  it("stays devicehood for a sign-up that failed", () => {
    const devicehood = card();
    expect(withCandidateOverlay(devicehood, null, record("failed"))).toBe(devicehood);
  });

  it("prefers the record at best over Jollity's sign-up", () => {
    const result = withCandidateOverlay(card(), participant({ score: 5 }), SENT);
    expect(result?.kind === "card" && result.state.stage === "candidate" && result.state.progress?.score).toBe(5);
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
    expect(finalized.kind === "card" && finalized.state).toMatchObject({
      stage: "candidate",
      progress: { score: 3, threshold: 6 },
      gamesToMembership: 1,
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
    // Cleared the threshold: finishing, its key still to be sent.
    expect(result?.kind === "card" && result.state).toMatchObject({
      stage: "finishing",
      step: "register",
      activeWeeks: 3,
      lastAttendedGame: 1305,
      recent: { history: 0b111, window: 6 },
      // The record at best has no tenure field, as on a runtime without it.
      tenureGames: null,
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

type BestQuery = {
  queryKey: readonly unknown[];
  enabled: boolean;
};

const hookMocks = vi.hoisted(() => ({
  queries: [] as BestQuery[],
}));

vi.mock("@tanstack/react-query", () => ({
  useQuery: (query: BestQuery) => {
    hookMocks.queries.push(query);
    return { data: undefined, error: null, isPending: false };
  },
}));
vi.mock("@features/card/hooks/use-game-registration.ts", () => ({
  useGameRegistration: () => ({ data: null }),
}));
vi.mock("@humanity/shared/chain/client.ts", () => ({
  getPeopleClient: vi.fn(),
}));
vi.mock("react", () => ({
  useMemo: <T,>(factory: () => T) => factory(),
}));

function bestQuery(): BestQuery {
  const query = hookMocks.queries.at(-1);
  if (query == null) throw new Error("the participant-best query was not created");
  return query;
}

afterEach(() => {
  hookMocks.queries.length = 0;
});

describe("useCandidateOverlay watching", () => {
  const asCard = (result: ReturnType<typeof card>): HumanityCardResult =>
    result as unknown as HumanityCardResult;

  it("polls the participant at best for a candidate, and not for a member", () => {
    const candidateCard = asCard(
      card({
        rawParticipant: participant({ score: 3, streak: { type: "Attended", value: 2 }, last_attended_game: 1304 }),
      }),
    );
    useCandidateOverlay(candidateCard, true);
    expect(bestQuery()).toMatchObject({
      queryKey: ["chain", "participant-best", "5Candidate"],
      enabled: true,
    });

    hookMocks.queries.length = 0;
    const memberCard = asCard(
      card({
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
      }),
    );
    useCandidateOverlay(memberCard, true);
    expect(bestQuery().enabled).toBe(false);
  });
});
