// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import { describe, expect, it, vi } from "vitest";

import { toHumanityCardParticipant } from "@humanity/shared/card/humanity-card-data.ts";
import { gamePlayerCount, isRegisteredPlayer, tapGameRecord, toRawParticipant } from "@humanity/shared/chain/runtime-records.ts";

// Records as the untyped API decodes them, taken from both live networks on
// 17 December 2026: paseo-next-v2 at runtime 3_006_000, Previewnet at 3_007_000.
const COMMON = {
  score: 0,
  streak: { type: "Absent", value: 5 },
  attendance_history: 32,
  credit: 0n,
  cashed_out: false,
  reached_personhood: true,
  has_ever_reached_personhood: true,
  last_attended_game: 410,
  attended_games_while_recognized: 5,
};
const PARTICIPANT_3006 = { ...COMMON, recognition: { type: "Recognized", value: 11n } };
const PARTICIPANT_3007 = {
  ...COMMON,
  recognition: { type: "Recognized", value: { id: 11n, newly_recognized: false } },
};

describe("toRawParticipant", () => {
  it("reads a recognised person the same on both runtimes", () => {
    expect(toRawParticipant(PARTICIPANT_3007)).toEqual(PARTICIPANT_3006);
    expect(toRawParticipant(PARTICIPANT_3006)).toEqual(PARTICIPANT_3006);
    expect(toHumanityCardParticipant(toRawParticipant(PARTICIPANT_3007))).toEqual(
      toHumanityCardParticipant(PARTICIPANT_3006),
    );
  });

  it("passes the other recognition variants through", () => {
    for (const recognition of [
      { type: "NotRecognized", value: undefined },
      { type: "ExternallyRecognized", value: undefined },
      { type: "Suspended", value: 7n },
    ]) {
      expect(toRawParticipant({ ...COMMON, recognition }).recognition).toEqual(recognition);
    }
  });

  it("fails loudly on a shape neither runtime has", () => {
    expect(() => toRawParticipant(null)).toThrow(/not a participant/);
    expect(() => toRawParticipant({ ...COMMON })).toThrow(/not a participant/);
    expect(() =>
      toRawParticipant({ ...COMMON, recognition: { type: "Recognized", value: { newly_recognized: true } } }),
    ).toThrow(/no personal id/);
  });
});

describe("isRegisteredPlayer", () => {
  it("reads 3_006_000's registered flag", () => {
    expect(isRegisteredPlayer({ first_game: 428, registered: true })).toBe(true);
    expect(isRegisteredPlayer({ first_game: 428, registered: false })).toBe(false);
  });

  it("reads 3_007_000's registration enum", () => {
    expect(isRegisteredPlayer({ first_game: 464, registration: { type: "Registered" } })).toBe(true);
    expect(isRegisteredPlayer({ first_game: 464, registration: { type: "NotRegistered" } })).toBe(false);
    expect(isRegisteredPlayer({ first_game: 464, registration: { type: "Unregistered" } })).toBe(false);
  });

  it("fails loudly on a shape neither runtime has", () => {
    expect(() => isRegisteredPlayer({ first_game: 1 })).toThrow(/no registration/);
    expect(() => isRegisteredPlayer({ registration: { type: "Waitlisted" } })).toThrow(/unknown registration/);
  });
});

// `Game.Game` as the untyped API decodes it, through one game on Previewnet
// (runtime 3_007_000, game 490) and on paseo-next-v2 (3_006_000).
const GAME_STATES = {
  registration: { type: "Registration", value: { next_player_index: 599 } },
  shuffleInsert: { type: "Shuffle", value: { step: { type: "Step1Insert", value: {} } } },
  shuffleRetrieve: {
    type: "Shuffle",
    value: { step: { type: "Step2Retrieve", value: { next_player_index: 485, phase: { type: "Recognized" } } } },
  },
  reporting: { type: "Reporting", value: { player_count: 599 } },
  processing: {
    type: "PlayerProcess",
    value: {
      step: { type: "Step1ProcessPlayers", value: { last_iteration: { type: "Account", value: "5Eby" }, player_count: 599 } },
    },
  },
};
const gameRecord = (state: unknown) => ({ index: 490, state, registration_ends: 1, game_date: 2, report_ends: 3 });

describe("gamePlayerCount", () => {
  it.each<[string, unknown, number | null]>([
    ["the sign-ups of an open game", gameRecord(GAME_STATES.registration), 599],
    ["a game that opened with no one in", gameRecord({ type: "Registration", value: { next_player_index: 0 } }), 0],
    ["no count in the shuffle", gameRecord(GAME_STATES.shuffleInsert), null],
    ["no count from the index the shuffle walks the players with", gameRecord(GAME_STATES.shuffleRetrieve), null],
    ["the players of a game that plays", gameRecord(GAME_STATES.reporting), 599],
    ["the players while the chain processes them", gameRecord(GAME_STATES.processing), 599],
    ["no count for a state it does not know", gameRecord({ type: "Lobby", value: { player_count: 4 } }), null],
    ["no count for a count that is not a whole number", gameRecord({ type: "Reporting", value: { player_count: 4.5 } }), null],
    ["no count for a negative count", gameRecord({ type: "Reporting", value: { player_count: -1 } }), null],
    ["no count for no game", undefined, null],
  ])("reads %s", (_case, record, count) => {
    expect(gamePlayerCount(record)).toBe(count);
  });
});

describe("tapGameRecord", () => {
  it("keeps the record the read of Game.Game returned, and returns it unchanged", async () => {
    const record = gameRecord(GAME_STATES.registration);
    const getValue = vi.fn(async (_at?: unknown) => record);
    const chain = { individuality: { query: { Game: { Game: { getValue }, GameIndex: { getValue: async () => 490 } } } }, raw: {} };

    const tapped = tapGameRecord(chain);
    const read = await tapped.chain.individuality.query.Game.Game.getValue({ at: "finalized" });

    expect(read).toBe(record);
    expect(getValue).toHaveBeenCalledWith({ at: "finalized" });
    expect(tapped.record()).toBe(record);
    expect(await tapped.chain.individuality.query.Game.GameIndex.getValue()).toBe(490);
    expect(tapped.chain.raw).toBe(chain.raw);
  });

  it("keeps nothing until the record is read, and passes a chain with no individuality through", () => {
    const chain = { individuality: { query: { Game: { Game: { getValue: async () => null } } } } };
    expect(tapGameRecord(chain).record()).toBeUndefined();
    const bare = { raw: {} };
    expect(tapGameRecord(bare).chain).toBe(bare);
    expect(tapGameRecord(bare).record()).toBeUndefined();
  });
});
