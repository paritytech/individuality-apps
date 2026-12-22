// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * The weekly-game sign-up on its way, or just ended, read from the two stores
 * it is kept in: Jollity's host
 * storage, which its chat and app write, and this product's own, which this
 * home's sign-up writes (`game-sign-up.ts`).
 *
 * Tapping Register signs the shared game account up. Signing, proving and
 * entering the draws take up to half a minute before the transaction is in a
 * block, and the chain shows nothing until then, so a home would offer
 * Register for a sign-up already under way. Each product keeps a record of
 * every step of its own sign-ups in its own storage: a product reads another's
 * through a `trustedProducts` storage grant (Jollity's manifest grants peopl
 * storage) but never writes it. So this reads both and keeps the latest.
 *
 * The key, the shape, the lifetimes and the store are the contract between
 * the two products, `@individuality/shared-records`; what is this product's
 * is the storage handles: truapi's cross-product read of Jollity's storage,
 * which answers hex, and this product's raw host storage.
 */
import {
  ENDED_TTL_MS, GAME_REGISTRATION_KEY, MAX_CLOCK_SKEW_MS, REGISTERING_TTL_MS, SENT_TTL_MS, liveGameRegistration,
  decodeStoredJSON,
  gameRegistrationStore,
  latestGameRegistration,
  type GameRegistration,
  type GameRegistrationStore,
  registrationInFlight,
  type JSONStorage,
} from "@individuality/shared-records";

import { asProductId, getHostLocalStorage, getTruApi } from "@humanity/shared/chain/host-api.ts";
import { GAME_STORAGE_PRODUCT_DOMAIN } from "@humanity/shared/identity/game-account.ts";
import { loggerFor } from "@humanity/shared/logging/logger.ts";
import { withTimeout } from "@humanity/shared/utils/with-timeout.ts";

const logger = loggerFor("card", "game-registration");

/** A local storage read answers in milliseconds; anything slower is a stuck host. */
const READ_TIMEOUT_MS = 5_000;

/** The host refused the read: `AccessNotGranted` when Jollity's manifest grants this product no storage. */
export class ReadRefused extends Error {
  constructor(readonly reason: string) {
    super(`Jollity's storage refused the read: ${reason}`);
  }
}

/** Jollity's storage as this product may read it, or null outside a host. */
export async function jollityStorage(): Promise<JSONStorage | null> {
  const truApi = await getTruApi();
  if (truApi == null) return null;
  return {
    async readJSON(key) {
      const result = await truApi.localStorage.read({ product: asProductId(GAME_STORAGE_PRODUCT_DOMAIN), key });
      if (!result.isOk()) {
        const error = result.error;
        throw new ReadRefused(error.tag === "Domain" ? error.value.value.tag : error.tag);
      }
      return result.value.value == null ? null : decodeStoredJSON(result.value.value);
    },
  };
}

const jollity = gameRegistrationStore(jollityStorage);

/** This product's record of its own sign-ups, in its own host storage: read here, written by `game-sign-up.ts`. */
const ownGameRegistration: GameRegistrationStore = gameRegistrationStore(getHostLocalStorage);

type Source = "jollity" | "humanity";

/** The last outcome logged per store, so a refused read polled every few seconds logs once. */
const lastOutcome: Record<Source, string | null> = { jollity: null, humanity: null };
function note(source: Source, outcome: string, detail?: string): void {
  if (outcome === lastOutcome[source]) return;
  lastOutcome[source] = outcome;
  logger.info("game registration read {outcome} from={source} {detail}", {
    outcome,
    source: source === "jollity" ? GAME_STORAGE_PRODUCT_DOMAIN : "own storage",
    detail: detail ?? "",
  });
}

async function readOne(
  source: Source,
  store: GameRegistrationStore,
  now: number,
): Promise<GameRegistration | null> {
  try {
    const record = await withTimeout(
      store.read(now),
      READ_TIMEOUT_MS,
      `Timed out reading the game registration from ${source}.`,
    );
    note(
      source,
      record == null
        ? "none"
        : `live game=${record.gameIndex} phase=${record.phase} surface=${record.surface}`,
    );
    return record;
  } catch (error) {
    if (error instanceof ReadRefused) note(source, "refused", error.reason);
    else note(source, "failed", error instanceof Error ? error.message : String(error));
    return null;
  }
}

/** Filter before choosing the latest: our own registering record can be newer
 * than a competing sign-up, and a live record may belong to another game. */
export async function readBlockingGameRegistration(game: number, ownAttempt?: number) {
  const now = Date.now();
  async function pending(open: () => Promise<JSONStorage | null>) {
    const store = await open();
    if (!store) throw new Error("Registration storage unavailable");
    const raw = await store.readJSON(GAME_REGISTRATION_KEY);
    if (raw == null) return null;
    // Validate before applying the shared lifetime. Only a well-formed
    // expired record proves that the host has no live attempt here.
    const at = typeof raw === "object" && "at" in raw ? raw.at : null;
    if (typeof at !== "number" || !Number.isFinite(at) || at > now + MAX_CLOCK_SKEW_MS ||
        !liveGameRegistration(raw, at)) throw new Error("Unreadable registration record");
    return liveGameRegistration(raw, now);
  }
  const [other, own] = await withTimeout(Promise.all([pending(jollityStorage), pending(getHostLocalStorage)]),
    READ_TIMEOUT_MS, "Registration lookup timed out");
  return latestGameRegistration([other, own?.attempt === ownAttempt ? null : own]
    .filter((record) => record?.gameIndex === game && record.phase !== "failed"));
}

/** The longest any sign-up record is on its way, by the lifetimes every surface writes it under. */
const LONGEST_ON_ITS_WAY_MS = Math.max(REGISTERING_TTL_MS, SENT_TTL_MS, ENDED_TTL_MS) + MAX_CLOCK_SKEW_MS;

/** Each store's unreadable record, as first seen, so it holds the restore no longer than a readable one could. */
const unreadableSince = new Map<string, { raw: string; since: number }>();

/**
 * Whether an unreadable record has held the restore as long as any sign-up
 * could be on its way: by its own time where it has one, else since this
 * home first saw it unchanged. A surface whose newer build writes a shape
 * this one cannot parse holds the restore minutes at most, not until it
 * writes again.
 */
function heldLongEnough(source: string, raw: unknown, now: number): boolean {
  const at = typeof raw === "object" && raw !== null && "at" in raw ? raw.at : null;
  if (typeof at === "number" && Number.isFinite(at)) return now - at > LONGEST_ON_ITS_WAY_MS;
  const key = JSON.stringify(raw) ?? String(raw);
  const seen = unreadableSince.get(source);
  if (seen?.raw !== key) {
    unreadableSince.set(source, { raw: key, since: now });
    return false;
  }
  return now - seen.since > LONGEST_ON_ITS_WAY_MS;
}

/**
 * Whether a sign-up of any surface, for any game, is on its way (registering
 * or sent, within its lifetime), read from both stores for the restore's
 * guard (`restoreMembership`): the restore and a sign-up take the same
 * account's fee-free allowance, one at a time. Null when a store could not
 * be read, which holds the restore: unlike `readGameRegistration`, a failed
 * or malformed read is not taken for none. A store the host refuses (a
 * manifest that grants no storage) holds no sign-up this home could see,
 * and a malformed record holds no longer than any sign-up's lifetime
 * (`heldLongEnough`).
 */
export async function readSignUpOnItsWay(now: number = Date.now()): Promise<boolean | null> {
  async function inFlight(source: string, open: () => Promise<JSONStorage | null>): Promise<boolean> {
    const store = await open();
    if (!store) throw new Error("Registration storage unavailable");
    try {
      const raw = await store.readJSON(GAME_REGISTRATION_KEY);
      if (raw == null) return false;
      const at = typeof raw === "object" && "at" in raw ? raw.at : null;
      // Only a well-formed record says anything; a malformed one holds.
      if (typeof at !== "number" || !Number.isFinite(at) || !liveGameRegistration(raw, at)) {
        if (heldLongEnough(source, raw, now)) return false;
        throw new Error("Unreadable registration record");
      }
      return registrationInFlight(liveGameRegistration(raw, now));
    } catch (error) {
      if (error instanceof ReadRefused) return false;
      throw error;
    }
  }
  try {
    const answers = await withTimeout(Promise.all([inFlight("jollity", jollityStorage), inFlight("humanity", getHostLocalStorage)]),
      READ_TIMEOUT_MS, "Registration lookup timed out");
    return answers.some(Boolean);
  } catch (error) {
    logger.warning("the sign-up records could not be read for the restore: {detail}", {
      detail: error instanceof Error ? error.message : String(error),
    });
    return null;
  }
}

/**
 * The latest record of a sign-up, Jollity's or this home's, or null: none,
 * outside a host, refused by a manifest that grants no storage, malformed,
 * stale or timed out. One store failing never hides the other. Never throws;
 * the chain read stays the answer whenever this has none.
 */
export async function readGameRegistration(
  now: number = Date.now(),
): Promise<GameRegistration | null> {
  return latestGameRegistration(await Promise.all([
    readOne("jollity", jollity, now), readOne("humanity", ownGameRegistration, now),
  ]));
}
