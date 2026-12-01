// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import { describe, expect, it, vi } from "vitest";
import { registrationTurnDependencies, runRegistrationTurn } from "@features/card/storage/game-registration-turn.ts";

function host() {
  const records = new Map<string, unknown>();
  const held = new Set<string>();
  return {
    storage: async () => ({
      readJSON: async (key: string) => records.get(key) ?? null,
      writeJSON: async (key: string, value: unknown) => { records.set(key, value); },
    }),
    lock: async (key: string, run: () => Promise<void>) => {
      if (held.has(key)) return;
      held.add(key);
      try { await run(); } finally { held.delete(key); }
    },
  };
}
const current = () => true;

describe("weekly registration across opens", () => {
  it("queues a manual tap behind an automatic check that finds no prior receipt", async () => {
    const reading = Promise.withResolvers<void>();
    const receipt = Promise.withResolvers<null>();
    const deps = {
      ...registrationTurnDependencies(),
      storage: async () => ({
        readJSON: async () => { reading.resolve(); return receipt.promise; },
        writeJSON: async () => {},
      }),
    };
    const manual = vi.fn(async () => {});
    const automatic = vi.fn(async () => {});
    const checking = runRegistrationTurn(deps, "weekly", 8, "automatic", current, automatic);
    await reading.promise;
    const tap = runRegistrationTurn(deps, "weekly", 8, "manual", current, manual);
    receipt.resolve(null);
    await Promise.all([checking, tap]);
    expect(manual).toHaveBeenCalledOnce();
    expect(automatic).not.toHaveBeenCalled();
  });

  it("requires an explicit registration, then admits only one renewal across tabs and reloads", async () => {
    const deps = host();
    const submit = vi.fn(async () => {});
    const turn = (game: number, source: "manual" | "automatic", key = "one") =>
      runRegistrationTurn(deps, key, game, source, current, submit);
    await turn(8, "automatic");
    expect(submit).not.toHaveBeenCalled();
    await turn(7, "manual");
    await Promise.all([turn(8, "automatic"), turn(8, "automatic")]);
    await turn(8, "automatic");
    await turn(8, "automatic", "another account");
    await turn(10, "automatic");
    expect(submit).toHaveBeenCalledTimes(2);
  });

  it("remembers a refused automatic attempt and allows an explicit retry", async () => {
    const deps = host();
    const submit = vi.fn(async () => {});
    await runRegistrationTurn(deps, "one", 7, "manual", current, submit);
    submit.mockRejectedValueOnce(new Error("refused"));
    await expect(runRegistrationTurn(deps, "one", 8, "automatic", current, submit)).rejects.toThrow("refused");
    await runRegistrationTurn(deps, "one", 8, "automatic", current, submit);
    await runRegistrationTurn(deps, "one", 8, "manual", current, submit);
    expect(submit).toHaveBeenCalledTimes(3);
  });

  it("keeps the tap usable when an embedded page denies locks and never replays an error inside the lock", async () => {
    const deps = host();
    const denied = { ...deps, lock: async () => { throw new Error("lock unavailable"); } };
    const submit = vi.fn(async () => {});
    await runRegistrationTurn(denied, "one", 7, "manual", current, submit);
    await expect(runRegistrationTurn(denied, "one", 8, "automatic", current, submit)).rejects.toThrow();
    submit.mockRejectedValueOnce(new Error("refused"));
    await expect(runRegistrationTurn(deps, "one", 8, "manual", current, submit)).rejects.toThrow("refused");
    expect(submit).toHaveBeenCalledTimes(2);
  });

  it("rechecks the target after reserving it and leaves manual registration available without a lock", async () => {
    const deps = host();
    const submit = vi.fn(async () => {});
    await runRegistrationTurn(deps, "one", 7, "manual", current, submit);
    const stale = vi.fn().mockReturnValueOnce(true).mockReturnValue(false);
    await runRegistrationTurn(deps, "one", 8, "automatic", stale, submit);
    await runRegistrationTurn({ ...deps, lock: undefined }, "one", 9, "automatic", current, submit);
    await runRegistrationTurn({ ...deps, lock: undefined }, "one", 9, "manual", current, submit);
    expect(submit).toHaveBeenCalledTimes(2);
  });
});
