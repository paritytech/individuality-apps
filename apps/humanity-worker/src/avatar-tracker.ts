// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Keeps the person's profile avatar on Bulletin.
 *
 * The profile record under the person's primary dotNS name points at an avatar
 * on Bulletin, which drops a blob when its retention period ends unless
 * someone stores it again. This tracker finds the avatar and hands its content
 * hash to the keeper of `@humanity/shared/bulletin-retention`, which reads the
 * retention and stores the avatar again when it is due. The tracker stores the
 * answer (`avatar-retention-cache.ts`). The answer stays valid for days, so a
 * pass reads the chains only when the stored time arrives, the primary name
 * changes, or the device clock moved back.
 *
 * It runs for as long as the worker runs, not only while the card is on
 * screen.
 */
import type { AvatarRetentionRecord } from "@humanity/shared/avatar/avatar-retention-cache.ts";
import {
  keepRetained,
  type KeepDeps,
  type KeptRetention,
} from "@humanity/shared/bulletin-retention/keep-retained.ts";
import { IDLE_RECHECK_MS } from "@humanity/shared/bulletin-retention/retention.ts";
import { describeError } from "@humanity/shared/chain/error-detail.ts";
import { loggerFor } from "@humanity/shared/logging/logger.ts";

const logger = loggerFor("worker", "avatar");

/** How often the tracker looks at the stored record. */
export const TICK_MS = 60 * 60 * 1000;

export interface AvatarTrackerDeps extends KeepDeps {
  /** Whether the selected network has a Bulletin chain. Without one there is nothing to track. */
  hasBulletin(): boolean;
  /** The name whose profile record the tracker follows (`profile-name.ts`). Null when the host has none. */
  resolveName(): Promise<string | null>;
  /** The content hash of the avatar in the profile record of a name, or null when the record has none. */
  readAvatarDigest(name: string): Promise<`0x${string}` | null>;
  /** Closes the chain connections that a pass opened. */
  releaseChains(): void;
  readCache(): Promise<AvatarRetentionRecord | null>;
  writeCache(record: AvatarRetentionRecord): Promise<void>;
}

export interface AvatarTracker {
  /** Run a pass now and then every {@link TICK_MS}. */
  start(): void;
  stop(): void;
  /**
   * One pass. Resolves to the record in force after it: the stored one when it
   * is still valid, a new one after a chain read, or null when there is nothing
   * to track. Rejects when a chain read fails; the stored record then stays.
   */
  check(): Promise<AvatarRetentionRecord | null>;
}

/**
 * The tracker over `deps`. It stores the avatar again when `renewWindowBlocks`
 * of retention or less remain, 5 days when the caller names no window.
 */
export function createAvatarTracker(deps: AvatarTrackerDeps, renewWindowBlocks?: number): AvatarTracker {
  let timer: ReturnType<typeof setInterval> | undefined;
  let running: Promise<AvatarRetentionRecord | null> | null = null;

  async function pass(): Promise<AvatarRetentionRecord | null> {
    const name = await deps.resolveName();
    if (name == null) return null;

    const now = deps.now();
    const cached = await deps.readCache();
    if (cached != null && isCurrent(cached, name, now)) return cached;

    try {
      const digest = await deps.readAvatarDigest(name);
      const record: AvatarRetentionRecord =
        digest == null
          ? // Nothing to keep. Only a new publish changes that.
            { name, digest, state: "none", retainedThroughBlock: null, checkedAtMs: now, nextCheckAtMs: now + IDLE_RECHECK_MS }
          : recordOf(name, digest, await keepRetained(digest, deps, renewWindowBlocks));

      await deps.writeCache(record);
      logger.info(
        "avatar retention checked; state={state} retainedThroughBlock={block} nextCheckAt={nextCheckAt}",
        {
          state: record.state,
          block: record.retainedThroughBlock,
          nextCheckAt: new Date(record.nextCheckAtMs).toISOString(),
        },
      );
      return record;
    } finally {
      // An open chain client follows every block, and the next read is at least an hour away.
      deps.releaseChains();
    }
  }

  function check(): Promise<AvatarRetentionRecord | null> {
    running ??= pass().finally(() => {
      running = null;
    });
    return running;
  }

  function tick(): void {
    check().catch((error: unknown) => {
      logger.warning("avatar retention check failed: {error}", { error: describeError(error) });
    });
  }

  return {
    start() {
      if (timer !== undefined) return;
      if (!deps.hasBulletin()) {
        logger.info("this network has no Bulletin chain; avatar retention is not tracked");
        return;
      }
      tick();
      timer = setInterval(tick, TICK_MS);
    },
    stop() {
      clearInterval(timer);
      timer = undefined;
    },
    check,
  };
}

/**
 * Whether `cached` still answers for `name` at `now`. A record written after
 * `now` is from before the device clock moved back.
 */
function isCurrent(cached: AvatarRetentionRecord, name: string, now: number): boolean {
  return cached.name === name && cached.checkedAtMs <= now && now < cached.nextCheckAtMs;
}

/** The record of what the keeper found for the avatar of `name`, with a log line for what needs attention. */
function recordOf(name: string, digest: `0x${string}`, kept: KeptRetention): AvatarRetentionRecord {
  if (kept.store?.outcome === "stored") {
    logger.info("the avatar was stored again on Bulletin");
  } else if (kept.store?.outcome === "unconfirmed") {
    logger.warning("the avatar was stored again, and Bulletin still shows the earlier store");
  } else if (kept.store?.outcome === "failed") {
    logger.warning("the avatar is due and was not stored again: {reason}", { reason: kept.store.reason });
  } else if (kept.state === "missing") {
    logger.warning("Bulletin does not have the avatar that the profile record names; only a new publish restores it");
  }
  return {
    name,
    digest,
    state: kept.state,
    retainedThroughBlock: kept.retainedThroughBlock,
    checkedAtMs: kept.checkedAtMs,
    nextCheckAtMs: kept.nextCheckAtMs,
  };
}
