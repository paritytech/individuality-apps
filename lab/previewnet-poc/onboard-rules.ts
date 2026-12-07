// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

// When onboard-android.mts gives a stalled app one restart. Paseo game 407 (7 Dec 2026, def7fdc on a GitHub runner):
// the username was claimed and the identity backend listed it ASSIGNED, but the app sat on "Creating new account" for
// the whole eight minutes and the run failed before its sign-up. One restart is what a person does with an app that
// hangs; the time it may take is bounded so the sign-up keeps its window.

/** The same screen this long after the claim is a hang: a healthy onboarding moves on within a minute or two. */
export const STALL_MS = 3 * 60_000;
/** After the restart, the app has this long to reach its tabs. */
export const AFTER_RESTART_MS = 4 * 60_000;
/** The whole onboarding, the restart included, never takes longer than this. */
export const ONBOARDING_CAP_MS = 12 * 60_000;
/** The first try's limit, as before the restart existed. */
export const FIRST_TRY_MS = 8 * 60_000;

export type StallState = { claimed: boolean; restarted: boolean; sameScreenSinceMs: number; startedMs: number; nowMs: number };

/** Restart the app now, or go on waiting. Only after the claim (before it, a slow screen is the network or the
 *  queue, which a restart does not help), only once, and only when the restart still has its time under the cap. */
export function stallAction(state: StallState): 'restart' | 'wait' {
  if (!state.claimed || state.restarted) return 'wait';
  if (state.nowMs - state.sameScreenSinceMs < STALL_MS) return 'wait';
  return state.nowMs + 60_000 <= state.startedMs + ONBOARDING_CAP_MS ? 'restart' : 'wait';
}

/** The deadline after a restart at `nowMs`: four more minutes, never past the cap, never earlier than it was. */
export function deadlineAfterRestart(deadlineMs: number, startedMs: number, nowMs: number): number {
  return Math.max(deadlineMs, Math.min(nowMs + AFTER_RESTART_MS, startedMs + ONBOARDING_CAP_MS));
}
