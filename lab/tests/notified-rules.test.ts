// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { callsToGame, gameCall, gameReminder, GREEN_LEAD_MS, heldAlarms, HOST_ONLY_FOR_MS, inTheGame, judgeJoin, shadeLine, shownNotices, WATCH_AFTER_START_MS, watchEnds, windowMs, type HeldAlarm, type JoinFacts, type PageState } from '../previewnet-poc/ci/notified-rules.ts';
import { repositoryRoot } from '../shared/paths.ts';

const PKG = 'io.parity.polkadotapp.debug';
// Previewnet game 928 played 9 December 2026 at 15:40:00 UTC; the app's game alarm was due at 15:39:00.
const PLAY = 1796830800_000, ALARM = 1796830740_000;

// From `dumpsys alarm` on an Android 15 emulator, 9 December 2026 (the debug build of trinity-user-agents PR 2594).
const ALARMS = `
    RTC_WAKEUP #7: Alarm{ed90e49 type 0 origWhen 1796830740000 whenElapsed 1806559 io.parity.polkadotapp.debug}
      tag=*walarm*:io.paritytech.polkadotapp.feature_videogame.domain.notifications.POST_NOTIFICATION
      type=RTC_WAKEUP origWhen=2026-12-09 16:39:00.000 window=0 exactAllowReason=permission repeatInterval=0 count=0 flags=0x5
      policyWhenElapsed: requester=+11m5s192ms app_standby=-47s534ms device_idle=-- battery_saver=-47s534ms
    RTC_WAKEUP #12: Alarm{49b4605 type 0 origWhen 1796832134409 whenElapsed 3200967 io.parity.polkadotapp.debug}
      tag=*walarm*:io.paritytech.polkadotapp.feature_products.domain.notifications.POST_PRODUCT_NOTIFICATION
      type=RTC_WAKEUP origWhen=2026-12-09 17:02:14.409 window=+26m20s362ms repeatInterval=0 count=0 flags=0x20
    RTC_WAKEUP #13: Alarm{ae88927 type 0 origWhen 1796832000000 whenElapsed 3066558 com.android.settings}
      tag=*walarm*:com.android.settings.battery.action.PERIODIC_JOB_UPDATE
      type=RTC_WAKEUP origWhen=2026-12-09 17:00:00.000 window=0 exactAllowReason=policy_permission repeatInterval=0 count=0 flags=0x9
`;

// From `dumpsys notification --noredact` on the same emulator: the app's game alarm and a sign-up notice.
const NOTICES = `
    NotificationRecord(0x05873ad9: pkg=io.parity.polkadotapp.debug user=UserHandle{0} id=129 tag=product-game:dim2.testnet importance=5 key=0|io.parity.polkadotapp.debug|129|product-game:dim2.testnet|10207: Notification(channel=video_game_alarms shortcut=null contentView=null vibrate=null sound=null defaults=0 flags=INSISTENT|AUTO_CANCEL color=0x00000000 category=alarm vis=PRIVATE))
      uid=10207 userId=0
            when=1796830740120/1796830740120
                android.title=String (Game starting now!)
                android.text=String (The game is starting! Jump in!)
    NotificationRecord(0x042fd8f3: pkg=io.parity.polkadotapp.debug user=UserHandle{0} id=706551920 tag=null importance=4 key=0|io.parity.polkadotapp.debug|706551920|null|10207: Notification(channel=product_notifications shortcut=null contentView=null vibrate=null)
            when=1796829116434/1796829116434
                android.title=String (dim2.testnet)
                android.text=String (Register for the next game now. Prizes and other perks await!)
    NotificationRecord(0x0aaaaaaa: pkg=com.google.android.gm user=UserHandle{0} id=1 tag=null importance=3 key=x: Notification(channel=mail shortcut=null)
                android.title=String (Game starting now!)
`;

describe("an alarm's window", () => {
  it('reads the forms dumpsys writes', () => {
    expect(windowMs('0')).toBe(0);
    expect(windowMs('+22m47s286ms')).toBe(((22 * 60) + 47) * 1000 + 286);
    expect(windowMs('+1h0m0s0ms')).toBe(3_600_000);
    expect(windowMs('+47s534ms')).toBe(47_534);
    expect(windowMs('+286ms')).toBe(286);
  });
  it('is not a number for anything else', () => {
    expect(windowMs('soon')).toBeNaN();
    expect(windowMs('+')).toBeNaN();
  });
});

describe("the app's alarms", () => {
  const held = heldAlarms(ALARMS, PKG);
  it("finds the game alarm and the product's notice, and none of another app's", () => {
    expect(held).toEqual([
      { kind: 'game', dueMs: ALARM, windowMs: 0, exactReason: 'permission' },
      { kind: 'notice', dueMs: 1796832134409, windowMs: ((26 * 60) + 20) * 1000 + 362 },
    ]);
    expect(heldAlarms(ALARMS, 'io.parity.polkadotapp.nightly')).toEqual([]);
  });
  it("takes the game's own reminder, not a notice and not another game's", () => {
    expect(gameReminder(held, PLAY)).toEqual(held[0]);
    expect(gameReminder(held, PLAY + 20 * 60_000)).toBeUndefined();
    expect(gameReminder(held.filter(alarm => alarm.kind !== 'game'), PLAY)).toBeUndefined();
  });
});

describe("the app's notifications", () => {
  const shown = shownNotices(NOTICES, PKG);
  it("reads each of the app's records with its channel, title, text and time, and no other app's", () => {
    expect(shown).toEqual([
      { channel: 'video_game_alarms', title: 'Game starting now!', text: 'The game is starting! Jump in!', whenMs: 1796830740120, tag: 'product-game:dim2.testnet' },
      { channel: 'product_notifications', title: 'dim2.testnet', text: 'Register for the next game now. Prizes and other perks await!', whenMs: 1796829116434 },
    ]);
  });
  it('calls her to the game with the game alarm or a chat start notice, never with a sign-up notice', () => {
    expect(callsToGame(shown[0]!)).toBe(true);
    expect(callsToGame(shown[1]!)).toBe(false);
    for (const title of ['Join the December game', 'Game starting now!', 'Game Starts in 20 Seconds!'])
      expect(callsToGame({ channel: 'product_notifications', title, text: '' })).toBe(true);
    for (const title of ['Register for the next game now', '10 minutes left to register', 'Game starts in an hour'])
      expect(callsToGame({ channel: 'product_notifications', title, text: '' })).toBe(false);
  });

  // Paseo game 426, 13 December 2026: with the sign-up notice of 16:30 still on the shade, Android bundled the app's
  // notices when the game alarm came, and its summary (tag ranker_group, no title, no text, on the alarm's channel)
  // came first. Written here in the form of the records above, as the run's notified.json read it.
  const BUNDLED = `
    NotificationRecord(0x0bbbbbbb: pkg=io.parity.polkadotapp.debug user=UserHandle{0} id=-1 tag=ranker_group importance=5 key=0|io.parity.polkadotapp.debug|-1|ranker_group|10207: Notification(channel=video_game_alarms shortcut=null contentView=null vibrate=null sound=null defaults=0 flags=GROUP_SUMMARY|AUTOGROUP_SUMMARY color=0x00000000 groupKey=ranker_group vis=PRIVATE))
      uid=10207 userId=0
            when=1796830740334/1796830740334
${NOTICES}`;
  it("is never Android's wordless summary of the app's notices, which came first in game 426", () => {
    const bundled = shownNotices(BUNDLED, PKG);
    expect(bundled[0]).toEqual({ channel: 'video_game_alarms', title: '', text: '', whenMs: 1796830740334, tag: 'ranker_group' });
    expect(callsToGame(bundled[0]!)).toBe(false);
    expect(gameCall(bundled)).toEqual(shown[0]);
  });
  it("takes the game's own notice before a chat start notice, whatever the order", () => {
    const chat = { channel: 'product_notifications', title: 'Game starting now!', text: '' };
    expect(gameCall([chat, shown[0]!])).toEqual(shown[0]);
    expect(gameCall([chat])).toEqual(chat);
    expect(gameCall([shown[1]!])).toBeUndefined();
  });
});

describe('the line of the shade the bot taps', () => {
  const lines = [{ text: '' }, { text: 'Polkadot' }, { text: 'The game is starting! Jump in!' }, { text: 'Game starting now!' }];
  it("is the notice's title, else its text", () => {
    expect(shadeLine(lines, { channel: 'video_game_alarms', title: 'Game starting now!', text: 'The game is starting! Jump in!' })).toBe(lines[3]);
    expect(shadeLine(lines.slice(0, 3), { channel: 'video_game_alarms', title: 'Game starting now!', text: 'The game is starting! Jump in!' })).toBe(lines[2]);
  });
  it('is no line at all for a notice without words, nor for one the shade does not show (game 426: the tap opened the settings)', () => {
    expect(shadeLine(lines, { channel: 'video_game_alarms', title: '', text: '' })).toBeUndefined();
    expect(shadeLine(lines, { channel: 'video_game_alarms', title: ' ', text: 'Elsewhere' })).toBeUndefined();
  });
});

describe("Jollity's page", () => {
  const page = (over: Partial<PageState>): PageState => ({ path: '/', home: null, stage: null, hostOnly: false, ...over });
  it('is in the game in the waiting room of her game, or on /game', () => {
    expect(inTheGame(page({ home: { state: 'waiting', registered: 'true', source: 'host' } }))).toBe(true);
    expect(inTheGame(page({ home: { state: 'live', registered: 'true', source: 'host' } }))).toBe(true);
    expect(inTheGame(page({ path: '/game', stage: 'none' }))).toBe(true);
  });
  it('is not in the game on a home that waits for nothing of hers, or on the page that found no host', () => {
    expect(inTheGame(page({ home: { state: 'waiting', registered: 'false', source: 'host' } }))).toBe(false);
    expect(inTheGame(page({ home: { state: 'registration', registered: 'true', source: 'host' } }))).toBe(false);
    expect(inTheGame(page({ home: { state: 'loading', registered: null, source: null }, hostOnly: true }))).toBe(false);
  });
});

describe('the verdict', () => {
  const reminder: HeldAlarm = { kind: 'game', dueMs: ALARM, windowMs: 0, exactReason: 'permission' };
  it('is green in the game 30 s before the start or earlier (game 928: 47 s)', () => {
    const verdict = judgeJoin({ playMs: PLAY, reminder, shownMs: ALARM + 1_200, tappedMs: ALARM + 6_500, inGameMs: PLAY - 47_200 });
    expect(verdict).toMatchObject({ green: true, reasons: [], leadSeconds: 47.2, noticeLateSeconds: 1.2 });
    expect(judgeJoin({ playMs: PLAY, reminder, shownMs: ALARM, inGameMs: PLAY - GREEN_LEAD_MS }).green).toBe(true);
  });
  it('is red a moment past the line, and after the start says so', () => {
    expect(judgeJoin({ playMs: PLAY, reminder, shownMs: ALARM, inGameMs: PLAY - GREEN_LEAD_MS + 1 })).toMatchObject({ green: false });
    const after = judgeJoin({ playMs: PLAY, reminder, shownMs: ALARM, inGameMs: PLAY + 75_000 });
    expect(after.green).toBe(false);
    expect(after.reasons).toEqual(['she was in the game 75 s after the start; the line is 30 s before it']);
  });
  it('is red on the page that found no host (game 929, the phone asleep), and without any call to the game', () => {
    const stuck = judgeJoin({ playMs: PLAY, reminder, shownMs: ALARM + 600, tappedMs: ALARM + 6_000, hostOnlyMs: ALARM + 11_000 });
    expect(stuck.green).toBe(false);
    expect(stuck.reasons[0]).toMatch(/Open Jollity in the Polkadot app/);
    expect(judgeJoin({ playMs: PLAY, reminder }).reasons).toEqual(['no notice called her to the game']);
  });
  it('says where the watch ended when it ended at the line on the page that found no host', () => {
    const stopped = judgeJoin({ playMs: PLAY, reminder, shownMs: ALARM + 600, tappedMs: ALARM + 8_000, hostOnlyMs: ALARM + 9_700, stoppedAtLineMs: PLAY - GREEN_LEAD_MS });
    expect(stopped.green).toBe(false);
    expect(stopped.reasons).toEqual(['the page the tap brought up said "Open Jollity in the Polkadot app" and still did 30 s before the start, where the watch ended so that the game can still be played']);
  });
  it('says where the watch ended when it ended at the line out of the app', () => {
    const away = judgeJoin({ playMs: PLAY, reminder, shownMs: ALARM + 700, tappedMs: ALARM + 7_900, awayMs: ALARM + 8_500, stoppedAtLineMs: PLAY - GREEN_LEAD_MS });
    expect(away.green).toBe(false);
    expect(away.reasons).toEqual(['the tap took her out of the Polkadot app and she was still out of it 30 s before the start, where the watch ended so that the game can still be played']);
  });
  it('notes an inexact alarm and a missing one without turning red for it', () => {
    const inexact = judgeJoin({ playMs: PLAY, reminder: { ...reminder, windowMs: 45_000 }, shownMs: ALARM + 2_000, inGameMs: PLAY - 40_000 });
    expect(inexact.green).toBe(true);
    expect(inexact.notes[0]).toMatch(/inexact.*45 s/);
    const chat = judgeJoin({ playMs: PLAY, shownMs: PLAY - 300_000, inGameMs: PLAY - 200_000 });
    expect(chat).toMatchObject({ green: true, reasons: [] });
    expect(chat.notes[0]).toMatch(/no game alarm/);
  });
});

describe('the watch after the tap', () => {
  // Paseo game 416, 10 December 2026, 14:00:00 UTC: tapped 13:59:07.9, the page on "Open Jollity in the Polkadot app"
  // from 13:59:09.6 to the end of the watch at 14:01:30, which left the play lab to start at 14:01:35.
  const PLAY_416 = 1796911200_000, TAPPED = 1796911147_922, HOST_ONLY = 1796911149_622;
  const stuck: PageState = { path: '/', home: { state: 'loading', registered: 'false', source: null }, stage: null, hostOnly: true };
  const live: PageState = { ...stuck, hostOnly: false };
  /** The loop of notified-join.mts, one check a second from the tap: when and why it ends. */
  function watch(facts: JoinFacts, pageAt: (nowMs: number) => PageState | undefined): { atMs: number; why: string } {
    for (let nowMs = facts.tappedMs!; ; nowMs += 1_000) {
      const why = watchEnds(facts, pageAt(nowMs), nowMs);
      if (why) return { atMs: nowMs, why };
    }
  }

  it('ends at the line on the page that found no host, not 90 s after the start (game 416)', () => {
    const end = watch({ playMs: PLAY_416, tappedMs: TAPPED, hostOnlyMs: HOST_ONLY }, () => stuck);
    expect(end.why).toBe('no host at the line');
    expect(end.atMs).toBeGreaterThanOrEqual(PLAY_416 - GREEN_LEAD_MS);
    expect(end.atMs).toBeLessThan(PLAY_416 - GREEN_LEAD_MS + 1_000);
  });
  it('gives a page that has only just said so its ten seconds, even past the line', () => {
    const lateTap = PLAY_416 - 20_000;
    const end = watch({ playMs: PLAY_416, tappedMs: lateTap, hostOnlyMs: lateTap + 2_000 }, () => stuck);
    expect(end).toEqual({ atMs: lateTap + 2_000 + HOST_ONLY_FOR_MS, why: 'no host at the line' });
  });
  it('goes on watching a page that came back to its host, to 90 s after the start', () => {
    const end = watch({ playMs: PLAY_416, tappedMs: TAPPED, hostOnlyMs: HOST_ONLY }, nowMs => nowMs < PLAY_416 - 40_000 ? stuck : live);
    expect(end).toEqual({ atMs: expect.any(Number), why: 'time' });
    expect(end.atMs).toBeGreaterThanOrEqual(PLAY_416 + WATCH_AFTER_START_MS);
  });
  it("goes on watching a page with its host, and the app's own screen without Jollity's page (the chat)", () => {
    expect(watchEnds({ playMs: PLAY_416, tappedMs: TAPPED }, live, PLAY_416 - 5_000)).toBeUndefined();
    expect(watchEnds({ playMs: PLAY_416, tappedMs: TAPPED, hostOnlyMs: HOST_ONLY }, undefined, PLAY_416)).toBeUndefined();
    expect(watchEnds({ playMs: PLAY_416, tappedMs: TAPPED }, undefined, PLAY_416 + 60_000)).toBeUndefined();
    expect(watchEnds({ playMs: PLAY_416, tappedMs: TAPPED, hostOnlyMs: HOST_ONLY }, stuck, PLAY_416 - GREEN_LEAD_MS - 1)).toBeUndefined();
  });
  it('ends at the line when the tap took her out of the app, not 90 s after the start (game 426: the settings)', () => {
    // Game 426, 17:00:00 UTC: tapped 16:59:07.9; the device's settings in front from then to the end of the watch at
    // 17:01:30, which left the play lab to start at 17:01:30.
    const PLAY_426 = 1797181200_000, TAPPED_426 = 1797181147_935;
    const end = watch({ playMs: PLAY_426, tappedMs: TAPPED_426, awayMs: TAPPED_426 + 900 }, () => undefined);
    expect(end.why).toBe('away at the line');
    expect(end.atMs).toBeGreaterThanOrEqual(PLAY_426 - GREEN_LEAD_MS);
    expect(end.atMs).toBeLessThan(PLAY_426 - GREEN_LEAD_MS + 1_000);
    const lateTap = PLAY_426 - 20_000;
    expect(watch({ playMs: PLAY_426, tappedMs: lateTap, awayMs: lateTap + 1_000 }, () => undefined)).toEqual({ atMs: lateTap + 1_000 + HOST_ONLY_FOR_MS, why: 'away at the line' });
  });
  it('ends when she is in the game', () => {
    expect(watchEnds({ playMs: PLAY_416, tappedMs: TAPPED, inGameMs: PLAY_416 - 50_000 }, live, PLAY_416 - 50_000)).toBe('in the game');
  });
});

describe("the bot's reopen after the watch (android-phone-bot.sh)", () => {
  // The `if` that closes the app and opens Jollity again before the play lab, run by bash on notified.json files.
  const script = readFileSync(resolve(repositoryRoot, 'lab/previewnet-poc/ci/android-phone-bot.sh'), 'utf8').split('\n');
  const at = script.findIndex(line => line.includes('closing the app and opening Jollity again'));
  const condition = script[at - 1]!.trim();
  const out = mkdtempSync(join(tmpdir(), 'notified-reopen-'));
  afterAll(() => rmSync(out, { recursive: true, force: true }));
  function reopens(json: object | undefined): boolean {
    rmSync(join(out, 'notified.json'), { force: true });
    if (json) writeFileSync(join(out, 'notified.json'), JSON.stringify(json, null, 2));
    return execFileSync('bash', ['-c', `out=${JSON.stringify(out)}; ${condition} echo reopen; else echo stay; fi`], { encoding: 'utf8' }).trim() === 'reopen';
  }

  it('is an if on notified.json', () => {
    expect(at).toBeGreaterThan(0);
    expect(condition).toMatch(/^if .*notified\.json.*; then$/);
  });
  it('reopens whenever the watch did not see her in the game, and when it could not run', () => {
    expect(reopens({ facts: { tappedMs: 1, hostOnlyMs: 2, stoppedAtLineMs: 3 } })).toBe(true);
    expect(reopens({ facts: { tappedMs: 1, awayMs: 2, stoppedAtLineMs: 3 } })).toBe(true);
    expect(reopens({ facts: { shownMs: 1 } })).toBe(true);
    expect(reopens({ error: 'could not run', facts: {} })).toBe(true);
    expect(reopens(undefined)).toBe(true);
  });
  it('leaves Jollity as it is when she was in the game', () => {
    expect(reopens({ facts: { tappedMs: 1, inGameMs: 2 } })).toBe(false);
  });
});
