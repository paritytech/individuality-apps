// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import { describe, expect, it } from "vitest";

import type { ChainStanding, StandingRules } from "@individuality/standing";

import {
  ringStandingOf,
  toChainRow,
  toDeviceKeyCheck,
  toDevicehood,
  toHumanityCardResult,
  type HumanityCardReadInputs,
  type RawLitePerson,
} from "@humanity/shared/card/humanity-card-data.ts";
import type {
  PersonRingStanding,
  RingPosition,
} from "@humanity/shared/chain/ring-membership.ts";
import type { PersonhoodRingKeyLookup } from "@humanity/shared/identity/personhood-ring-key.ts";
import type { HexString } from "@humanity/shared/chain/host-api.ts";

/** The raw `Score.Participants` value exactly as papi decodes it. */
type RawStreak = { type: "Attended" | "Absent"; value: number };
type RawRecognition = {
  type: "ExternallyRecognized" | "NotRecognized" | "Suspended" | "Recognized";
  value: bigint | undefined;
};
type RawParticipant = {
  score: number;
  streak: RawStreak;
  attendance_history: number;
  credit: bigint;
  cashed_out: boolean;
  reached_personhood: boolean;
  has_ever_reached_personhood: boolean;
  recognition: RawRecognition;
  last_attended_game?: number | undefined;
  attended_games_while_recognized?: number | undefined;
};

/** A full PAPI-shaped participant; override any field per test. */
function rawParticipant(overrides: Partial<RawParticipant> = {}): RawParticipant {
  return {
    score: 42,
    streak: { type: "Attended", value: 3 },
    attendance_history: 0b1101,
    credit: 1_000n,
    cashed_out: false,
    reached_personhood: true,
    has_ever_reached_personhood: true,
    recognition: { type: "Recognized", value: 5n },
    last_attended_game: 7_777,
    attended_games_while_recognized: 30,
    ...overrides,
  };
}

describe("toChainRow", () => {
  it("maps every field of a representative participant", () => {
    expect(toChainRow(rawParticipant())).toEqual({
      participant: {
        score: 42,
        streak: { tag: "Attended", count: 3 },
        attendanceHistory: 0b1101,
        reachedPersonhood: true,
        hasEverReachedPersonhood: true,
        recognition: "Recognized",
        newlyRecognized: false,
        lastAttendedGame: 7_777,
      },
      tenureGames: 30,
    });
  });

  it("reads the tenure, which the SDK's participant does not carry", () => {
    expect(toChainRow(rawParticipant({ attended_games_while_recognized: 0 })).tenureGames).toBe(0);
  });

  it("maps a runtime without the tenure (no such key) to null", () => {
    const { attended_games_while_recognized: _absent, ...raw } = rawParticipant();
    expect(toChainRow(raw).tenureGames).toBeNull();
  });

  it.each([-1, 1.5, Number.NaN, "12"])("maps a tenure that is not a count (%s) to null", (value) => {
    const raw = rawParticipant({ attended_games_while_recognized: value as number });
    expect(toChainRow(raw).tenureGames).toBeNull();
  });

  it("carries both streak variants through under the chain's own names", () => {
    const cases: Array<[RawStreak, "Attended" | "Absent"]> = [
      [{ type: "Attended", value: 3 }, "Attended"],
      [{ type: "Absent", value: 2 }, "Absent"],
    ];
    for (const [streak, expected] of cases) {
      expect(toChainRow(rawParticipant({ streak })).participant.streak).toEqual({ tag: expected, count: streak.value });
    }
  });

  it("maps all four recognition variants through unchanged", () => {
    const cases: Array<[RawRecognition, RawRecognition["type"]]> = [
      [{ type: "ExternallyRecognized", value: undefined }, "ExternallyRecognized"],
      [{ type: "NotRecognized", value: undefined }, "NotRecognized"],
      [{ type: "Suspended", value: 9n }, "Suspended"],
      [{ type: "Recognized", value: 5n }, "Recognized"],
    ];
    for (const [recognition, expected] of cases) {
      expect(toChainRow(rawParticipant({ recognition })).participant.recognition).toBe(expected);
    }
  });

  it("maps a missing last_attended_game to null", () => {
    expect(toChainRow(rawParticipant({ last_attended_game: undefined })).participant.lastAttendedGame).toBeNull();
  });

  it("throws on an unknown streak variant", () => {
    const raw = rawParticipant();
    raw.streak = { type: "Maybe", value: 1 } as unknown as RawStreak;
    expect(() => toChainRow(raw)).toThrow();
  });

  it("throws on an unknown recognition variant", () => {
    const raw = rawParticipant();
    raw.recognition = {
      type: "Provisional",
      value: undefined,
    } as unknown as RawRecognition;
    expect(() => toChainRow(raw)).toThrow();
  });
});

describe("toHumanityCardResult", () => {
  /** SS58-42 username-owner account (Alice's well-known address). */
  const OWNER = "5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY";
  const CANDIDATE = "5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty";

  /** A person's standing in a ring, as `readRingStandingForKey` reports it. */
  function standing(
    position: RingPosition,
    key = `0x${"11".repeat(32)}`,
  ): PersonRingStanding {
    return {
      source: "personhood-key",
      personalId: null,
      ringVrfKey: key as PersonRingStanding["ringVrfKey"],
      position,
      ring: null,
    };
  }

  const AT = { hash: "0xb10c", number: 500, timestampMs: 1_800_000_000_000 };
  const RULES: StandingRules = {
    personhoodThreshold: 6,
    absence: { allowedMisses: 5, window: 6 },
    kickoutDelayBlocks: 1_000,
    blockTimeMs: null,
  };

  /** What the shared read hands back: the row (none for null), a seat among the players, and no ring asked. */
  function chainRead(raw: RawParticipant | null = rawParticipant()): ChainStanding {
    return {
      at: AT,
      row: raw === null ? null : toChainRow(raw),
      seat: { list: "players", registration: "Registered" },
      ring: null,
    };
  }

  type Overrides = Partial<HumanityCardReadInputs> & { rawParticipant?: RawParticipant | null };

  function reads({ rawParticipant: raw, ...overrides }: Overrides = {}): HumanityCardReadInputs {
    return {
      primaryUsername: "Alice.dot",
      ownerAccount: OWNER,
      gameAccount: CANDIDATE,
      standing: chainRead(raw === undefined ? rawParticipant() : raw),
      rules: RULES,
      litePerson: null,
      membershipStanding: null,
      devicehoodRing: null,
      deviceKeyCheck: null,
      isUpgradedIdentity: false,
      ...overrides,
    };
  }

  it("keeps the username owner separate from the candidate account", () => {
    expect(toHumanityCardResult(reads())).toEqual({
      kind: "card",
      participantKey: "account",
      primaryUsername: "Alice.dot",
      accountAddress: OWNER,
      ownerAccount: OWNER,
      participant: toChainRow(rawParticipant()).participant,
      devicehood: null,
      membershipStanding: null,
      devicehoodRing: null,
      deviceKeyCheck: null,
      // Registered for the game the chain runs, with no choice read: playing.
      state: {
        stage: "member",
        origin: "games",
        // three misses in the six-game window after one more, within the five allowed
        atRisk: false,
        tenureGames: 30,
        recent: { history: 0b1101, window: 6 },
        seat: "playing",
        activeWeeks: 3,
        lastAttendedGame: 7_777,
      },
      playerIdentities: { accountAddress: CANDIDATE },
      // The snapshot is the derivation input, carried so a reader can see
      // what the state was derived from, and the home can derive it again.
      snapshot: {
        isLitePerson: false,
        isUpgradedIdentity: false,
        chain: chainRead(),
        rules: RULES,
        devicehoodRing: null,
      },
    });
  });

  it("preserves whether recovery evidence came from an account or person alias", () => {
    expect(toHumanityCardResult(reads({ participantKey: "person" })).participantKey).toBe("person");
    expect(toHumanityCardResult(reads({ participantKey: "account" })).participantKey).toBe("account");
    expect(toHumanityCardResult(reads({ rawParticipant: null })).participantKey).toBeNull();
  });

  it("ranks the card by the record's tenure, whichever key the record was under", () => {
    // The alias-keyed record (`Person(alias)`, an externally recognised person
    // enrolled in the games) is decoded by the same road as our own.
    for (const participantKey of ["account", "person"] as const) {
      const result = toHumanityCardResult(
        reads({
          participantKey,
          rawParticipant: rawParticipant({
            recognition: { type: "ExternallyRecognized", value: undefined },
            attended_games_while_recognized: 52,
          }),
        }),
      );
      expect(result.state).toEqual(expect.objectContaining({ stage: "member", tenureGames: 52 }));
      // A row under the alias is not the game account's to restore.
      expect(result.snapshot.aliasRow).toBe(participantKey === "person" ? true : undefined);
    }
  });

  it("gives a member with no participant record a tenure not known (null)", () => {
    // In the ring by another method, never enrolled in the games: Member,
    // with nothing to count, which the card reads as plain Member.
    const included = standing({ kind: "included", ringIndex: 0, ringPage: 0, ringPosition: 0 });
    expect(
      toHumanityCardResult(reads({ rawParticipant: null, membershipStanding: included })).state,
    ).toEqual(expect.objectContaining({ stage: "member", origin: "other", tenureGames: null }));
    // The key suspended with no row behind it: the Membership ended.
    const suspended = standing({ kind: "suspended" });
    expect(
      toHumanityCardResult(reads({ rawParticipant: null, membershipStanding: suspended })).state,
    ).toEqual({ stage: "removed" });
  });

  it("gives a runtime without the tenure field a tenure not known (null)", () => {
    const { attended_games_while_recognized: _absent, ...raw } = rawParticipant();
    expect(toHumanityCardResult(reads({ rawParticipant: raw })).state).toEqual(
      expect.objectContaining({ stage: "member", tenureGames: null }),
    );
  });

  it("shows the candidate account when the DotNS name has no owner on chain", () => {
    // An unregistered name says nothing about personhood, so the card still
    // resolves — about the person, not about the name — and the only account
    // we hold is the one that plays the game.
    const result = toHumanityCardResult(reads({ ownerAccount: null }));
    expect(result.accountAddress).toBe(CANDIDATE);
    expect(result.playerIdentities.accountAddress).toBe(CANDIDATE);
  });

  it("plays the weekly game on the game account, not the username owner", () => {
    const result = toHumanityCardResult(reads());
    expect(result.playerIdentities).toEqual({ accountAddress: CANDIDATE });
    // The card's own address is untouched: it names the person, not the seat.
    expect(result.accountAddress).toBe(OWNER);
  });


/** A minimal `PeopleLite.LitePeople` value; the method arm is exercised on
 *  `toDevicehood` directly. */
const liteRecord = (): RawLitePerson => ({
  ring_vrf_key: `0x${"ab".repeat(32)}`,
  method: { type: "Fee" },
});

  it("derives lite/not-enrolled states when no participant record exists", () => {
    expect(
      toHumanityCardResult(reads({ rawParticipant: null, litePerson: liteRecord() }))
        .state,
    ).toEqual({ stage: "new", devicehood: true, personhoodThreshold: 6 });
    expect(
      toHumanityCardResult(reads({ rawParticipant: null, litePerson: null }))
        .state,
    ).toEqual({ stage: "new", devicehood: false, personhoodThreshold: 6 });
  });

  it("puts each ring's answer on the snapshot and keeps the standing", () => {
    // The snapshot carries only the answer the state derives from; the
    // full standing stays on the result for the debug panel's key rows.
    const membership = standing({ kind: "absent" }, `0x${"22".repeat(32)}`);
    const devicehood = standing({ kind: "included", ringIndex: 1, ringPage: 0, ringPosition: 0 });
    const result = toHumanityCardResult(
      reads({
        rawParticipant: null,
        membershipStanding: membership,
        devicehoodRing: { kind: "placed", ringVrfKey: devicehood.ringVrfKey, standing: devicehood },
      }),
    );

    expect(result.snapshot.chain.ring).toBe("absent");
    expect(result.snapshot.devicehoodRing).toEqual({
      kind: "included",
      ringIndex: 1,
      ringPage: 0,
      ringPosition: 0,
    });
    expect(result.membershipStanding).toBe(membership);
    expect(result.devicehoodRing).toMatchObject({ kind: "placed", standing: devicehood });
    // Devicehood off the lite ring, with no LitePeople record read at all.
    expect(result.state).toEqual({ stage: "new", devicehood: true, personhoodThreshold: 6 });
  });

  it("reads an included key as included only once the ring's root covers its position", () => {
    const included: RingPosition = { kind: "included", ringIndex: 0, ringPage: 0, ringPosition: 3 };
    const ring = { ringIndex: 0, totalKeys: 9, immutableSinceSeconds: null, rootRevision: 1, stale: false };
    expect(ringStandingOf({ ...standing(included), ring: { ...ring, includedKeys: 4 } })).toBe("included");
    // The slot is assigned, the root not rebuilt over it yet: a proof against it fails, so it waits like a queued key.
    expect(ringStandingOf({ ...standing(included), ring: { ...ring, includedKeys: 3 } })).toBe("onboarding");
    // No build state read: the position is all there is to go by.
    expect(ringStandingOf(standing(included))).toBe("included");
    expect(ringStandingOf(standing({ kind: "onboarding", queuePage: 0, queuedAtSeconds: 0 }))).toBe("onboarding");
    expect(ringStandingOf(standing({ kind: "suspended" }))).toBe("suspended");
    expect(ringStandingOf(standing({ kind: "absent" }))).toBe("absent");
    expect(ringStandingOf(null)).toBeNull();
  });

  it("leaves a ring position null when the standing is unanswerable", () => {
    const snapshot = toHumanityCardResult(
      reads({ membershipStanding: null, devicehoodRing: null }),
    ).snapshot;
    expect(snapshot.chain.ring).toBeNull();
    expect(snapshot.devicehoodRing).toBeNull();
  });

  it("no longer renders an upgraded identity as a member on the label alone", () => {
    // The DotNS label is display only: Membership is ring inclusion, and a
    // stale lite record with no ring answer leaves them at Devicehood.
    expect(
      toHumanityCardResult(
        reads({
          rawParticipant: null,
          litePerson: liteRecord(),
          isUpgradedIdentity: true,
        }),
      ).state,
    ).toEqual({ stage: "new", devicehood: true, personhoodThreshold: 6 });
    // Still carried for the username-claim flow and the debug panel.
    expect(
      toHumanityCardResult(reads({ isUpgradedIdentity: true })).snapshot
        .isUpgradedIdentity,
    ).toBe(true);
  });

  it("wires the personhood threshold and grace policy into the state", () => {
    const result = toHumanityCardResult(
      reads({
        rawParticipant: rawParticipant({
          recognition: { type: "NotRecognized", value: undefined },
          reached_personhood: false,
          has_ever_reached_personhood: false,
          score: 4,
        }),
      }),
    );
    expect(result.state).toMatchObject({
      stage: "candidate",
      progress: { score: 4, threshold: 6 },
      gamesToMembership: 1,
    });
  });
});

describe("toDevicehood", () => {
  const KEY = `0x${"ab".repeat(32)}`;
  const ATTESTER = "5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY";

  it("names the attester that corroborated a unique device", () => {
    expect(
      toDevicehood({
        ring_vrf_key: KEY,
        method: { type: "UniqueDevice", value: ATTESTER },
      }),
    ).toEqual({
      ringVrfKey: KEY,
      method: { kind: "unique-device", attester: ATTESTER },
    });
  });

  it("reports a fee registration, which proves no device at all", () => {
    expect(
      toDevicehood({ ring_vrf_key: KEY, method: { type: "Fee" } }),
    ).toEqual({ ringVrfKey: KEY, method: { kind: "fee" } });
  });

  it("carries the ring key through, since it is what a ring read takes", () => {
    expect(
      toDevicehood({ ring_vrf_key: KEY, method: { type: "Fee" } }).ringVrfKey,
    ).toBe(KEY);
  });

  it("rejects a unique device with no attester", () => {
    expect(() =>
      toDevicehood({ ring_vrf_key: KEY, method: { type: "UniqueDevice" } }),
    ).toThrow("without an attester");
  });

  it("rejects a method variant a runtime upgrade added", () => {
    // `Voucher(PersonalId)` is written but commented out upstream, so this is
    // the shape the next upgrade arrives in.
    expect(() =>
      toDevicehood({
        ring_vrf_key: KEY,
        method: { type: "Voucher", value: "7" },
      } as RawLitePerson),
    ).toThrow("unknown recognition method variant");
  });
});

describe("toDeviceKeyCheck", () => {
  // The state that cost the three-agent investigation: previewnet's
  // `peopl.testnet` index-1 host key against `PeopleLite.LitePeople`'s
  // attested key for the same person. Measured 2026-09-08.
  const HOST_KEY: HexString =
    "0x936d177b3a002d37c890b0e95fce4de2362d38a7ae36ecff3b9c2f0467b46de0";
  const CHAIN_KEY: HexString =
    "0x8cad933a3e1ff2614e9572c9eab78eccb983aa524fa68d53dc00395c35f0b5ee";
  const OWNER = "peopl.testnet";

  const liteRecord = (key = CHAIN_KEY): RawLitePerson => ({
    ring_vrf_key: key,
    method: { type: "Fee" },
  });

  const found = (key: HexString): PersonhoodRingKeyLookup => ({
    kind: "found",
    key,
  });

  it("reports a mismatch carrying both keys", () => {
    expect(toDeviceKeyCheck(found(HOST_KEY), OWNER, liteRecord())).toEqual({
      kind: "mismatch",
      hostKey: HOST_KEY,
      chainKey: CHAIN_KEY,
    });
  });

  it("matches equal keys, case-insensitively", () => {
    const upperChainKey = `0x${CHAIN_KEY.slice(2).toUpperCase()}` as HexString;
    expect(
      toDeviceKeyCheck(found(CHAIN_KEY), OWNER, liteRecord(upperChainKey)),
    ).toEqual({ kind: "matches", key: CHAIN_KEY });
  });

  it("names the owner when the host declares no key for the ring", () => {
    expect(
      toDeviceKeyCheck({ kind: "not-declared" }, OWNER, liteRecord()),
    ).toEqual({ kind: "no-host-key", owner: OWNER });
  });

  it("is unknown when the host has no key registry to ask", () => {
    expect(
      toDeviceKeyCheck({ kind: "no-registry" }, OWNER, liteRecord()),
    ).toEqual({ kind: "unknown", reason: expect.any(String) });
  });

  it("is null with no chain record to check against", () => {
    expect(toDeviceKeyCheck(found(HOST_KEY), OWNER, null)).toBeNull();
    // Not applicable regardless of what the host lookup answered.
    expect(
      toDeviceKeyCheck({ kind: "not-declared" }, OWNER, null),
    ).toBeNull();
  });
});
