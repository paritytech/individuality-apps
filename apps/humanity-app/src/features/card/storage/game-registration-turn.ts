// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/** One registration at a time across Humanity tabs. Remember the game before
 * asking the signer, so closing a tab or declining never repeats its request. */
import { getHostLocalStorage } from "@humanity/shared/chain/host-api.ts";
import { loggerFor } from "@humanity/shared/logging/logger.ts";
import { describeError } from "@humanity/shared/chain/error-detail.ts";
import { withTimeout } from "@humanity/shared/utils/with-timeout.ts";

type Source = "manual" | "automatic";
interface Dependencies {
  lock: ((key: string, run: () => Promise<void>, source: Source) => Promise<void>) | undefined;
  storage: () => Promise<{
    readJSON(key: string): Promise<unknown>;
    writeJSON(key: string, value: unknown): Promise<void>;
  } | null>;
}

const logger = loggerFor("card", "registration-turn");
export function registrationTurnDependencies(): Dependencies {
  return {
    storage: getHostLocalStorage,
    lock: navigator.locks && (async (key, run, source) => {
      await navigator.locks.request(key, { ifAvailable: source === "automatic" }, async (lock) => {
        if (lock) await run();
      });
    }),
  };
}

export async function runRegistrationTurn(
  deps: Dependencies, key: string, game: number, source: Source,
  current: () => boolean, submit: () => Promise<void>,
): Promise<void> {
  if (!deps.lock && source === "automatic") return;
  const takeTurn = async () => {
    if (!current()) return;
    try {
      const store = await withTimeout(deps.storage(), 5_000, "Registration storage unavailable");
      if (store == null && source === "automatic") return;
      if (store) {
        // Register is the initial opt-in. Renewal continues only from the
        // immediately preceding game. The caller also checks actual attendance.
        const receipt = key + "." + game;
        if (source === "automatic") {
          const [previous, attempted] = await withTimeout(Promise.all([
            store.readJSON(key + "." + (game - 1)), store.readJSON(receipt),
          ]), 5_000, "Registration read timed out");
          if (previous !== true || attempted !== null) return;
        }
        if (!current()) return;
        await withTimeout(store.writeJSON(receipt, true), 5_000, "Registration write timed out");
      }
    } catch (error) {
      logger.error("could not remember the weekly registration: {detail}", { detail: describeError(error) });
      if (source === "automatic") return;
    }
    if (current()) await submit();
  };
  if (!deps.lock) return takeTurn();
  let acquired = false;
  try {
    await deps.lock(key, async () => {
      acquired = true;
      await takeTurn();
    }, source);
  } catch (error) {
    // Some embedded pages expose Web Locks but refuse to grant them. A tap
    // still works there. An error after acquisition must never replay it.
    if (source === "automatic" || acquired) throw error;
    logger.warning("registration lock unavailable: {detail}", { detail: describeError(error) });
    await takeTurn();
  }
}
