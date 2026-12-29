// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/** Where the player stands with the weekly games is read from Jollity's record
 *  and this product's own, and only this product's is written: never while
 *  either is unknown, and always stamped after the newest act. */
import { HUMANITY_PARTICIPATION_KEY, JOLLITY_PARTICIPATION_KEY } from "@individuality/shared-records";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getTruApi: vi.fn(),
  read: vi.fn(),
  own: { readJSON: vi.fn(), writeJSON: vi.fn() },
  getHostLocalStorage: vi.fn(),
}));

vi.mock("@humanity/shared/chain/host-api.ts", () => ({
  asProductId: (value: string) => value,
  getTruApi: mocks.getTruApi,
  getHostLocalStorage: mocks.getHostLocalStorage,
}));
vi.mock("@humanity/shared/identity/game-account.ts", () => ({ GAME_STORAGE_PRODUCT_DOMAIN: "dim2.testnet" }));
vi.mock("@humanity/shared/logging/logger.ts", () => ({
  loggerFor: () => ({ info: vi.fn(), debug: vi.fn(), warning: vi.fn(), error: vi.fn() }),
}));

import { readParticipationRecords, writeParticipationAct } from "@features/card/chain/participation-read.ts";

function stored(value: unknown): `0x${string}` {
  const bytes = new TextEncoder().encode(JSON.stringify(value));
  return `0x${Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("")}`;
}
const ok = (value: string | undefined) => ({ isOk: () => true, value: { value } });
const refused = (tag: string) => ({ isOk: () => false, error: { tag: "Domain", value: { value: { tag } } } });

beforeEach(() => {
  mocks.read.mockReset().mockResolvedValue(ok(undefined));
  mocks.own.readJSON.mockReset().mockResolvedValue(null);
  mocks.own.writeJSON.mockReset().mockResolvedValue(undefined);
  mocks.getTruApi.mockResolvedValue({ localStorage: { read: mocks.read } });
  mocks.getHostLocalStorage.mockResolvedValue(mocks.own);
});

describe("readParticipationRecords", () => {
  it("reads Jollity's record from Jollity's storage and this product's from its own", async () => {
    mocks.read.mockResolvedValue(ok(stored({ tookPartAt: 5, game: { index: 7, signedUp: true } })));
    mocks.own.readJSON.mockResolvedValue({ choice: "out", at: 9 });
    await expect(readParticipationRecords()).resolves.toEqual({
      jollity: { tookPartAt: 5, game: { index: 7, signedUp: true } },
      humanity: { choice: "out", at: 9 },
    });
    expect(mocks.read).toHaveBeenCalledWith({ product: "dim2.testnet", key: JOLLITY_PARTICIPATION_KEY });
    expect(mocks.own.readJSON).toHaveBeenCalledWith(HUMANITY_PARTICIPATION_KEY);
  });

  it("answers no record for none, and for a read of Jollity's the host refused", async () => {
    await expect(readParticipationRecords()).resolves.toEqual({ jollity: null, humanity: null });
    mocks.read.mockResolvedValue(refused("AccessNotGranted"));
    await expect(readParticipationRecords()).resolves.toEqual({ jollity: null, humanity: null });
  });

  it.each<[string, () => void, "jollity" | "humanity"]>([
    ["Jollity's read failed", () => mocks.read.mockRejectedValue(new Error("bridge closed")), "jollity"],
    ["Jollity's record does not parse", () => mocks.read.mockResolvedValue(ok(stored({ tookPartAt: "soon" }))), "jollity"],
    ["this product's read failed", () => mocks.own.readJSON.mockRejectedValue(new Error("no storage")), "humanity"],
    ["this product's record does not parse", () => mocks.own.readJSON.mockResolvedValue({ choice: "pause", at: 1 }), "humanity"],
  ])("answers unknown when %s", async (_case, arrange, which) => {
    arrange();
    const records = await readParticipationRecords();
    expect(records[which]).toBeUndefined();
  });
});

describe("writeParticipationAct", () => {
  it("writes an opt-out stamped after the newest act, even one stamped ahead of this clock", async () => {
    const future = Date.now() + 60_000;
    await expect(writeParticipationAct("opt-out", { jollity: { tookPartAt: future }, humanity: null })).resolves.toEqual({ choice: "out", at: future + 1 });
    expect(mocks.own.writeJSON).toHaveBeenCalledWith(HUMANITY_PARTICIPATION_KEY, { choice: "out", at: future + 1 });
  });

  it("writes a skip of one game, with the game it sits out", async () => {
    await expect(writeParticipationAct({ skip: 7 }, { jollity: { tookPartAt: 3 }, humanity: null })).resolves.toEqual({ choice: "skip", at: expect.any(Number), game: 7 });
    expect(mocks.own.writeJSON).toHaveBeenCalledWith(HUMANITY_PARTICIPATION_KEY, { choice: "skip", at: expect.any(Number), game: 7 });
    expect((mocks.own.writeJSON.mock.calls[0]![1] as { at: number }).at).toBeGreaterThan(3);
  });

  it("writes the way back in", async () => {
    const next = await writeParticipationAct("take-part", { jollity: null, humanity: { choice: "out", at: 3 } });
    expect(next.choice).toBe("in");
    expect(next.at).toBeGreaterThan(3);
  });

  it.each([
    ["Jollity's record is unknown", { jollity: undefined, humanity: null }],
    ["this product's record is unknown", { jollity: null, humanity: undefined }],
  ] as const)("writes nothing while %s, and says so", async (_case, records) => {
    await expect(writeParticipationAct("opt-out", records)).rejects.toThrow();
    expect(mocks.own.writeJSON).not.toHaveBeenCalled();
  });

  it("rejects when storage did not take it", async () => {
    mocks.own.writeJSON.mockRejectedValue(new Error("storage full"));
    await expect(writeParticipationAct("opt-out", { jollity: null, humanity: null })).rejects.toThrow("storage full");
  });
});
