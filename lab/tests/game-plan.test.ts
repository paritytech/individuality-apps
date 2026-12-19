// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import type { TypedApi } from 'polkadot-api';
import type { people } from '../shared/upstream/lab/chain/descriptors.ts';
import { gamePlan, shortPhases } from '../shared/chain-plan.ts';

/** One entry of `Game.schedule_games`, as the lab's descriptors type it. */
type ScheduleEntry = Parameters<TypedApi<typeof people>['tx']['Game']['schedule_games']>[0]['games_schedules'][number];

// 18 Dec 2026, 18:00 UTC: any whole second works, the plan only adds to it.
const now = 1797616800;

describe('the scenario game plan', () => {
  // On People 3_007_000 a schedule without `tenure_claim_window` made polkadot-api refuse the whole sudo batch
  // ("Incompatible runtime entry Tx(Sudo.sudo)"). That check reads the running chain's metadata; the descriptors'
  // codec encodes a missing u32 without complaint, so the guard here is the descriptors' type: the assignment below
  // does not compile without the field (`npm run typecheck` in lab/).
  it('schedules an entry with every field of the runtime 3005000+ schedule', () => {
    const entry: ScheduleEntry = gamePlan(now, 600).schedule;
    expect(entry).toEqual({ game_play_time: now + 600, rounds: 1, max_group_size: 4, airdrops: [], tenure_claim_window: 0 });
    const [, schedules] = gamePlan(now, 600).calls;
    expect(schedules!.value).toEqual({ type: 'schedule_games', value: { games_schedules: [entry] } });
  });
  // Measured on live 3_007_000 (18 Dec 2026): set_game_phases answers PhaseTooShort for a shuffle or player_process
  // phase under 48 s, and with it the whole sudo batch of the setup fails.
  it('keeps the shuffle and player_process phases at or above the 48 s the runtime accepts', () => {
    for (const phases of [shortPhases, gamePlan(now, 600).phases, gamePlan(now, 600, false).phases]) {
      expect(phases.shuffle).toBeGreaterThanOrEqual(48);
      expect(phases.player_process).toBeGreaterThanOrEqual(48);
    }
  });
});
