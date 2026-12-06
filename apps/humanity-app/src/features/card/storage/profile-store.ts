// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/** The photo and display name a person set for their card, kept on
 *  this device per account. The display name lives only here; the
 *  photo is the last published avatar this device saw (`use-profile.ts`).
 *  Read synchronously like the other per-device records, so a returning
 *  visit never sees the setup card flash. */
import { loggerFor } from "@humanity/shared/logging/logger.ts";
import { NETWORK_SCOPE } from "@shared/chain/query-persistence.ts";

const VERSION = 1;

const logger = loggerFor("card", "profile-store");

export interface StoredProfile {
  /** Empty when the person set none: the card shows the username. */
  displayName: string;
  /** The photo as a data URL (`profile-photo.ts`). */
  photoUrl: string | null;
  /** The published avatar's Bulletin CID, which the Pocket card draws from. */
  avatarCid: string | null;
}

export const EMPTY_PROFILE: StoredProfile = { displayName: "", photoUrl: null, avatarCid: null };

/** Whether the person has done the setup the home asks for. */
export function profileIsSet(profile: StoredProfile): boolean {
  return profile.displayName !== "" || profile.photoUrl != null;
}

function keyFor(accountAddress: string): string {
  return `humanity-prizes:profile:${NETWORK_SCOPE}:${accountAddress}`;
}

const cache = new Map<string, StoredProfile>();

export function readProfile(accountAddress: string): StoredProfile {
  const cached = cache.get(accountAddress);
  if (cached != null) return cached;
  let profile = EMPTY_PROFILE;
  try {
    const raw = window.localStorage.getItem(keyFor(accountAddress));
    const parsed: unknown = raw == null ? null : JSON.parse(raw);
    const record = parsed as
      | { version?: unknown; displayName?: unknown; photoUrl?: unknown; avatarCid?: unknown }
      | null;
    if (record != null && record.version === VERSION) {
      profile = {
        displayName: typeof record.displayName === "string" ? record.displayName : "",
        photoUrl: typeof record.photoUrl === "string" ? record.photoUrl : null,
        avatarCid: typeof record.avatarCid === "string" ? record.avatarCid : null,
      };
    }
  } catch {
    profile = EMPTY_PROFILE;
  }
  cache.set(accountAddress, profile);
  return profile;
}

export function writeProfile(accountAddress: string, profile: StoredProfile): void {
  cache.set(accountAddress, profile);
  try {
    window.localStorage.setItem(keyFor(accountAddress), JSON.stringify({ version: VERSION, ...profile }));
  } catch (error: unknown) {
    logger.warning("could not store the profile: {error}", { error });
  }
}

export function resetProfileStoreForTests(): void {
  cache.clear();
}
