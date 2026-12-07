// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import { describe, expect, it } from 'vitest';
import { AFTER_RESTART_MS, FIRST_TRY_MS, ONBOARDING_CAP_MS, STALL_MS, deadlineAfterRestart, stallAction } from '../previewnet-poc/onboard-rules.ts';

const MIN = 60_000;
// Game 407's def7fdc run: started 13:27:58, claimed at 13:29:2x, "Creating new account" from about 13:29:40 on.
const started = 0, stuckFrom = 1.7 * MIN;

describe('a stalled onboarding gets one restart', () => {
  it('restarts the app once the same screen has stood three minutes after the claim', () => {
    expect(stallAction({ claimed: true, restarted: false, sameScreenSinceMs: stuckFrom, startedMs: started, nowMs: stuckFrom + STALL_MS })).toBe('restart');
  });

  it('waits while the screen is younger than three minutes (control)', () => {
    expect(stallAction({ claimed: true, restarted: false, sameScreenSinceMs: stuckFrom, startedMs: started, nowMs: stuckFrom + STALL_MS - 1 })).toBe('wait');
  });

  it('never restarts before the claim: a slow first screen is the network or the queue', () => {
    expect(stallAction({ claimed: false, restarted: false, sameScreenSinceMs: 0, startedMs: started, nowMs: 7 * MIN })).toBe('wait');
  });

  it('restarts only once', () => {
    expect(stallAction({ claimed: true, restarted: true, sameScreenSinceMs: stuckFrom, startedMs: started, nowMs: 9 * MIN })).toBe('wait');
  });

  it('does not restart when less than a minute is left under the cap', () => {
    expect(stallAction({ claimed: true, restarted: false, sameScreenSinceMs: 7 * MIN, startedMs: started, nowMs: ONBOARDING_CAP_MS - 30_000 })).toBe('wait');
  });

  it('gives four more minutes after the restart, never past twelve in all', () => {
    // game 407: a restart at 4.7 minutes ends the onboarding by 8.7 at the latest
    expect(deadlineAfterRestart(FIRST_TRY_MS, started, 4.7 * MIN)).toBe(FIRST_TRY_MS + 0.7 * MIN);
    expect(deadlineAfterRestart(FIRST_TRY_MS, started, 10 * MIN)).toBe(ONBOARDING_CAP_MS);
    // never shortens the first try's deadline
    expect(deadlineAfterRestart(FIRST_TRY_MS, started, 2 * MIN)).toBe(FIRST_TRY_MS);
    expect(AFTER_RESTART_MS).toBe(4 * MIN);
  });
});
