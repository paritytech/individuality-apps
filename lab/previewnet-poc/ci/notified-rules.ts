// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

// The rules of the notified scenario (notified-join.mts): does the game's reminder bring a person who signed up into
// the game in time, from a phone that sleeps on its home screen? Pure: the dumps of the device's alarm and notification
// services go in as text, the verdict comes out. Reinhard, 9 December 2026: "30 secs before start is green"; on his
// own phone the notifications came so late that the game was half over when he joined.
//
// What the app does (trinity-user-agents, read 9 December 2026): the game's reminder is the app's own alarm, a minute
// before the start (GameReminderAlarms.kt), exact when the app may set exact alarms. Jollity's chat books its other
// notices with host.notifications.push, which the app sets as an inexact alarm (ProductNotificationScheduler.kt,
// setAndAllowWhileIdle): Android may deliver one up to three quarters of its lead time late, an hour at most. An app
// without the game service has the chat book three start notices instead (5 min, 1 min and 20 s before), all inexact.

/** In the game this long before the start, or earlier: green. */
export const GREEN_LEAD_MS = 30_000;

/** An alarm the app holds, from `dumpsys alarm`. */
export type HeldAlarm = {
  /** `game`: the app's game reminder; `notice`: a notification a product booked; `other`: anything else of the app's. */
  kind: 'game' | 'notice' | 'other';
  /** When it is due, Unix milliseconds. */
  dueMs: number;
  /** How late Android may deliver it, in milliseconds; 0 for an exact alarm. */
  windowMs: number;
  /** The reason Android gives an exact alarm (`permission`, `policy_permission`), when it gives one. */
  exactReason?: string;
};

/** `0`, `+22m47s286ms` or `+1h0m0s0ms`, as `dumpsys alarm` writes an alarm's window, in milliseconds. */
export function windowMs(text: string): number {
  if (text === '0') return 0;
  const found = /^\+?(?:(\d+)d)?(?:(\d+)h)?(?:(\d+)m(?!s))?(?:(\d+)s)?(?:(\d+)ms)?$/.exec(text);
  if (!found || !text.replace(/^\+/, '')) return Number.NaN;
  const [, d = '0', h = '0', m = '0', s = '0', ms = '0'] = found;
  return (((Number(d) * 24 + Number(h)) * 60 + Number(m)) * 60 + Number(s)) * 1000 + Number(ms);
}

/**
 * The alarms `pkg` holds, from `dumpsys alarm`: each is an `Alarm{… origWhen <ms> … <pkg>}` line, then its `tag=` and
 * `type=… window=…` lines. The due time comes from the header's Unix milliseconds, not from the wall-clock `origWhen=`,
 * which is in the device's time zone.
 */
export function heldAlarms(dump: string, pkg: string): HeldAlarm[] {
  const lines = dump.split('\n'), held: HeldAlarm[] = [];
  for (let index = 0; index < lines.length; index++) {
    const header = /Alarm\{\S+ type \d+ origWhen (\d+) whenElapsed \d+ (\S+)\}/.exec(lines[index]!);
    if (!header || header[2] !== pkg) continue;
    const tag = /tag=(\S+)/.exec(lines[index + 1] ?? '')?.[1] ?? '';
    const detail = lines[index + 2] ?? '';
    const window = /window=(\S+)/.exec(detail)?.[1];
    const exactReason = /exactAllowReason=(\S+)/.exec(detail)?.[1];
    held.push({
      kind: /feature_videogame/.test(tag) ? 'game' : /feature_products/.test(tag) ? 'notice' : 'other',
      dueMs: Number(header[1]),
      windowMs: window === undefined ? Number.NaN : windowMs(window),
      ...(exactReason ? { exactReason } : {}),
    });
  }
  return held;
}

/** The game reminder for the game that plays at `playMs`: the app's alarm due within ten minutes before it. */
export function gameReminder(alarms: readonly HeldAlarm[], playMs: number): HeldAlarm | undefined {
  return alarms.filter(alarm => alarm.kind === 'game' && alarm.dueMs <= playMs && playMs - alarm.dueMs <= 600_000)
    .sort((a, b) => b.dueMs - a.dueMs)[0];
}

/** A notification the app shows, from `dumpsys notification --noredact`. */
export type ShownNotice = { channel: string; title: string; text: string; whenMs?: number; tag?: string };

/** The notifications `pkg` shows now: each `NotificationRecord(… pkg=<pkg> …)` with its channel, title, text and time. */
export function shownNotices(dump: string, pkg: string): ShownNotice[] {
  const records = dump.split(/\n(?=\s*NotificationRecord\()/), shown: ShownNotice[] = [];
  for (const record of records) {
    const head = /NotificationRecord\([^\n]*pkg=(\S+)[^\n]*/.exec(record);
    if (!head || head[1] !== pkg) continue;
    const channel = /channel=(\S+)/.exec(head[0])?.[1] ?? '';
    const tag = /\btag=(\S+)/.exec(head[0])?.[1];
    const title = /android\.title=String \((.*)\)\s*$/m.exec(record)?.[1] ?? '';
    const text = /android\.text=String \((.*)\)\s*$/m.exec(record)?.[1] ?? '';
    const when = /\bwhen=(\d+)/.exec(record)?.[1];
    shown.push({ channel, title, text, ...(when ? { whenMs: Number(when) } : {}), ...(tag && tag !== 'null' ? { tag } : {}) });
  }
  return shown;
}

/**
 * A notice that calls her to the game that is about to start: the app's game alarm (its own channel), or one of the
 * chat's start notices on an app without the game service ("Join the December game", "Game starting now!", "Game
 * Starts in 20 Seconds!"). The sign-up notices ("Register…", "…left to register") are not, and neither is a notice
 * without words: the summary Android adds when it bundles an app's notices (tag `ranker_group`, on the channel of the
 * notice that made the bundle). In Paseo game 426 (13 December 2026) one came 0.2 s after the game alarm, with the
 * sign-up notice of 16:30 still on the shade, and was the one taken.
 */
export function callsToGame(notice: ShownNotice): boolean {
  if (!notice.title.trim() && !notice.text.trim()) return false;
  if (notice.channel === 'video_game_alarms') return true;
  return /^(Join the \w+ game|Game starting now!?|Game Starts in 20 Seconds!?)$/i.test(notice.title.trim());
}

/** The call to the game among the notices shown: the app's own game notice (tag `product-game:…`) first, whatever the order of the dump. */
export function gameCall(shown: readonly ShownNotice[]): ShownNotice | undefined {
  const calls = shown.filter(callsToGame);
  return calls.find(notice => notice.tag?.startsWith('product-game:')) ?? calls[0];
}

/**
 * The line of the opened shade to tap for `notice`: the one that shows its title, else its text. Never a line matched on
 * no words: in game 426 the empty title matched the first line of the screen dump that has no text, and the tap opened
 * the device's settings.
 */
export function shadeLine<T extends { text: string }>(lines: readonly T[], notice: ShownNotice): T | undefined {
  for (const words of [notice.title.trim(), notice.text.trim()]) {
    const line = words ? lines.find(candidate => candidate.text.trim() === words) : undefined;
    if (line) return line;
  }
  return undefined;
}

/** What Jollity's page says about itself, read over the WebView's DevTools (notified-join.mts, PAGE_STATE). */
export type PageState = {
  path: string;
  /** `[data-testid=home]`: its `data-state` (`waiting` when she is in the game's waiting room), `data-registered`, `data-source`. */
  home: { state: string | null; registered: string | null; source: string | null } | null;
  /** `data-stage` of the game page, when it is open. */
  stage: string | null;
  /** The page says "Open Jollity in the Polkadot app": it found no host and gave up (a page started while the phone slept). */
  hostOnly: boolean;
};

/** She is in the game: on `/game`, or in the waiting room of the game she signed up for (Jollity's own test hooks). */
export function inTheGame(page: PageState): boolean {
  if (page.path.startsWith('/game')) return true;
  return !!page.home && (page.home.state === 'waiting' || page.home.state === 'live') && page.home.registered === 'true';
}

/** What a notified run saw, in Unix milliseconds. */
export type JoinFacts = {
  playMs: number;
  /** The game reminder the app held after the sign-up, or none. */
  reminder?: HeldAlarm;
  /** When the call to the game was first seen on the device (polled each second), and the notice itself. */
  shownMs?: number;
  notice?: ShownNotice;
  /** When the bot tapped it (a person's few seconds after it showed). */
  tappedMs?: number;
  /** When Jollity's page first said she is in the game. */
  inGameMs?: number;
  /** When the page was first seen on "Open Jollity in the Polkadot app", if it was. */
  hostOnlyMs?: number;
  /** Since when another app has been in front (the tap took her out of the Polkadot app), while it still is. */
  awayMs?: number;
  /** When the watch ended at the line because the page still said so (watchEnds). */
  stoppedAtLineMs?: number;
};

/** How long after the start the watch waits for the page to take her in, to tell how late she was. */
export const WATCH_AFTER_START_MS = 90_000;
/** How long the page must have said "Open Jollity in the Polkadot app" before the watch ends on it. */
export const HOST_ONLY_FOR_MS = 10_000;

/**
 * Why the watch after the tap ends now, or undefined while it goes on. It ends when she is in the game, and
 * WATCH_AFTER_START_MS after the start. It also ends at the line (GREEN_LEAD_MS before the start) when the page in front
 * says "Open Jollity in the Polkadot app" at this check and has said it for HOST_ONLY_FOR_MS. The verdict is red
 * whatever comes after the line. Such a page never came back by itself: on Previewnet, 9 December 2026, it stayed
 * through T+5 min; in Paseo game 416 it stayed to T+90 s. A person would now close the app and open it again while the
 * game can still be joined, and that is what android-phone-bot.sh does next. Watching to T+90 s left its play lab to
 * start at T+95 s, when the game was all but over. It ends at the line, too, when another app has been in front for
 * HOST_ONLY_FOR_MS (`awayMs`): the tap took her out of the Polkadot app (game 426: the device's settings) and nothing
 * there takes her in. The app's own screen without Jollity's page (the chat, where the watch presses Join) is watched on.
 */
export function watchEnds(facts: JoinFacts, page: PageState | undefined, nowMs: number): 'in the game' | 'no host at the line' | 'away at the line' | 'time' | undefined {
  if (facts.inGameMs !== undefined) return 'in the game';
  if (nowMs >= facts.playMs + WATCH_AFTER_START_MS) return 'time';
  if (nowMs < facts.playMs - GREEN_LEAD_MS) return undefined;
  if (page?.hostOnly && facts.hostOnlyMs !== undefined && nowMs - facts.hostOnlyMs >= HOST_ONLY_FOR_MS) return 'no host at the line';
  if (!page && facts.awayMs !== undefined && nowMs - facts.awayMs >= HOST_ONLY_FOR_MS) return 'away at the line';
  return undefined;
}

/**
 * `reasons` make it red; `notes` never do. No game alarm is a note: an app without the game service calls her with the
 * chat's start notices instead, and she may still be in in time.
 */
export type JoinVerdict = { green: boolean; reasons: string[]; notes: string[]; leadSeconds?: number; noticeLateSeconds?: number };

const seconds = (ms: number) => Math.round(ms / 100) / 10;

/** Green when she is in the game GREEN_LEAD_MS before the start or earlier; red, with each reason, otherwise. */
export function judgeJoin(facts: JoinFacts): JoinVerdict {
  const reasons: string[] = [], notes: string[] = [];
  if (!facts.reminder) notes.push('the app held no game alarm after the sign-up (an app without the game service: the chat reminds instead)');
  else if (facts.reminder.windowMs !== 0) notes.push(`the game alarm was inexact: Android may deliver it up to ${seconds(facts.reminder.windowMs)} s late`);
  const noticeLateSeconds = facts.shownMs !== undefined && facts.reminder ? seconds(facts.shownMs - facts.reminder.dueMs) : undefined;
  if (noticeLateSeconds !== undefined) notes.push(`the call to the game showed ${noticeLateSeconds} s after the alarm was due`);
  if (facts.shownMs === undefined) reasons.push('no notice called her to the game');
  if (facts.inGameMs === undefined) {
    if (facts.shownMs !== undefined) {
      reasons.push(facts.stoppedAtLineMs !== undefined && facts.awayMs !== undefined
        ? `the tap took her out of the Polkadot app and she was still out of it ${GREEN_LEAD_MS / 1000} s before the start, where the watch ended so that the game can still be played`
        : facts.stoppedAtLineMs !== undefined
        ? `the page the tap brought up said "Open Jollity in the Polkadot app" and still did ${GREEN_LEAD_MS / 1000} s before the start, where the watch ended so that the game can still be played`
        : facts.hostOnlyMs !== undefined
          ? 'the page the tap brought up said "Open Jollity in the Polkadot app" and never took her into the game'
          : 'the tap never took her into the game');
    }
    return { green: false, reasons, notes, ...(noticeLateSeconds !== undefined ? { noticeLateSeconds } : {}) };
  }
  const leadSeconds = seconds(facts.playMs - facts.inGameMs);
  if (facts.inGameMs > facts.playMs - GREEN_LEAD_MS) {
    reasons.push(leadSeconds >= 0
      ? `she was in the game ${leadSeconds} s before the start; the line is ${GREEN_LEAD_MS / 1000} s`
      : `she was in the game ${-leadSeconds} s after the start; the line is ${GREEN_LEAD_MS / 1000} s before it`);
  }
  return { green: reasons.length === 0, reasons, notes, leadSeconds, ...(noticeLateSeconds !== undefined ? { noticeLateSeconds } : {}) };
}
