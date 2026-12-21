// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * A simulated standing for the Pocket card, handed from the app's debug panel
 * to the worker that draws the card.
 *
 * The two never share a runtime: the app is a page, the worker a headless
 * script the host keeps warm. What they share is the product's host storage,
 * which is how the daily-dollar registry already travels between them, so a
 * scenario picked in the panel is written there and the worker, while its card
 * is on screen, reads it back and draws that instead of the standing it would
 * derive. Cleared when the panel goes back to reading from chain.
 *
 * Only a debug-panel build reads or writes this: the key is namespaced to the
 * product and only the product can write its own storage, but a release worker
 * has no business honouring a stored override at all.
 */
import { getLocalKvStore } from "@humanity/shared/storage/local-kv.ts";
import { loggerFor } from "@humanity/shared/logging/logger.ts";
import type { MemberMark, TenureGames } from "@humanity/shared/card-looks/look.ts";
import type { PocketFaceState } from "@humanity/shared/pocket/humanity-face.ts";

const logger = loggerFor("pocket", "face-override");

/**
 * The key carries the face's shape: `standing` since the faces follow
 * `@individuality/standing` (stage, mark), so a worker and an app of two
 * builds never read each other's.
 */
export const POCKET_FACE_OVERRIDE_KEY = "pocket:face-override:standing";

const KNOWN_STAGE: Record<PocketFaceState["stage"], true> = {
  new: true,
  candidate: true,
  member: true,
  suspended: true,
  removed: true,
};

const KNOWN_MARK: Record<MemberMark, true> = { "at-risk": true, out: true, removable: true };

function isFaceStage(stage: string): stage is PocketFaceState["stage"] {
  return Object.hasOwn(KNOWN_STAGE, stage);
}

/** A stored tenure as a face carries it: a count of games, or null for anything else (missing, not a count). */
export function tenureGamesOf(raw: unknown): TenureGames {
  return typeof raw === "number" && Number.isFinite(raw) && raw >= 0 ? raw : null;
}

const numberOf = (raw: unknown): number => (typeof raw === "number" && Number.isFinite(raw) ? raw : 0);

/**
 * A stored face's state (the override, or the face hint's), or null when
 * nothing is simulated or the value is not one. Rebuilt field by field, so a
 * value this build did not write draws less rather than something else: a
 * tenure that is no count of games is null (not known, plain "Member"), a
 * mark it does not know is none, and a missing number is 0.
 */
export function sanitizePocketFaceState(raw: unknown): PocketFaceState | null {
  if (raw == null || typeof raw !== "object" || !("stage" in raw)) return null;
  if (typeof raw.stage !== "string" || !isFaceStage(raw.stage)) return null;
  const stored = raw as Record<string, unknown>;
  const tenureGames = tenureGamesOf(stored["tenureGames"]);
  switch (raw.stage) {
    case "new":
      return { stage: "new" };
    case "candidate":
      return { stage: "candidate", score: numberOf(stored["score"]), threshold: numberOf(stored["threshold"]) };
    case "member": {
      const mark = stored["mark"];
      return { stage: "member", tenureGames, mark: typeof mark === "string" && Object.hasOwn(KNOWN_MARK, mark) ? (mark as MemberMark) : null };
    }
    case "suspended":
      return { stage: "suspended", tenureGames, restoring: stored["restoring"] === true };
    case "removed":
      return { stage: "removed", tenureGames };
  }
}

export async function readPocketFaceOverride(): Promise<PocketFaceState | null> {
  try {
    const store = await getLocalKvStore();
    return sanitizePocketFaceState(await store.getJSON<unknown>(POCKET_FACE_OVERRIDE_KEY));
  } catch (error: unknown) {
    logger.warning("pocket face override read failed: {error}", { error });
    return null;
  }
}

export async function writePocketFaceOverride(state: PocketFaceState | null): Promise<void> {
  try {
    const store = await getLocalKvStore();
    if (state == null) {
      await store.remove(POCKET_FACE_OVERRIDE_KEY);
    } else {
      await store.setJSON(POCKET_FACE_OVERRIDE_KEY, state);
    }
  } catch (error: unknown) {
    logger.warning("pocket face override write failed: {error}", { error });
  }
}
