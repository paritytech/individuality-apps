// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/** Presentation helpers for the live weekly game block.
 *  Every value here is derived from chain-provided Unix seconds — the module
 *  invents no dates, no durations, and no schedule. */
const MINUTE = 60;
const HOUR = 3600;
const DAY = 86_400;
const DAY_MS = DAY * 1000;

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const WEEKDAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const twoDigits = (n: number) => String(n).padStart(2, "0");

/** Whole local calendar days from `now` to `then`: 0 on the same day, 1 the
 *  next. Rounded, so a daylight saving change inside the span still counts as
 *  one day. */
export function calendarDaysBetween(nowSeconds: number, thenSeconds: number): number {
  const startOfDay = (seconds: number) => new Date(seconds * 1000).setHours(0, 0, 0, 0);
  return Math.round((startOfDay(thenSeconds) - startOfDay(nowSeconds)) / DAY_MS);
}

/** The game's weekday alone, in the viewer's locale: the word copy leans on
 *  ("Play this Saturday", "Wake it up Saturday"). Games are weekly, so the
 *  next one is never more than a week out and the weekday never ambiguous. */
export function formatGameWeekday(gameDateSeconds: number): string {
  return new Date(gameDateSeconds * 1000).toLocaleString(undefined, { weekday: "long" });
}

/** The game's day with its date, in the viewer's locale: "Thursday, Oct 1".
 *  For copy naming a game a week or more out, where the weekday alone would
 *  read as this week's. */
export function formatGameDay(gameDateSeconds: number): string {
  return new Date(gameDateSeconds * 1000).toLocaleDateString(undefined, {
    weekday: "long",
    month: "short",
    day: "numeric",
  });
}

/** The game's clock time alone, in the viewer's locale: "18:00" in the UK,
 *  "6:00 PM" in the US. */
export function formatGameTime(gameDateSeconds: number): string {
  return new Date(gameDateSeconds * 1000).toLocaleString(undefined, {
    hour: "numeric",
    minute: "2-digit",
  });
}

/** Coarse remaining span: "2 days 4 hrs", "4 hrs 10 min", "8 min".
 *  Returns null once the instant has passed, so callers say something else. */
export function formatRemaining(secondsRemaining: number): string | null {
  if (secondsRemaining <= 0) return null;
  const days = Math.floor(secondsRemaining / DAY);
  const hours = Math.floor((secondsRemaining % DAY) / HOUR);
  const minutes = Math.floor((secondsRemaining % HOUR) / MINUTE);
  if (days > 0) {
    return hours > 0
      ? `${plural(days, "day", "days")} ${plural(hours, "hr", "hrs")}`
      : plural(days, "day", "days");
  }
  if (hours > 0) {
    return minutes > 0
      ? `${plural(hours, "hr", "hrs")} ${plural(minutes, "min", "min")}`
      : plural(hours, "hr", "hrs");
  }
  return plural(Math.max(1, minutes), "min", "min");
}

// The game block writes its dates, the leaf of a game ahead and its count of
// players as the Jollity chat's card does (apps/jollity-worker/src/card/format.ts), so the two read the same for
// the same game: these are that file's functions, ported, and
// `tests/features/card/domain/game-schedule.test.ts` holds them to it.

/** Whether the viewer's clock runs on twelve hours, as the chat card reads it. */
function twelveHourClock(): boolean {
  return new Intl.DateTimeFormat(undefined, { hour: "numeric" }).resolvedOptions().hour12 === true;
}

/** The wall clock in the hour cycle of the phone: "16:00", or "4:00 PM". */
export function formatCardClock(unixSeconds: number): string {
  const date = new Date(unixSeconds * 1000);
  const minutes = twoDigits(date.getMinutes());
  const hours = date.getHours();
  if (twelveHourClock()) return `${hours % 12 || 12}:${minutes} ${hours < 12 ? "AM" : "PM"}`;
  return `${twoDigits(hours)}:${minutes}`;
}

/** The date of a game ahead, with its short weekday: "Thu, Dec 24 at 20:00". */
export function formatCardDate(unixSeconds: number): string {
  const date = new Date(unixSeconds * 1000);
  return `${WEEKDAYS[date.getDay()]}, ${MONTHS[date.getMonth()]} ${date.getDate()} at ${formatCardClock(unixSeconds)}`;
}

function ordinal(day: number): string {
  const rest = day % 100;
  if (rest >= 11 && rest <= 13) return `${day}th`;
  const last = day % 10;
  return `${day}${last === 1 ? "st" : last === 2 ? "nd" : last === 3 ? "rd" : "th"}`;
}

/** The date of a game that is over or called off: "Dec 24th, 20:00". */
export function formatCardEndedDate(unixSeconds: number): string {
  const date = new Date(unixSeconds * 1000);
  return `${MONTHS[date.getMonth()]} ${ordinal(date.getDate())}, ${formatCardClock(unixSeconds)}`;
}

/** What the calendar leaf of a game ahead says: the month and the year on
 *  its band, the weekday over the day, and the time. */
export interface CardLeaf {
  /** Spelled out: "December". */
  month: string;
  year: string;
  /** Spelled out: "Thursday". */
  weekday: string;
  day: string;
  /** In the phone's hour cycle, as `formatCardClock`. */
  time: string;
}

/** The leaf of the game at `unixSeconds`, as the chat card's `formatGameLeaf`. */
export function formatCardLeaf(unixSeconds: number): CardLeaf {
  const date = new Date(unixSeconds * 1000);
  return {
    month: MONTH_NAMES[date.getMonth()]!,
    year: String(date.getFullYear()),
    weekday: WEEKDAY_NAMES[date.getDay()]!,
    day: String(date.getDate()),
    time: formatCardClock(unixSeconds),
  };
}

/** A count of players with its thousands split by commas, "12,480", written
 *  out as the chat card's `formatCount` does rather than by the locale. */
export function formatPlayerCount(count: number): string {
  return String(Math.max(0, Math.floor(count))).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

/** A day some way off, in the viewer's locale: "12 March". For a date the
 *  copy words "around": an estimate, so no weekday and no time. */
export function formatAroundDate(unixMs: number): string {
  return new Date(unixMs).toLocaleDateString(undefined, { day: "numeric", month: "long" });
}
