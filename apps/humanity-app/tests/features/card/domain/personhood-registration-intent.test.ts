// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Which `Score.register` a card calls for (`registrationIntent`).
 *
 * THE PIN. The automatic first registration used to be gated by a predicate
 * of this app's own over the old card kinds (`readyToFinishMembership`), and
 * the send path then asked the chain again and sent only when the SDK's
 * `readyToRegister` held. That predicate is gone: the gate now reads the
 * shared standing (`finishing`, step `register`). The first block below
 * ports the old rule, kind derivation included, as a reference over the raw
 * facts, and holds the new gate to it for every row and every answer of the
 * Membership ring, so the registration goes out exactly when it did. The one
 * difference is deliberate, and asserted by name.
 *
 * The rest holds the restore (`Score.register` with no key) to the guard the
 * owner set: suspended by the score, the score qualifying, still seated in
 * `Game.Players`, and sent as soon as no sign-up of any surface is on its
 * way, a sign-up window open or not.
 */
import { describe, expect, it } from "vitest";
import type { RingStanding } from "@individuality/standing";

import { registrationIntent } from "@features/card/domain/personhood-registration.ts";
import { readyToRegister, type PersonhoodParticipant } from "@humanity/shared/chain/individuality.ts";

import { NO_SEAT, OPTED_OUT, OUT, participant, read, REGISTERED, REMOVABLE, RULES, state, stateOf, TAKING_PART } from "../../../support/card-states.ts";

const THRESHOLD = RULES.personhoodThreshold;

// ---- The old rule, ported ------------------------------------------------------

type OldKind = "not-enrolled-or-devicehood" | "candidate" | "membership-ready" | "member" | "caution" | "suspended";

/** The SDK's state under the old card's names (`asCardState` over `derivePersonhoodState`). Caution is folded into member: the old predicate never told them apart. */
function oldScoreKind(row: PersonhoodParticipant | null): OldKind {
  if (row === null) return "not-enrolled-or-devicehood";
  switch (row.recognition) {
    case "ExternallyRecognized":
      return "member";
    case "Suspended":
      return "suspended";
    case "Recognized":
      return row.reachedPersonhood ? "member" : "suspended";
    case "NotRecognized":
      return row.reachedPersonhood ? "membership-ready" : "candidate";
  }
}

/** The old card kind (`resolveMembership`): the ring first, the score for the detail. */
function oldKind(row: PersonhoodParticipant | null, ring: RingStanding | null): OldKind {
  const score = oldScoreKind(row);
  switch (ring) {
    case null:
      return score;
    case "suspended":
      return "suspended";
    case "included":
      return score === "suspended" ? "suspended" : "member";
    case "onboarding":
      return "membership-ready";
    case "absent":
      return score === "member" || score === "suspended" || score === "membership-ready" ? "membership-ready" : score;
  }
}

/** The old gate (`readyToFinishMembership`). */
function oldGate(row: PersonhoodParticipant | null, ring: RingStanding | null): boolean {
  const kind = oldKind(row, ring);
  return kind === "membership-ready" || (kind === "candidate" && row !== null && row.score >= THRESHOLD);
}

/** What the old path sent: the gate fired, and the fresh chain read then passed the SDK's own guard. */
function oldSent(row: PersonhoodParticipant | null, ring: RingStanding | null): boolean {
  return oldGate(row, ring) && readyToRegister(row, THRESHOLD);
}

// ---- The table -------------------------------------------------------------------

const ROWS: Record<string, Partial<PersonhoodParticipant> | null> = {
  "no row": null,
  "NotRecognized, under the threshold": { score: THRESHOLD - 1 },
  "NotRecognized, at the threshold, the flag not set": { score: THRESHOLD },
  "NotRecognized, over the threshold, the flag not set": { score: THRESHOLD + 5 },
  "NotRecognized, the flag set, the score fallen under the threshold": { score: THRESHOLD - 3, reachedPersonhood: true, hasEverReachedPersonhood: true },
  "NotRecognized, the flag set, at the threshold": { score: THRESHOLD, reachedPersonhood: true, hasEverReachedPersonhood: true },
  Recognized: { score: THRESHOLD, reachedPersonhood: true, hasEverReachedPersonhood: true, recognition: "Recognized" },
  "Recognized, the flag not set": { score: 0, recognition: "Recognized" },
  "Suspended, under the threshold": { score: 2, recognition: "Suspended" },
  "Suspended, at the threshold": { score: THRESHOLD, recognition: "Suspended" },
  ExternallyRecognized: { score: THRESHOLD, recognition: "ExternallyRecognized" },
};
const RINGS: (RingStanding | null)[] = [null, "absent", "onboarding", "included", "suspended"];

const CASES = Object.entries(ROWS).flatMap(([name, row]) => RINGS.map((ring) => ({ name, row, ring, label: `${name}; ring ${ring ?? "never asked"}` })));

/** The card of a row and a ring answer, seated among the players, as a card read derives it. */
const cardOf = (row: Partial<PersonhoodParticipant> | null, ring: RingStanding | null) =>
  stateOf(row === null ? read.fresh({ ring }) : read.candidate({ row, ring }), TAKING_PART);

const registers = (row: Partial<PersonhoodParticipant> | null, ring: RingStanding | null) =>
  registrationIntent(cardOf(row, ring), null).send === "register";

/** The one row × ring where the new gate differs from what the old path sent. */
const keyAlreadyQueued = (row: Partial<PersonhoodParticipant> | null, ring: RingStanding | null) =>
  ring === "onboarding" && row !== null && readyToRegister(participant(row), THRESHOLD);

describe("the automatic first Score.register, pinned to the rule it had", () => {
  it.each(CASES.filter(({ row, ring }) => !keyAlreadyQueued(row, ring)))("$label: sent exactly as before", ({ row, ring }) => {
    expect(registers(row, ring)).toBe(oldSent(row === null ? null : participant(row), ring));
  });

  it("is sent for exactly the rows the SDK's guard passes, while the ring has not taken the key", () => {
    for (const { row, ring, label } of CASES) {
      const expected = (ring === null || ring === "absent") && readyToRegister(row === null ? null : participant(row), THRESHOLD);
      expect(registers(row, ring), label).toBe(expected);
    }
  });

  it("the one difference: a key already queued for the ring is not sent again", () => {
    const queued = CASES.filter(({ row, ring }) => keyAlreadyQueued(row, ring));
    // every NotRecognized row the guard passes, under the ring answer `onboarding`
    expect(queued.map(({ name }) => name)).toEqual([
      "NotRecognized, at the threshold, the flag not set",
      "NotRecognized, over the threshold, the flag not set",
      "NotRecognized, the flag set, the score fallen under the threshold",
      "NotRecognized, the flag set, at the threshold",
    ]);
    for (const { row, ring, label } of queued) {
      // Old: the gate fired, the chain's row still passed, and the same key went out again (KeyAlreadyInUse).
      expect(oldSent(participant(row ?? {}), ring), label).toBe(true);
      // New: the key waits on the ring, and nothing is sent.
      expect(cardOf(row, ring), label).toMatchObject({ stage: "finishing", step: "ring" });
      expect(registers(row, ring), label).toBe(false);
    }
  });

  it("does not depend on the seat, the choice, or a sign-up on its way", () => {
    const ready = { score: THRESHOLD, reachedPersonhood: true };
    for (const seat of [REGISTERED, NO_SEAT, OUT, REMOVABLE]) {
      for (const choice of [TAKING_PART, OPTED_OUT]) {
        const card = stateOf(read.candidate({ row: ready, seat }), choice);
        for (const signUp of [null, true, false]) {
          expect(registrationIntent(card, signUp)).toEqual({ send: "register" });
          expect(registrationIntent(card, signUp, false)).toEqual({ send: "register" });
        }
      }
    }
  });

  it("never registers a removed person: their key is with the ring, suspended, and would be refused again and again", () => {
    // Kicked out as a member, then seated again as a candidate whose score cleared the threshold.
    const reseated = stateOf(read.candidate({ row: { score: THRESHOLD, reachedPersonhood: true }, ring: "suspended", seat: REGISTERED }));
    expect(reseated).toEqual({ stage: "removed" });
    expect(registrationIntent(reseated, null)).toEqual({ send: null, why: "card is removed" });
    expect(registrationIntent(state.removed(), false).send).toBeNull();
    // The old gate held here too (a suspended key read as Suspended), so nothing changes for them.
    expect(oldSent(participant({ score: THRESHOLD, reachedPersonhood: true }), "suspended")).toBe(false);
  });
});

describe("the restore, Score.register with no key", () => {
  const ready = (overrides: Parameters<typeof read.suspended>[0] = {}) => read.suspended({ row: { score: THRESHOLD }, ...overrides });

  it("is sent for a member the score suspended, whose score qualifies, who is still seated, with no sign-up on its way", () => {
    expect(registrationIntent(state.restoring(), false)).toEqual({ send: "restore" });
    // Sitting out is still a seat in Game.Players.
    expect(registrationIntent(stateOf(ready(), OPTED_OUT), false)).toEqual({ send: "restore" });
    expect(registrationIntent(stateOf(ready({ seat: REGISTERED })), false)).toEqual({ send: "restore" });
    // Qualified by the chain's own flag, the score fallen under the threshold since.
    expect(registrationIntent(stateOf(read.suspended({ row: { score: 1, reachedPersonhood: true } })), false)).toEqual({ send: "restore" });
  });

  it("waits only while a sign-up of any surface is on its way, or the records that say so are unread", () => {
    expect(registrationIntent(state.restoring(), true)).toEqual({ send: null, why: "suspended, restore waits on sign-up" });
    expect(registrationIntent(state.restoring(), null)).toEqual({ send: null, why: "suspended, restore waits on sign-up-unread" });
    expect(registrationIntent(state.restoring(), undefined)).toEqual({ send: null, why: "suspended, restore waits on sign-up-unread" });
  });

  it("is not sent for a seat with none: they sign up first; a parked seat takes games first", () => {
    expect(registrationIntent(stateOf(ready({ seat: NO_SEAT })), false)).toEqual({ send: null, why: "suspended, restore not sent (no-seat)" });
    // Parked only at score 0, and the suspension cleared the flag: never ready while out of the games.
    for (const seat of [OUT, REMOVABLE]) {
      expect(registrationIntent(stateOf(ready({ seat })), false)).toEqual({ send: null, why: "suspended, restore not sent (needs-games)" });
    }
  });

  it("is not sent while it takes games first, or for a suspension the score did not cause", () => {
    expect(registrationIntent(state.suspended(), false)).toEqual({ send: null, why: "suspended, restore not sent (needs-games)" });
    const administrative = stateOf(read.member({ ring: "suspended" }));
    expect(registrationIntent(administrative, false)).toEqual({ send: null, why: "suspended, restore not sent (administrative)" });
  });

  it("is not sent for a row under the person's alias: the game account does not own it", () => {
    expect(registrationIntent(state.restoring(), false, false)).toEqual({
      send: null,
      why: "suspended, and the score row is not under the game account",
    });
  });

  it("is never sent for anyone who is not suspended", () => {
    for (const card of [state.devicehood(), state.candidate(), state.finishingRing(), state.member(), state.atRisk(), state.memberOut(), state.removed()]) {
      expect(registrationIntent(card, false).send).toBeNull();
    }
  });
});
