// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import { describe, expect, it } from 'vitest';
import { decide, parseHosts, parseRunTitle, parseWindow, runTitle, type BotRun } from '../previewnet-poc/ci/schedule-rules.ts';

// Paseo Next V2 on 1 December 2026: game 388 played 10:00 UTC, 389 at 13:00 and 390 at 16:00.
const GAME_388 = 1796119200, GAME_389 = 1796130000, GAME_390 = 1796140800;
const window = { fromSeconds: 2400, toSeconds: 9000 };
const run = (over: Partial<BotRun>): BotRun => ({ host: 'ios', network: 'paseo-next-v2', mode: 'game', playTime: GAME_389, scheduled: true, ...over });

describe("a bot run's name", () => {
  it('is read back as written', () => {
    const scheduled = run({});
    expect(runTitle(scheduled)).toBe('Jollity bot ios paseo-next-v2 game play_time=1796130000 scheduled');
    expect(parseRunTitle(runTitle(scheduled))).toEqual(scheduled);
  });
  it('reads a run started by hand, and one that picked its game itself', () => {
    expect(parseRunTitle('Jollity bot android paseo-next-v2 game play_time=1796119200')).toEqual(run({ host: 'android', playTime: GAME_388, scheduled: false }));
    expect(parseRunTitle('Jollity bot ios paseo-next-v2 rehearsal play_time=next')).toEqual(run({ mode: 'rehearsal', playTime: null, scheduled: false }));
  });
  it('leaves runs named otherwise alone (the runs from before the names)', () => {
    expect(parseRunTitle('Jollity bot')).toBeNull();
    expect(parseRunTitle('test(repo): keep the collectables\' book open and read its pieces before the cover is taken')).toBeNull();
  });
});

describe('which runs the scheduler dispatches', () => {
  // 11:30 UTC: game 389 is 90 minutes away, game 390 four and a half hours.
  const now = GAME_389 - 90 * 60;
  it('dispatches each host once for a game inside the window, and nothing for one beyond it', () => {
    expect(decide([GAME_389, GAME_390], now, window, ['ios', 'android'], 'paseo-next-v2', [])).toEqual([
      { host: 'ios', playTime: GAME_389, minutesAway: 90, dispatch: true, why: 'no run for this game yet' },
      { host: 'android', playTime: GAME_389, minutesAway: 90, dispatch: true, why: 'no run for this game yet' },
    ]);
  });
  it('leaves a host alone when a run of it names the game, whatever became of that run or who started it', () => {
    const decisions = decide([GAME_389], now, window, ['ios', 'android'], 'paseo-next-v2', [run({ scheduled: false })]);
    expect(decisions.map(decision => [decision.host, decision.dispatch])).toEqual([['ios', false], ['android', true]]);
    expect(decisions[0]!.why).toBe('a run for this game exists (by hand)');
  });
  it("does not count another network's run, a rehearsal, or a run of another game", () => {
    const others = [run({ network: 'previewnet' }), run({ mode: 'rehearsal' }), run({ playTime: GAME_388 }), run({ playTime: null })];
    expect(decide([GAME_389], now, window, ['ios'], 'paseo-next-v2', others).map(decision => decision.dispatch)).toEqual([true]);
  });
  it('dispatches nothing for a game closer than the window: a run that late would miss the sign-up', () => {
    expect(decide([GAME_389], GAME_389 - 20 * 60, window, ['ios'], 'paseo-next-v2', [])).toEqual([]);
  });
  it('takes a game listed twice (in registration and in the schedule) once', () => {
    expect(decide([GAME_389, GAME_389], now, window, ['ios'], 'paseo-next-v2', [])).toHaveLength(1);
  });
});

describe("the scheduler's settings", () => {
  it('takes known hosts once each and refuses others by name', () => {
    expect(parseHosts('ios, android,ios')).toEqual(['ios', 'android']);
    expect(() => parseHosts('ios,web')).toThrow('Unknown host web');
  });
  it('takes a window that leaves a phone run its 12 minutes', () => {
    expect(parseWindow('2400-9000')).toEqual(window);
    expect(() => parseWindow('600-9000')).toThrow('720 s or more');
    expect(() => parseWindow('40m-2h')).toThrow('"<from>-<to>"');
  });
});
