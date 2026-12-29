// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Card states and card reads for the tests, one per standing.
 *
 * Every state here is derived, never written out: a chain read
 * (`ChainStanding`), the rules and a choice go through
 * `deriveHumanityCardState`, exactly as a live card's do, so a test cannot
 * hold a state the standing (`@individuality/standing`) would never produce.
 * A test picks the read it means (`read.member()`), changes what it is about
 * (`{ row: { score: 2 } }`, `{ seat: OUT }`) and asks for the state
 * (`stateOf`) or the whole card (`cardOf`).
 */
import type { Participation } from "@individuality/shared-records";
import type { ChainSeat, ChainStanding, RingStanding, StandingRules } from "@individuality/standing";

import type { ResolvedHumanityCard } from "@humanity/shared/card/humanity-card-data.ts";
import {
  deriveHumanityCardState,
  type HumanityCardSnapshot,
  type HumanityCardState,
} from "@humanity/shared/card/humanity-card-state.ts";
import type { PersonhoodParticipant } from "@humanity/shared/chain/individuality.ts";
import type { RingPosition } from "@humanity/shared/chain/ring-membership.ts";

export const NOW_MS = 1_800_000_000_000;
export const AT = { hash: "0xb10c", number: 10_000_000, timestampMs: NOW_MS };

/** One miss allowed in four games, a threshold of 10, a kickout delay of 1,000 six-second blocks. */
export const RULES: StandingRules = {
  personhoodThreshold: 10,
  absence: { allowedMisses: 1, window: 4 },
  kickoutDelayBlocks: 1_000,
  blockTimeMs: 6_000,
};

export const TAKING_PART: Participation = { state: "taking-part", game: "none" };
export const NO_CHOICE: Participation = { state: "new" };
export const CHOICE_UNKNOWN: Participation = { state: "unknown" };
export const SKIPPING: Participation = { state: "skipping" };
export const OPTED_OUT: Participation = { state: "opted-out" };

export const PLAYERS: ChainSeat = { list: "players", registration: "NotRegistered" };
export const REGISTERED: ChainSeat = { list: "players", registration: "Registered" };
export const NO_SEAT: ChainSeat = { list: "none" };
/** Archived a hundred blocks ago: out of the games, with the removal 900 blocks (an hour and a half) off. */
export const OUT: ChainSeat = { list: "archived", archivedSince: AT.number - 100 };
/** Archived longer ago than the kickout delay: anyone may remove it. */
export const REMOVABLE: ChainSeat = { list: "archived", archivedSince: AT.number - 1_100 };

/** A candidate's row: four points, on a streak of three. */
export function participant(overrides: Partial<PersonhoodParticipant> = {}): PersonhoodParticipant {
  return {
    score: 4,
    streak: { tag: "Attended", count: 3 },
    attendanceHistory: 0b0000_0111,
    reachedPersonhood: false,
    hasEverReachedPersonhood: false,
    recognition: "NotRecognized",
    newlyRecognized: false,
    lastAttendedGame: 42,
    ...overrides,
  };
}

/** What a test changes of a read: any of the row's fields, the tenure, the seat, the ring, the seat path. */
export interface ReadOverrides {
  row?: Partial<PersonhoodParticipant> | null;
  tenureGames?: number | null;
  seat?: ChainSeat;
  ring?: RingStanding | null;
  seatPath?: ChainStanding["seatPath"];
}

function chainOf(base: Required<Omit<ReadOverrides, "seatPath">>, overrides: ReadOverrides): ChainStanding {
  const row =
    overrides.row === null || (base.row === null && overrides.row === undefined)
      ? null
      : {
          participant: participant({ ...(base.row ?? {}), ...(overrides.row ?? {}) }),
          tenureGames: overrides.tenureGames === undefined ? base.tenureGames : overrides.tenureGames,
        };
  return {
    at: AT,
    row,
    seat: overrides.seat ?? base.seat,
    ring: overrides.ring === undefined ? base.ring : overrides.ring,
    ...(overrides.seatPath === undefined ? {} : { seatPath: overrides.seatPath }),
  };
}

const RECOGNIZED: Partial<PersonhoodParticipant> = {
  score: 10,
  // a miss four games back, outside the window of four
  attendanceHistory: 0b1110_1111,
  reachedPersonhood: true,
  hasEverReachedPersonhood: true,
  recognition: "Recognized",
};

/** The chain read of each standing; `overrides` changes what the test is about. */
export const read = {
  /** No score row, no seat, the Membership ring never asked. */
  fresh: (overrides: ReadOverrides = {}) => chainOf({ row: null, tenureGames: null, seat: NO_SEAT, ring: null }, overrides),
  candidate: (overrides: ReadOverrides = {}) => chainOf({ row: {}, tenureGames: 0, seat: PLAYERS, ring: null }, overrides),
  /** Cleared the threshold, the key not sent: the automatic `Score.register` is for this one. */
  finishingRegister: (overrides: ReadOverrides = {}) =>
    chainOf({ row: { score: 10, reachedPersonhood: true, hasEverReachedPersonhood: true }, tenureGames: 0, seat: PLAYERS, ring: "absent" }, overrides),
  /** Recognized, the key queued for the ring. */
  finishingRing: (overrides: ReadOverrides = {}) => chainOf({ row: RECOGNIZED, tenureGames: 3, seat: PLAYERS, ring: "onboarding" }, overrides),
  member: (overrides: ReadOverrides = {}) => chainOf({ row: RECOGNIZED, tenureGames: 3, seat: PLAYERS, ring: "included" }, overrides),
  /** One miss in the window of four, the latest game played: the next miss suspends. */
  atRisk: (overrides: ReadOverrides = {}) =>
    chainOf({ row: { ...RECOGNIZED, streak: { tag: "Attended", count: 1 }, attendanceHistory: 0b1111_1101 }, tenureGames: 3, seat: PLAYERS, ring: "included" }, overrides),
  /** Suspended by the score, under the threshold: it takes games. `{ row: { score: 10 } }` makes the restore ready. */
  suspended: (overrides: ReadOverrides = {}) =>
    chainOf(
      {
        row: { score: 4, streak: { tag: "Absent", count: 2 }, attendanceHistory: 0b1111_1100, hasEverReachedPersonhood: true, recognition: "Suspended" },
        tenureGames: 3,
        seat: PLAYERS,
        ring: "suspended",
      },
      overrides,
    ),
  /** The key suspended with no row behind it: the Membership ended. */
  removed: (overrides: ReadOverrides = {}) => chainOf({ row: null, tenureGames: null, seat: NO_SEAT, ring: "suspended" }, overrides),
};

const LITE_INCLUDED: RingPosition = { kind: "included", ringIndex: 0, ringPage: 0, ringPosition: 0 };

/** The card-derivation input of a read. `devicehood` splits a person with no score row; true by default. */
export function snapshotOf(chain: ChainStanding, overrides: Partial<HumanityCardSnapshot> & { devicehood?: boolean } = {}): HumanityCardSnapshot {
  const { devicehood = true, ...rest } = overrides;
  return {
    isLitePerson: devicehood,
    isUpgradedIdentity: false,
    chain,
    rules: RULES,
    devicehoodRing: devicehood ? LITE_INCLUDED : { kind: "absent" },
    ...rest,
  };
}

/** The card state of a read under `choice` (taking part by default), at the read's own time. */
export function stateOf(chain: ChainStanding, choice: Participation = TAKING_PART, overrides: Parameters<typeof snapshotOf>[1] = {}): HumanityCardState {
  return deriveHumanityCardState(snapshotOf(chain, overrides), choice, NOW_MS);
}

/** The states most tests ask for, taking part. */
export const state = {
  notEnrolled: () => stateOf(read.fresh(), NO_CHOICE, { devicehood: false }),
  devicehood: () => stateOf(read.fresh(), NO_CHOICE),
  /** `score` of a threshold of 10; pass `threshold` for another. */
  candidate: (score = 4, threshold = RULES.personhoodThreshold) =>
    stateOf(read.candidate({ row: { score } }), TAKING_PART, { rules: { ...RULES, personhoodThreshold: threshold } }),
  finishingRegister: () => stateOf(read.finishingRegister()),
  finishingRing: () => stateOf(read.finishingRing()),
  member: (overrides: ReadOverrides = {}, choice: Participation = TAKING_PART) => stateOf(read.member(overrides), choice),
  atRisk: (overrides: ReadOverrides = {}, choice: Participation = TAKING_PART) => stateOf(read.atRisk(overrides), choice),
  /** Out of the games, able to come back. */
  memberOut: (overrides: ReadOverrides = {}) => stateOf(read.member({ row: { score: 0 }, seat: OUT, seatPath: "free", ...overrides })),
  memberRemovable: (overrides: ReadOverrides = {}) => stateOf(read.member({ row: { score: 0 }, seat: REMOVABLE, seatPath: "free", ...overrides })),
  /** Needs games first. */
  suspended: (overrides: ReadOverrides = {}) => stateOf(read.suspended(overrides)),
  /** The restore is ready and the seat is held: it is sent by itself. */
  restoring: (overrides: ReadOverrides = {}) => stateOf(read.suspended({ row: { score: 10 }, ...overrides })),
  removed: () => stateOf(read.removed()),
};

const OWNER = "5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY";
const GAME_ACCOUNT = "5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty";

/**
 * A resolved card over a read, as `toHumanityCardResult` assembles one: its
 * own state is derived with the choice unread, as a card read's is.
 */
export function cardOf(
  chain: ChainStanding,
  overrides: Partial<ResolvedHumanityCard> & { devicehood?: boolean } = {},
): ResolvedHumanityCard {
  const { devicehood, ...rest } = overrides;
  const snapshot = snapshotOf(chain, devicehood === undefined ? {} : { devicehood });
  return {
    kind: "card",
    usernameUpgradeSupported: true,
    participantKey: chain.row === null ? null : "account",
    primaryUsername: "alice.42",
    accountAddress: OWNER,
    ownerAccount: OWNER,
    participant: chain.row?.participant ?? null,
    devicehood: null,
    membershipStanding: null,
    devicehoodRing: null,
    deviceKeyCheck: null,
    state: deriveHumanityCardState(snapshot),
    playerIdentities: { accountAddress: GAME_ACCOUNT },
    snapshot,
    ...rest,
  };
}
