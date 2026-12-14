// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * The display name and avatar the person set in the app, handed to the
 * worker that draws the Pocket card.
 *
 * The display name is not on chain, and the avatar is a record the worker's
 * card read does not make, so the app writes both to the product's host
 * storage when they are saved or read, and the worker draws them over
 * whatever face its reads produce. They are kept apart from the face hint
 * (`pocket-face-hint.ts`) for that reason: a hint is replaced by every later
 * card read, and these must outlive them.
 */
import { getLocalKvStore } from "@humanity/shared/storage/local-kv.ts";
import { loggerFor } from "@humanity/shared/logging/logger.ts";

const logger = loggerFor("pocket", "profile");

export const POCKET_PROFILE_KEY = "pocket:profile";

/** The longest name the card draws; the editor allows no more. */
const NAME_MAX = 40;
/** A CIDv1 in base32, which is what the profile record's avatar carries. */
const CID = /^b[a-z2-7]{20,120}$/;

export interface PocketProfile {
  /** The name the person goes by, or null when they set none. */
  displayName: string | null;
  /** The Bulletin CID of the published avatar, or null without one. */
  avatarCid: string | null;
}

export const NO_POCKET_PROFILE: PocketProfile = { displayName: null, avatarCid: null };

function sanitize(raw: unknown): PocketProfile {
  if (raw == null || typeof raw !== "object") return NO_POCKET_PROFILE;
  const record = raw as { displayName?: unknown; avatarCid?: unknown };
  const name = typeof record.displayName === "string" ? record.displayName.trim().slice(0, NAME_MAX) : "";
  const cid = typeof record.avatarCid === "string" && CID.test(record.avatarCid) ? record.avatarCid : null;
  return { displayName: name === "" ? null : name, avatarCid: cid };
}

export function samePocketProfile(a: PocketProfile, b: PocketProfile): boolean {
  return a.displayName === b.displayName && a.avatarCid === b.avatarCid;
}

export async function readPocketProfile(): Promise<PocketProfile> {
  try {
    const store = await getLocalKvStore();
    return sanitize(await store.getJSON<unknown>(POCKET_PROFILE_KEY));
  } catch (error: unknown) {
    logger.warning("pocket profile read failed: {error}", { error });
    return NO_POCKET_PROFILE;
  }
}

export async function writePocketProfile(profile: PocketProfile): Promise<void> {
  try {
    const store = await getLocalKvStore();
    await store.setJSON(POCKET_PROFILE_KEY, sanitize(profile));
  } catch (error: unknown) {
    logger.warning("pocket profile write failed: {error}", { error });
  }
}
