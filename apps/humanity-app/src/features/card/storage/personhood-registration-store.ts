// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/** The per-person record of the automatic `Score.register`, in
 *  `localStorage` like the other per-device flags: it must be readable
 *  synchronously on the render that decides whether to send, so a reload
 *  while a registration is in flight never sends a second one. Keyed by the
 *  username owner (one candidate account per owner on a device); the record
 *  names the candidate it was for. Keyed on the network alone, so a query
 *  cache schema bump does not forget a registration on its way. */
import type { PersonhoodRegistrationRecord } from "@features/card/domain/personhood-registration.ts";
import { loggerFor } from "@humanity/shared/logging/logger.ts";
import { NETWORK_SCOPE } from "@shared/chain/query-persistence.ts";

const PREFIX = `humanity-prizes:personhood-registration:${NETWORK_SCOPE}:`;
const VERSION = 1;

const logger = loggerFor("card", "personhood-registration-store");

const STATUSES: Record<PersonhoodRegistrationRecord["status"], true> = {
  sending: true,
  sent: true,
  stopped: true,
};

/** Null means absent. Undefined means storage or the stored receipt could not be read. */
export function readPersonhoodRegistration(owner: string): PersonhoodRegistrationRecord | null | undefined {
  try {
    const raw = window.localStorage.getItem(PREFIX + owner);
    if (raw == null) return null;
    const parsed = JSON.parse(raw) as {
      version?: unknown;
      record?: Partial<PersonhoodRegistrationRecord>;
    } | null;
    const record = parsed?.record;
    if (
      parsed?.version !== VERSION ||
      record == null ||
      !Number.isFinite(record.at) ||
      typeof record.status !== "string" ||
      !Object.hasOwn(STATUSES, record.status) ||
      (record.status === "stopped"
        ? (record.candidate !== null && typeof record.candidate !== "string") ||
          typeof record.attempts !== "number" || !Number.isInteger(record.attempts) || record.attempts < 1 ||
          (record.kind !== "failed" && record.kind !== "refused" && record.kind !== "unsupported-host")
        : typeof record.candidate !== "string" || record.candidate.length === 0) ||
      (record.nonce !== undefined &&
        (!Number.isSafeInteger(record.nonce) || record.nonce < 0)) ||
      (record.status === "sent" && typeof record.txHash !== "string")
    ) {
      return undefined;
    }
    // Optional hints: a malformed one is dropped, never the whole receipt.
    if (record.status === "stopped") {
      if (record.notIncluded !== true || record.kind !== "failed") delete record.notIncluded;
      if (record.retrySoon !== true || record.notIncluded !== true) delete record.retrySoon;
    }
    return record as PersonhoodRegistrationRecord;
  } catch {
    return undefined;
  }
}

/** A provisional receipt can settle after the initiating mutation returned.
 * A local write and a write from another tab must both wake the retry timer. */
export function subscribePersonhoodRegistration(owner: string, changed: () => void): () => void {
  const key = PREFIX + owner;
  const storageChanged = (event: StorageEvent) => {
    if (event.key === key || event.key === null) changed();
  };
  window.addEventListener(key, changed);
  window.addEventListener("storage", storageChanged);
  return () => {
    window.removeEventListener(key, changed);
    window.removeEventListener("storage", storageChanged);
  };
}

export function writePersonhoodRegistration(
  owner: string,
  record: PersonhoodRegistrationRecord,
): boolean {
  try {
    window.localStorage.setItem(PREFIX + owner, JSON.stringify({ version: VERSION, record }));
    window.dispatchEvent(new Event(PREFIX + owner));
    return true;
  } catch (error: unknown) {
    logger.warning("could not remember the registration: {error}", { error });
    return false;
  }
}

export function clearPersonhoodRegistration(owner: string): void {
  try {
    window.localStorage.removeItem(PREFIX + owner);
    window.dispatchEvent(new Event(PREFIX + owner));
  } catch (error: unknown) {
    logger.warning("could not forget the registration: {error}", { error });
  }
}
