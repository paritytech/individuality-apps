// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * The durable fallback is only as good as its serialization. `writeLastCard`
 * cannot throw (a browser store may be blocked), so a `ResolvedHumanityCard`
 * that is not JSON-safe would silently disable the fallback and put the user
 * back on the failure screen this feature exists to remove. Chain reads carry
 * `bigint`s (`credit`, `recognition.value`) that `JSON.stringify` refuses, so
 * this pins the real derivation — not a hand-written literal — as safe: the
 * raw record goes through `toChainRow`, as the card read's does, into the
 * chain standing the card and its snapshot are assembled from.
 */
import { describe, expect, it } from "vitest";

import {
  toChainRow,
  toHumanityCardResult,
  type HumanityCardReadInputs,
  type RawParticipant,
} from "@humanity/shared/card/humanity-card-data.ts";
import {
  parseLastCard,
  serializeLastCard,
} from "@features/card/domain/last-card-snapshot.ts";
import type { PersonRingStanding } from "@humanity/shared/chain/ring-membership.ts";
import type { HumanityCardState } from "@humanity/shared/card/humanity-card-state.ts";
import { lookOf } from "@humanity/shared/card-looks/look.ts";
import { toPocketFaceState } from "@humanity/shared/pocket/pocket-face-state.ts";

const USERNAME = "alice.dot";

/** The PAPI-shaped record, bigints included, exactly as the chain hands it over. */
const RAW: RawParticipant = {
  score: 42,
  streak: { type: "Attended", value: 3 },
  attendance_history: 0b1101,
  credit: 1_000n,
  cashed_out: false,
  reached_personhood: true,
  has_ever_reached_personhood: true,
  recognition: { type: "Recognized", value: 5n },
  last_attended_game: 7_777,
  attended_games_while_recognized: 13,
};

/** The reads a card is assembled from; `raw` null is a person with no record. */
function readInputs(
  { raw = RAW, ...overrides }: Partial<HumanityCardReadInputs> & { raw?: RawParticipant | null } = {},
): HumanityCardReadInputs {
  return {
    primaryUsername: USERNAME,
    ownerAccount: "5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY",
    gameAccount: "5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty",
    membershipStanding: null,
    devicehoodRing: null,
    deviceKeyCheck: null,
    standing: {
      at: { hash: "0xb10c", number: 500, timestampMs: 1_800_000_000_000 },
      row: raw === null ? null : toChainRow(raw),
      seat: { list: "archived", archivedSince: 100 },
      ring: null,
      seatPath: "free",
    },
    rules: { personhoodThreshold: 10, absence: { allowedMisses: 5, window: 6 }, kickoutDelayBlocks: 1_000, blockTimeMs: 6_000 },
    litePerson: null,
    isUpgradedIdentity: true,
    ...overrides,
  };
}

describe("last card durable round trip", () => {
  it("preserves a derived member card exactly", () => {
    const card = toHumanityCardResult(readInputs());

    const restored = parseLastCard(serializeLastCard(USERNAME, card, 1_700_000));

    expect(restored).not.toBeNull();
    expect(restored?.username).toBe(USERNAME);
    expect(restored?.card).toEqual(card);
  });

  it("keeps the tenure through the round trip, and ranks the face by it", () => {
    const restored = parseLastCard(serializeLastCard(USERNAME, toHumanityCardResult(readInputs()), 1_700_000));
    const state = restored?.card.state as HumanityCardState;
    expect(state).toMatchObject({ stage: "member", tenureGames: 13 });
    expect(lookOf(toPocketFaceState(state)).rank?.id).toBe("reliable");
  });

  it("restores a card saved with no tenure as one whose tenure is not known", () => {
    const card = toHumanityCardResult(readInputs());
    const { tenureGames: _unsaved, ...older } = card.state as Extract<HumanityCardState, { stage: "member" }>;
    const restored = parseLastCard(serializeLastCard(USERNAME, { ...card, state: older as HumanityCardState }, 1_700_000));
    expect(restored).not.toBeNull();
    expect(lookOf(toPocketFaceState(restored?.card.state as HumanityCardState))).toMatchObject({ rank: null, status: "Member \u00B7 Not playing" });
  });

  it("preserves a card with no participant record", () => {
    const card = toHumanityCardResult(readInputs({ raw: null }));

    const restored = parseLastCard(serializeLastCard(USERNAME, card, 1_700_000));

    expect(restored?.card).toEqual(card);
  });

  it("serializes without throwing on the bigint-bearing read inputs", () => {
    // Guards the exact regression: a raw chain value reaching the card shape.
    expect(() =>
      serializeLastCard(USERNAME, toHumanityCardResult(readInputs()), 0),
    ).not.toThrow();
  });

  it("preserves the seat with its removal date, the chain standing and the rules", () => {
    // The seat, its deadline and the snapshot the home derives the state from
    // again are the parts of the payload a durable round trip could silently
    // drop: the parser only validates the state's stage, so nothing else
    // would complain.
    const card = toHumanityCardResult(readInputs());
    expect(card.state).toMatchObject({
      stage: "member",
      seat: "out",
      comeBack: "open",
      deadline: { afterBlock: 1_100, aroundMs: 1_800_000_000_000 + 601 * 6_000 },
    });

    const restored = parseLastCard(serializeLastCard(USERNAME, card, 1_700_000));

    expect(restored?.card).toEqual(card);
    expect((restored?.card as typeof card).snapshot).toEqual(card.snapshot);
  });

  it("preserves an ended Membership and both ring answers", () => {
    const key = `0x${"11".repeat(32)}` as PersonRingStanding["ringVrfKey"];
    const card = toHumanityCardResult(
      readInputs({
        raw: null,
        membershipStanding: {
          source: "personhood-key",
          personalId: null,
          ringVrfKey: key,
          position: { kind: "suspended" },
          ring: null,
        },
        devicehoodRing: {
          kind: "placed",
          ringVrfKey: key,
          standing: {
            source: "account-binding",
            personalId: null,
            ringVrfKey: key,
            position: { kind: "absent" },
            ring: null,
          },
        },
      }),
    );
    // The key suspended with no row behind it.
    expect(card.state).toEqual({ stage: "removed" });
    expect(card.snapshot.chain.ring).toBe("suspended");

    const restored = parseLastCard(serializeLastCard(USERNAME, card, 1_700_000));

    expect(restored?.card).toEqual(card);
  });
});
