// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * The card's state is the shared standing (`@individuality/standing`), whose
 * own tests hold the machine: every stage, seat and transition, on two rule
 * sets. These tests hold what Humanity puts around it: that the card hands
 * the standing through untouched, the split of a new person by the lite
 * ring, the streak, the choice and the clock it is derived with, and the
 * guard on a row that sits under an alias.
 *
 * The card stays ring-first: the Membership ring is what Membership *is*,
 * and the score is one road into it. The rows that surprise are written out,
 * because they are the ones a future change would quietly get wrong.
 */
import { describe, expect, it } from "vitest";
import { playerStanding, type ChainSeat, type ChainStanding, type StandingRules } from "@individuality/standing";

import {
  CHOICE_UNREAD,
  cardStateTag,
  deriveHumanityCardState,
  isHumanityCardState,
  type HumanityCardSnapshot,
} from "@humanity/shared/card/humanity-card-state.ts";
import type { PersonhoodParticipant } from "@humanity/shared/chain/individuality.ts";
import type { RingPosition } from "@humanity/shared/chain/ring-membership.ts";

const NOW_MS = 1_800_000_000_000;
const AT = { hash: "0xb10c", number: 10_000_000, timestampMs: NOW_MS };
const RULES: StandingRules = {
  personhoodThreshold: 5,
  absence: { allowedMisses: 1, window: 8 },
  kickoutDelayBlocks: 1_000,
  blockTimeMs: 6_000,
};
const PLAYERS: ChainSeat = { list: "players", registration: "NotRegistered" };

/** Recognized, at personhood, fully attended for the last 8 games. */
const participant = (overrides: Partial<PersonhoodParticipant> = {}): PersonhoodParticipant => ({
  score: 7,
  streak: { tag: "Attended", count: 4 },
  attendanceHistory: 0b1111_1111,
  reachedPersonhood: true,
  hasEverReachedPersonhood: true,
  recognition: "Recognized",
  newlyRecognized: false,
  lastAttendedGame: 42,
  ...overrides,
});

const chain = (overrides: Partial<ChainStanding> = {}): ChainStanding => ({
  at: AT,
  row: { participant: participant(), tenureGames: 20 },
  seat: PLAYERS,
  ring: null,
  ...overrides,
});

/** A recognized member with both rings silent; override per test. */
const snapshot = (overrides: Partial<HumanityCardSnapshot> = {}, chainOverrides: Partial<ChainStanding> = {}): HumanityCardSnapshot => ({
  isLitePerson: false,
  isUpgradedIdentity: false,
  chain: chain(chainOverrides),
  rules: RULES,
  devicehoodRing: null,
  ...overrides,
});

const row = (overrides: Partial<PersonhoodParticipant> = {}, tenureGames: number | null = 20) => ({
  participant: participant(overrides),
  tenureGames,
});

const INCLUDED: RingPosition = { kind: "included", ringIndex: 0, ringPage: 0, ringPosition: 0 };
const ONBOARDING: RingPosition = { kind: "onboarding", queuePage: 0, queuedAtSeconds: 0 };

describe("deriveHumanityCardState, the standing", () => {
  it("is the package's standing for the same chain read, rules, choice and clock", () => {
    const choices = [CHOICE_UNREAD, { state: "taking-part", game: "none" }, { state: "opted-out" }, { state: "skipping" }] as const;
    const reads: Partial<ChainStanding>[] = [
      {},
      { ring: "included" },
      { ring: "onboarding" },
      { ring: "suspended" },
      { row: row({ recognition: "Suspended", score: 2, reachedPersonhood: false }) },
      { row: row({ recognition: "NotRecognized", score: 1, reachedPersonhood: false }) },
      { seat: { list: "archived", archivedSince: AT.number - 10 } },
    ];
    for (const read of reads) {
      for (const choice of choices) {
        const derived = deriveHumanityCardState(snapshot({}, read), choice, NOW_MS);
        expect(derived).toMatchObject(playerStanding(chain(read), RULES, choice, NOW_MS));
      }
    }
  });

  it("derives a card read's own state with the choice unread, at the block's time", () => {
    expect(deriveHumanityCardState(snapshot())).toEqual(deriveHumanityCardState(snapshot(), CHOICE_UNREAD, AT.timestampMs));
    // Seated and not signed up, with no choice to go by: nothing reads as taking part.
    expect(deriveHumanityCardState(snapshot())).toMatchObject({ seat: "sitting-out", why: "choice-unread" });
  });

  it("moves the seat by the choice, and nothing else", () => {
    const playing = deriveHumanityCardState(snapshot(), { state: "taking-part", game: "none" }, NOW_MS);
    const out = deriveHumanityCardState(snapshot(), { state: "opted-out" }, NOW_MS);
    expect(playing).toMatchObject({ stage: "member", seat: "playing" });
    expect(out).toMatchObject({ stage: "member", seat: "sitting-out", why: "opted-out" });
    expect({ ...playing, seat: null, why: null, held: null }).toEqual({ ...out, seat: null, why: null, held: null });
  });

  it("turns a seat that is out into one that can be removed as the clock passes the delay, without a new read", () => {
    const archived = snapshot({}, { seat: { list: "archived", archivedSince: AT.number - 990 } });
    expect(deriveHumanityCardState(archived, CHOICE_UNREAD, NOW_MS)).toMatchObject({ seat: "out" });
    // eleven more blocks, at six seconds each
    expect(deriveHumanityCardState(archived, CHOICE_UNREAD, NOW_MS + 11 * 6_000)).toMatchObject({ seat: "removable" });
  });
});

describe("deriveHumanityCardState, ring first", () => {
  it("makes a member of an included key with no participant at all", () => {
    const state = deriveHumanityCardState(snapshot({}, { row: null, ring: "included", seat: { list: "none" } }));
    expect(state).toMatchObject({ stage: "member", origin: "other", atRisk: false, tenureGames: null, activeWeeks: 0, lastAttendedGame: null });
  });

  it("holds a recognized member the Membership ring has no entry for at finishing, the wait on the ring", () => {
    for (const ring of ["absent", "onboarding"] as const) {
      expect(deriveHumanityCardState(snapshot({}, { ring }))).toMatchObject({ stage: "finishing", step: "ring" });
    }
  });

  it("reads a suspended key with no recognition behind it as a Membership that ended", () => {
    expect(deriveHumanityCardState(snapshot({}, { row: null, ring: "suspended" }))).toEqual({ stage: "removed" });
    // Seated again as a candidate since: the Membership is still gone on this account.
    const reseated = { row: row({ recognition: "NotRecognized", score: 9, reachedPersonhood: true }), ring: "suspended" } as const;
    expect(deriveHumanityCardState(snapshot({}, reseated))).toEqual({ stage: "removed" });
  });

  it("no longer floors an upgraded identity at member", () => {
    const state = deriveHumanityCardState(snapshot({ isUpgradedIdentity: true, isLitePerson: true }, { row: null, seat: { list: "none" } }));
    expect(state).toMatchObject({ stage: "new", devicehood: true });
  });
});

describe("deriveHumanityCardState, a new person", () => {
  const fresh = (overrides: Partial<HumanityCardSnapshot>) =>
    deriveHumanityCardState(snapshot(overrides, { row: null, seat: { list: "none" } }));

  // The lite ring answers first; the LitePeople record only when it was never asked.
  it.each([
    [INCLUDED, false, true],
    [ONBOARDING, false, true],
    [{ kind: "suspended" } as RingPosition, false, true],
    [{ kind: "absent" } as RingPosition, true, false],
    [null, true, true],
    [null, false, false],
  ])("lite ring %o with a LitePeople record %s is devicehood %s", (devicehoodRing, isLitePerson, devicehood) => {
    expect(fresh({ devicehoodRing, isLitePerson })).toEqual({ stage: "new", devicehood, personhoodThreshold: RULES.personhoodThreshold });
  });

  it("is not asked once the person has a score row", () => {
    const candidate = { row: row({ recognition: "NotRecognized", score: 1, reachedPersonhood: false }) };
    expect(deriveHumanityCardState(snapshot({ devicehoodRing: { kind: "absent" } }, candidate))).toMatchObject({ stage: "candidate" });
  });
});

describe("deriveHumanityCardState, what the card adds", () => {
  it("reports the attended streak as active weeks, and zero for an absent streak", () => {
    expect(deriveHumanityCardState(snapshot())).toMatchObject({ stage: "member", activeWeeks: 4, lastAttendedGame: 42 });
    const absent = { row: row({ streak: { tag: "Absent", count: 2 }, lastAttendedGame: 40 }) };
    expect(deriveHumanityCardState(snapshot({}, absent))).toMatchObject({ activeWeeks: 0, lastAttendedGame: 40 });
  });

  it("carries the recent games onto finishing, as a member carries them", () => {
    const state = deriveHumanityCardState(snapshot({}, { ring: "onboarding", row: row({ attendanceHistory: 0b1110_1111 }) }));
    expect(state).toMatchObject({ stage: "finishing", activeWeeks: 4, recent: { history: 0b1110_1111, window: 8 } });
    // No grace window set yet: which games count is not known.
    const unset = snapshot({ rules: { ...RULES, absence: null } }, { ring: "onboarding" });
    expect(deriveHumanityCardState(unset)).toMatchObject({ stage: "finishing", recent: null });
  });

  it("keeps the tenure on every stage past candidate, and a tenure of no games apart from one not known", () => {
    expect(deriveHumanityCardState(snapshot())).toMatchObject({ tenureGames: 20 });
    expect(deriveHumanityCardState(snapshot({}, { row: row({}, 0) }))).toMatchObject({ tenureGames: 0 });
    expect(deriveHumanityCardState(snapshot({}, { row: row({}, null) }))).toMatchObject({ tenureGames: null });
    expect(deriveHumanityCardState(snapshot({}, { row: row({ recognition: "Suspended" }) }))).toMatchObject({
      stage: "suspended",
      tenureGames: 20,
    });
  });

  it("carries no restore verdict for a row under the person's alias: the game account cannot send for it", () => {
    const suspended = { row: row({ recognition: "Suspended", score: 9 }) };
    expect(deriveHumanityCardState(snapshot({}, suspended))).toMatchObject({ stage: "suspended", restore: "ready" });
    expect(deriveHumanityCardState(snapshot({ aliasRow: true }, suspended))).toMatchObject({ stage: "suspended", restore: null });
  });
});

describe("the card state at a boundary", () => {
  it("names a state in one word, splitting a new person as the card does", () => {
    const fresh = { row: null, seat: { list: "none" } } as const;
    expect(cardStateTag(deriveHumanityCardState(snapshot({ isLitePerson: true }, fresh)))).toBe("devicehood");
    expect(cardStateTag(deriveHumanityCardState(snapshot({}, fresh)))).toBe("not-enrolled");
    expect(cardStateTag(deriveHumanityCardState(snapshot()))).toBe("member");
    expect(cardStateTag({ stage: "removed" })).toBe("removed");
  });

  it("takes a stored state only when this build can draw it", () => {
    expect(isHumanityCardState(deriveHumanityCardState(snapshot()))).toBe(true);
    expect(isHumanityCardState({ stage: "new", devicehood: false, personhoodThreshold: 5 })).toBe(true);
    // a `new` card with no split, and the kinds of the builds before the standing
    expect(isHumanityCardState({ stage: "new" })).toBe(false);
    expect(isHumanityCardState({ kind: "member" })).toBe(false);
    expect(isHumanityCardState({ stage: "caution" })).toBe(false);
    expect(isHumanityCardState(null)).toBe(false);
  });
});
