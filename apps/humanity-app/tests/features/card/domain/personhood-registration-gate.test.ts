// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import { describe, expect, it } from "vitest";

import {
  registrationGate,
  stopBackoffMs,
  type RegistrationGateInput,
} from "@features/card/domain/personhood-registration.ts";
import type { GameRead } from "@individuality/standing";

import { OUT, read, state, stateOf } from "../../../support/card-states.ts";

/** Cleared the threshold, the key not sent: the card the first registration is for. */
const ready = state.finishingRegister();
/** No game on: nothing holds a restore back. */
const BETWEEN_GAMES: GameRead = { kind: "none", lastIndex: 6, next: null };
const OPEN_SIGN_UP: GameRead = {
  kind: "game",
  index: 7,
  phase: "registration",
  startAt: 10_000 + 86_400,
  registrationEndsAt: 10_000 + 3_600,
  playEndsAt: 10_000 + 86_700,
  registered: false,
  next: null,
};
const base: RegistrationGateInput = {
  live: true,
  card: { kind: "card", owner: "5Owner", state: ready, playAccount: "5Play" },
  busy: false,
  pausedUntil: 0,
  record: null,
  now: 10_000_000,
};

describe("registrationGate", () => {
  it("names every reason not to fire, in order", () => {
    expect(registrationGate({ ...base, live: false }).kind).toBe("not-live");
    expect(registrationGate({ ...base, card: undefined }).kind).toBe("no-card");
    expect(registrationGate({ ...base, card: { kind: "account-unavailable" } }).kind).toBe("no-card");
    expect(registrationGate({ ...base, busy: true }).kind).toBe("in-flight");
    expect(registrationGate({ ...base, pausedUntil: base.now + 1 }).kind).toBe("paused");
    expect(registrationGate({ ...base, pausedUntil: Number.POSITIVE_INFINITY }).detail).toContain(
      "paused for this launch",
    );
    expect(registrationGate(base)).toEqual({
      kind: "firing",
      send: "register",
      detail: "register: card is finishing; owner 5Owner, card plays as 5Play",
    });
  });

  it("is not ready for a card that calls for no send, and says which card it is", () => {
    const gate = (card: RegistrationGateInput["card"]) => registrationGate({ ...base, card });
    const of = (cardState: typeof ready) => ({ kind: "card", owner: "5Owner", state: cardState, playAccount: "5Play" }) as const;
    expect(gate(of(state.member()))).toEqual({ kind: "not-ready", detail: "card is member; owner 5Owner, card plays as 5Play" });
    expect(gate(of(state.candidate(4))).detail).toContain("card is candidate, score 4/10");
    expect(gate(of(state.finishingRing())).kind).toBe("not-ready");
    expect(gate(of(state.devicehood())).detail).toContain("card is devicehood");
    // A removed person's registration would send the same key again, and be refused over and over.
    expect(gate(of(state.removed()))).toEqual({ kind: "not-ready", detail: "card is removed; owner 5Owner, card plays as 5Play" });
  });

  it("fires the restore for a suspended member the standing says to send for, under the same holds", () => {
    const restoring = { kind: "card", owner: "5Owner", state: state.restoring(), playAccount: "5Play" } as const;
    const input: RegistrationGateInput = { ...base, card: restoring, game: BETWEEN_GAMES };
    expect(registrationGate(input)).toEqual({
      kind: "firing",
      send: "restore",
      detail: "restore: card is suspended; owner 5Owner, card plays as 5Play",
    });
    // The same record, the same backoff, the same holds as the first registration.
    expect(registrationGate({ ...input, busy: true }).kind).toBe("in-flight");
    expect(registrationGate({ ...input, pausedUntil: base.now + 1 }).kind).toBe("paused");
    expect(registrationGate({ ...input, hasSubmissionLock: false }).kind).toBe("unsupported-host");
    const stopped = { status: "stopped" as const, candidate: "5C", at: base.now, kind: "failed" as const, attempts: 1 };
    expect(registrationGate({ ...input, record: stopped }).kind).toBe("holding");
  });

  it("holds the restore back, with the reason, until it may go", () => {
    const of = (cardState: typeof ready, ownRow = true) =>
      ({ kind: "card", owner: "5Owner", state: cardState, playAccount: "5Play", ownRow }) as const;
    const gate = (card: RegistrationGateInput["card"], game: GameRead | null) => registrationGate({ ...base, card, game });
    // never while a game's sign-up window is open: the chat worker's sign-up shares the fee-free allowance
    expect(gate(of(state.restoring()), { ...OPEN_SIGN_UP, registrationEndsAt: base.now / 1000 + 60 })).toEqual({
      kind: "not-ready",
      detail: "suspended, restore waits on sign-up-window; owner 5Owner, card plays as 5Play",
    });
    expect(gate(of(state.restoring()), null).detail).toContain("restore waits on game-unread");
    expect(gate(of(state.suspended()), BETWEEN_GAMES).detail).toContain("restore not sent (needs-games)");
    expect(gate(of(stateOf(read.suspended({ row: { score: 10 }, seat: OUT }))), BETWEEN_GAMES).detail).toContain("restore not sent (no-seat)");
    expect(gate(of(state.restoring(), false), BETWEEN_GAMES).detail).toContain("the score row is not under the game account");
  });

  it("says when a held registration may try again", () => {
    const record = {
      status: "stopped" as const,
      candidate: "5C",
      at: base.now,
      kind: "refused" as const,
      attempts: 2,
    };
    const gate = registrationGate({ ...base, record });
    expect(gate.kind).toBe("holding");
    expect(gate.detail).toContain("stopped (refused, 2x)");
    expect(gate.detail).toContain(new Date(base.now + stopBackoffMs(2)).toISOString());
  });
});
