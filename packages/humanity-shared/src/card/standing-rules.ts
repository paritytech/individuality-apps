// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * The rules a card's standing is judged by (`@individuality/standing`): the
 * tier comes with every card read, at its block, and this module adds the two
 * things kept between reads.
 *
 * - The constants (`Game.NonPlayingKickoutTime`) change only with a runtime
 *   upgrade, so they are read once per `spec_version` through the package's
 *   cache.
 * - The block time is measured between the blocks the card was read at, the
 *   oldest one this device saw and the newest.
 *
 * Both are kept in memory for the life of the executable, and in the
 * product's host storage so a cold start has them at once: without the
 * oldest block a removal date would be missing for the first minutes of
 * every launch. What is stored is read as untrusted, and belongs to one
 * chain (its genesis hash).
 *
 * Never fails a card read: constants that cannot be read are null, and the
 * standing then shows no removal date, as the package rules.
 */
import {
  blockTimeMeter,
  constantsCache,
  parseConstantsEntry,
  type BlockSample,
  type ConstantsEntry,
  type StandingConstants,
  type StandingRules,
} from "@individuality/standing";
import { readStandingConstants, standingRules, type StandingTier } from "@individuality/standing/chain";
import type { PolkadotClient } from "polkadot-api";

import { describeError } from "@humanity/shared/chain/error-detail.ts";
import { loggerFor } from "@humanity/shared/logging/logger.ts";
import { getLocalKvStore } from "@humanity/shared/storage/local-kv.ts";

const logger = loggerFor("card", "standing-rules");

export const STANDING_RULES_KEY = "standing:rules";

interface Kept {
  genesis: string;
  constants: ConstantsEntry | null;
  /** The oldest block this device read a card at. */
  oldest: BlockSample | null;
}

let cache = constantsCache();
let meter = blockTimeMeter();
let kept: Kept | null = null;
let restoring: Promise<void> | null = null;

function parseSample(raw: unknown): BlockSample | null {
  if (typeof raw !== "object" || raw === null) return null;
  const { number, timestampMs } = raw as Record<string, unknown>;
  const whole = (value: unknown): value is number =>
    typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
  return whole(number) && whole(timestampMs) ? { number, timestampMs } : null;
}

/** What an earlier launch stored for `genesis`, into memory, once. */
function restore(genesis: string): Promise<void> {
  restoring ??= (async () => {
    try {
      const store = await getLocalKvStore();
      const raw = await store.getJSON<unknown>(STANDING_RULES_KEY);
      if (typeof raw !== "object" || raw === null) return;
      const stored = raw as Record<string, unknown>;
      if (stored["genesis"] !== genesis) return;
      const constants = parseConstantsEntry(stored["constants"]);
      const oldest = parseSample(stored["oldest"]);
      if (constants !== null) cache = constantsCache(constants);
      if (oldest !== null) meter.sample(oldest);
      kept = { genesis, constants, oldest };
    } catch (error: unknown) {
      logger.warning("stored standing rules could not be read: {detail}", { detail: describeError(error) });
    }
  })();
  return restoring;
}

function keep(next: Kept): void {
  if (
    kept !== null &&
    kept.genesis === next.genesis &&
    JSON.stringify(kept.constants) === JSON.stringify(next.constants) &&
    JSON.stringify(kept.oldest) === JSON.stringify(next.oldest)
  ) {
    return;
  }
  kept = next;
  void getLocalKvStore()
    .then((store) => store.setJSON(STANDING_RULES_KEY, next))
    .catch((error: unknown) => {
      logger.warning("standing rules could not be stored: {detail}", { detail: describeError(error) });
    });
}

async function constantsOf(
  client: Pick<PolkadotClient, "getUnsafeApi" | "getChainSpecData">,
  genesis: string,
): Promise<StandingConstants | null> {
  try {
    return await readStandingConstants(client, cache);
  } catch (error: unknown) {
    logger.warning("the standing constants could not be read: {detail}", { detail: describeError(error) });
    // the last ones read on this chain, whatever its runtime is now
    return cache.get({ genesis, specVersion: null });
  }
}

/**
 * The rules of a read made at `at` with `tier`: the constants of the runtime
 * the client is on, and the block time measured so far, `at` included.
 */
export async function standingRulesAt(
  client: Pick<PolkadotClient, "getUnsafeApi" | "getChainSpecData">,
  genesis: string,
  tier: StandingTier,
  at: BlockSample,
): Promise<StandingRules> {
  await restore(genesis);
  const constants = await constantsOf(client, genesis);
  // a chain that started over hands back lower numbers: the meter starts again, and so does what is kept
  const oldest = kept?.oldest != null && kept.genesis === genesis && kept.oldest.number <= at.number ? kept.oldest : at;
  meter.sample({ number: at.number, timestampMs: at.timestampMs });
  const entry = cache.snapshot();
  keep({ genesis, constants: entry?.genesis === genesis ? entry : null, oldest: { number: oldest.number, timestampMs: oldest.timestampMs } });
  return standingRules(tier, constants, meter.blockTimeMs());
}

export function resetStandingRulesForTests(): void {
  cache = constantsCache();
  meter = blockTimeMeter();
  kept = null;
  restoring = null;
}
