// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/** Which game's at-risk sheet this device has already answered. One
 *  sheet per game: once it is put away, for either reason, the home stays
 *  quiet until the next game. Read synchronously like the other per-device
 *  flags, so a returning visit never sees it flash. Keyed on the network
 *  alone, so a query-cache schema bump does not raise the sheet again. */
import { loggerFor } from "@humanity/shared/logging/logger.ts";
import { NETWORK_SCOPE } from "@shared/chain/query-persistence.ts";

// The key keeps the name it shipped under, so an answer stored by an earlier
// build still reads (and `query-persistence.ts` still knows it by that name).
const KEY = `humanity-prizes:caution-sheet:${NETWORK_SCOPE}`;
const VERSION = 1;

const logger = loggerFor("card", "at-risk-sheet-store");

let cached: number | null | undefined;

/** The game index whose sheet was put away, or null. */
export function readAtRiskSheetAnswered(): number | null {
  if (cached !== undefined) return cached;
  try {
    const raw = window.localStorage.getItem(KEY);
    const parsed: unknown = raw == null ? null : JSON.parse(raw);
    const record = parsed as { version?: unknown; gameIndex?: unknown } | null;
    cached =
      record != null && record.version === VERSION && typeof record.gameIndex === "number"
        ? record.gameIndex
        : null;
  } catch {
    cached = null;
  }
  return cached;
}

export function answerAtRiskSheet(gameIndex: number): void {
  cached = gameIndex;
  try {
    window.localStorage.setItem(KEY, JSON.stringify({ version: VERSION, gameIndex }));
  } catch (error: unknown) {
    logger.warning("could not remember the at-risk sheet: {error}", { error });
  }
}

export function resetAtRiskSheetStoreForTests(): void {
  cached = undefined;
}
