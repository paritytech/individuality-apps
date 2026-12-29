// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import { describe, expect, it } from "vitest";

import { toHumanityCardParticipant } from "@humanity/shared/card/humanity-card-data.ts";
import { isRegisteredPlayer, toRawParticipant } from "@humanity/shared/chain/runtime-records.ts";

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
  it("hands both runtimes' records on as stored", () => {
    expect(toRawParticipant(PARTICIPANT_3006)).toEqual(PARTICIPANT_3006);
    expect(toRawParticipant(PARTICIPANT_3007)).toEqual(PARTICIPANT_3007);
  });

  it("reads a recognised person the same on both runtimes", () => {
    expect(toHumanityCardParticipant(toRawParticipant(PARTICIPANT_3007))).toEqual(
      toHumanityCardParticipant(toRawParticipant(PARTICIPANT_3006)),
    );
  });

  it("keeps 3_007_000's newly_recognized for the SDK to read", () => {
    const fresh = {
      ...COMMON,
      recognition: { type: "Recognized", value: { id: 11n, newly_recognized: true } },
    };
    expect(toHumanityCardParticipant(toRawParticipant(fresh)).newlyRecognized).toBe(true);
    expect(toHumanityCardParticipant(toRawParticipant(PARTICIPANT_3006)).newlyRecognized).toBe(false);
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
    expect(() => toRawParticipant({ ...COMMON, recognition: 11n })).toThrow(/not an enum/);
    expect(() =>
      toHumanityCardParticipant(toRawParticipant({ ...COMMON, recognition: { type: "Probation" } })),
    ).toThrow();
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
    expect(() => isRegisteredPlayer({ registration: "Registered" })).toThrow(/not an enum/);
    expect(() => isRegisteredPlayer({ registration: { type: "Waitlisted" } })).toThrow(/unknown player registration/);
  });
});
