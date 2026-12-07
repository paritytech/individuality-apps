// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * The result of the last avatar retention check, kept in the product's storage.
 *
 * The record is one per device, not per account: a different account has a
 * different name, and the name is part of the record. `checkedAtMs` and
 * `nextCheckAtMs` are device clock values.
 */
import { RETENTION_STATES, type RetentionState } from "@humanity/shared/bulletin-retention/retention.ts";
import { getLocalKvStore } from "@humanity/shared/storage/local-kv.ts";
import { loggerFor } from "@humanity/shared/logging/logger.ts";
import { isCount } from "@humanity/shared/utils/is-count.ts";

const logger = loggerFor("avatar", "retention-cache");

/** `none`: the profile record has no avatar. Every other state is the avatar's retention on Bulletin. */
export type AvatarRetentionState = "none" | RetentionState;

export const AVATAR_RETENTION_KEY = "avatar:retention";

const RECORD_VERSION = 1;
const STATES: readonly AvatarRetentionState[] = ["none", ...RETENTION_STATES];
const DIGEST = /^0x[0-9a-f]{64}$/;

export interface AvatarRetentionRecord {
  /** The name whose profile record the check read. */
  readonly name: string;
  /** The avatar digest that record named. Null when it named none. */
  readonly digest: `0x${string}` | null;
  readonly state: AvatarRetentionState;
  /** The last Bulletin block that retains the avatar. Null when it is not retained. */
  readonly retainedThroughBlock: number | null;
  /** The device clock at the check, in epoch milliseconds. */
  readonly checkedAtMs: number;
  /** The earliest device clock time, in epoch milliseconds, when another chain read is needed. */
  readonly nextCheckAtMs: number;
}

function sanitize(raw: unknown): AvatarRetentionRecord | null {
  if (raw == null || typeof raw !== "object") return null;
  const record = raw as Record<string, unknown>;
  if (record["version"] !== RECORD_VERSION) return null;
  const { name, digest, state, retainedThroughBlock, checkedAtMs, nextCheckAtMs } = record;
  if (typeof name !== "string" || name === "") return null;
  if (digest !== null && !(typeof digest === "string" && DIGEST.test(digest))) return null;
  if (!STATES.includes(state as AvatarRetentionState)) return null;
  if (retainedThroughBlock !== null && !isCount(retainedThroughBlock)) return null;
  if (!isCount(checkedAtMs) || !isCount(nextCheckAtMs)) return null;
  return {
    name,
    digest: digest as `0x${string}` | null,
    state: state as AvatarRetentionState,
    retainedThroughBlock,
    checkedAtMs,
    nextCheckAtMs,
  };
}

/** The stored record, or null when there is none or it is malformed. */
export async function readAvatarRetention(): Promise<AvatarRetentionRecord | null> {
  try {
    const store = await getLocalKvStore();
    return sanitize(await store.getJSON<unknown>(AVATAR_RETENTION_KEY));
  } catch (error: unknown) {
    logger.warning("avatar retention read failed: {error}", { error });
    return null;
  }
}

export async function writeAvatarRetention(record: AvatarRetentionRecord): Promise<void> {
  try {
    const store = await getLocalKvStore();
    await store.setJSON(AVATAR_RETENTION_KEY, { version: RECORD_VERSION, ...record });
  } catch (error: unknown) {
    logger.warning("avatar retention write failed: {error}", { error });
  }
}
