// @vitest-environment jsdom
// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/** Humanity's word to Jollity that a Membership ended: written to this
 *  product's host storage when the card's standing is removed, scoped by the
 *  People chain's genesis and the game account, and cleared as soon as the
 *  score row carries a recognition again. */
import { HUMANITY_REMOVED_KEY, removedRecordFor } from "@individuality/shared-records";
import { cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const host = vi.hoisted(() => ({
  entries: new Map<string, unknown>(),
  writes: [] as { key: string; value: unknown }[],
  failWrites: false,
}));

vi.mock("@humanity/shared/chain/host-api.ts", () => ({
  getHostLocalStorage: () =>
    Promise.resolve({
      readJSON: (key: string) => Promise.resolve(host.entries.get(key) ?? null),
      writeJSON: (key: string, value: unknown) => {
        if (host.failWrites) return Promise.reject(new Error("storage refused"));
        host.writes.push({ key, value });
        host.entries.set(key, value);
        return Promise.resolve();
      },
    }),
}));

import { removedVerdict, resetRemovedRecordForTests, useRemovedRecord } from "@features/card/hooks/use-removed-record.ts";
import { resolveNetwork } from "@humanity/shared/chain/networks.ts";
import { envConfig } from "@humanity/shared/config/env.ts";
import { cardOf, read } from "../../../support/card-states.ts";

const GENESIS = resolveNetwork(envConfig.chain.network).peopleChain.genesisHash;
const removed = () => cardOf(read.removed());
const account = () => removed().playerIdentities.accountAddress;
const stored = (who = account()) => removedRecordFor(host.entries.get(HUMANITY_REMOVED_KEY), { genesis: GENESIS, account: who });
const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

beforeEach(() => {
  host.entries.clear();
  host.writes.length = 0;
  host.failWrites = false;
  resetRemovedRecordForTests();
});
afterEach(cleanup);

describe("removedVerdict", () => {
  it("records a removed standing, with or without a candidate's row since", () => {
    expect(removedVerdict(removed())).toBe("removed");
    // Seated again as a candidate: the key stays suspended, and the row is not a recognised one.
    expect(removedVerdict(cardOf(read.candidate({ ring: "suspended" })))).toBe("removed");
  });

  it("clears on a row that carries a recognition, which a removed account cannot have", () => {
    for (const card of [cardOf(read.member()), cardOf(read.atRisk()), cardOf(read.finishingRing()), cardOf(read.suspended())]) {
      expect(removedVerdict(card), card.state.stage).toBe("clear");
    }
  });

  it("leaves the record alone for a person with no row, or a candidate's, while the ring was never asked about their key", () => {
    for (const card of [cardOf(read.fresh()), cardOf(read.candidate())]) {
      expect(removedVerdict(card), card.state.stage).toBe("keep");
    }
    // a card restored from storage with no snapshot says nothing of the ring either
    const { snapshot: _dropped, ...restored } = cardOf(read.candidate());
    expect(removedVerdict(restored as Parameters<typeof removedVerdict>[0])).toBe("keep");
  });

  it("clears once the ring answers for the person's own key and does not hold it suspended: a chain that started over", () => {
    // the same genesis, the record written before the restart: no row any more, and the key not in the ring
    for (const ring of ["absent", "onboarding", "included"] as const) {
      expect(removedVerdict(cardOf(read.fresh({ ring }))), ring).toBe("clear");
      expect(removedVerdict(cardOf(read.candidate({ ring }))), ring).toBe("clear");
    }
    expect(removedVerdict(cardOf(read.finishingRegister()))).toBe("clear");
  });
});

describe("useRemovedRecord", () => {
  it("writes the record for a removed card, scoped by genesis and the game account, once", async () => {
    const view = renderHook(({ card }) => useRemovedRecord(card), { initialProps: { card: removed() } });
    await waitFor(() => expect(stored()).not.toBeNull());
    expect(stored()).toMatchObject({ account: account(), at: expect.any(Number) });
    expect(Object.keys(host.entries.get(HUMANITY_REMOVED_KEY) as object)).toEqual([GENESIS.toLowerCase()]);
    // Another account on the same network is not held to it.
    expect(stored("5SomeoneElse")).toBeNull();

    // Every later read of the same card, and a second reader of it, write nothing more.
    view.rerender({ card: removed() });
    renderHook(() => useRemovedRecord(removed()));
    await settle();
    expect(host.writes).toHaveLength(1);
  });

  it("clears the record once the score row is recognised or suspended again", async () => {
    host.entries.set(HUMANITY_REMOVED_KEY, { [GENESIS.toLowerCase()]: { account: account(), at: 1 } });
    renderHook(() => useRemovedRecord(cardOf(read.member())));
    await waitFor(() => expect(host.writes).toHaveLength(1));
    expect(stored()).toBeNull();
    expect(host.entries.get(HUMANITY_REMOVED_KEY)).toEqual({});
  });

  it("writes nothing to clear when there is no record", async () => {
    renderHook(() => useRemovedRecord(cardOf(read.suspended())));
    await settle();
    expect(host.writes).toEqual([]);
  });

  it("leaves the record as it is for a card that says nothing either way, and for no card", async () => {
    const before = { [GENESIS.toLowerCase()]: { account: account(), at: 1 } };
    host.entries.set(HUMANITY_REMOVED_KEY, before);
    renderHook(() => useRemovedRecord(cardOf(read.candidate())));
    renderHook(() => useRemovedRecord(cardOf(read.fresh())));
    renderHook(() => useRemovedRecord(undefined));
    await settle();
    expect(host.writes).toEqual([]);
    expect(host.entries.get(HUMANITY_REMOVED_KEY)).toBe(before);
  });

  it("follows the card from removed to recognised: a network that started over", async () => {
    const view = renderHook(({ card }) => useRemovedRecord(card), { initialProps: { card: removed() } });
    await waitFor(() => expect(stored()).not.toBeNull());
    view.rerender({ card: cardOf(read.member()) });
    await waitFor(() => expect(stored()).toBeNull());
    expect(host.writes).toHaveLength(2);
  });

  it("does not count a write storage refused as made: the next reader of the card writes it", async () => {
    host.failWrites = true;
    const first = renderHook(() => useRemovedRecord(removed()));
    await settle();
    expect(stored()).toBeNull();
    first.unmount();

    host.failWrites = false;
    renderHook(() => useRemovedRecord(removed()));
    await waitFor(() => expect(stored()).not.toBeNull());
  });
});
