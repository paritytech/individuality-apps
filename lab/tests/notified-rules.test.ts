// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import { describe, expect, it } from 'vitest';
import { callsToGame, gameReminder, GREEN_LEAD_MS, heldAlarms, inTheGame, judgeJoin, shownNotices, windowMs, type HeldAlarm, type PageState } from '../previewnet-poc/ci/notified-rules.ts';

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
  it('notes an inexact alarm and a missing one without turning red for it', () => {
    const inexact = judgeJoin({ playMs: PLAY, reminder: { ...reminder, windowMs: 45_000 }, shownMs: ALARM + 2_000, inGameMs: PLAY - 40_000 });
    expect(inexact.green).toBe(true);
    expect(inexact.notes[0]).toMatch(/inexact.*45 s/);
    const chat = judgeJoin({ playMs: PLAY, shownMs: PLAY - 300_000, inGameMs: PLAY - 200_000 });
    expect(chat).toMatchObject({ green: true, reasons: [] });
    expect(chat.notes[0]).toMatch(/no game alarm/);
  });
});
