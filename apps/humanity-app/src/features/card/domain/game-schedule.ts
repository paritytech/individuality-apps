// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/** Presentation helpers for the live weekly game block.
 *  Every value here is derived from chain-provided Unix seconds — the module
 *  invents no dates, no durations, and no schedule. */
import { hostPillUp, JOIN_LEAD_S } from "@individuality/sign-up/reminder";

const MINUTE = 60;
const HOUR = 3600;
const DAY = 86_400;
const DAY_MS = DAY * 1000;

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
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

/** The game date, in the viewer's own locale. A game on the same local day
 *  reads "Today", one on the next "Tomorrow", both with the clock time; the
 *  weekday joins in once the day word alone would mislead, and the calendar
 *  date once "Saturday" alone would be ambiguous. `dayWord` lowercases the
 *  day word where the date sits inside a sentence ("The game starts
 *  today 17:00."); the locale weekday rendering keeps its own casing. */
export function formatGameDate(
  gameDateSeconds: number,
  nowSeconds: number,
  dayWord: "capital" | "lower" = "capital",
): string {
  const daysLeft = calendarDaysBetween(nowSeconds, gameDateSeconds);
  const today = dayWord === "capital" ? "Today" : "today";
  const tomorrow = dayWord === "capital" ? "Tomorrow" : "tomorrow";
  if (daysLeft === 0) return `${today} ${formatGameTime(gameDateSeconds)}`;
  if (daysLeft === 1) return `${tomorrow} ${formatGameTime(gameDateSeconds)}`;
  const farOut = gameDateSeconds - nowSeconds > 6 * DAY;
  return new Date(gameDateSeconds * 1000).toLocaleString(undefined, {
    weekday: farOut ? "short" : "long",
    ...(farOut ? { month: "short" as const, day: "numeric" as const } : {}),
    hour: "numeric",
    minute: "2-digit",
  });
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

/** Countdown chip copy for the next game. Coarse ("in 2 days 4 hrs") an hour
 *  or more out; minute/second precision as the deadline approaches. Seconds
 *  are always two digits ("in 1 min 05 sec"), so the chip keeps its width as
 *  it ticks. The precise countdown runs to the join, a minute ahead of the
 *  start, which is where the pill of the host and the chat card count to. */
export function formatCountdown(gameDateSeconds: number, nowSeconds: number): string {
  const untilStart = gameDateSeconds - nowSeconds;
  if (untilStart < HOUR) {
    const remaining = untilStart - JOIN_LEAD_S;
    if (remaining <= 0) return "under way";
    const minutes = Math.floor(remaining / MINUTE);
    const seconds = Math.floor(remaining % MINUTE);
    return minutes > 0
      ? `in ${minutes} min ${twoDigits(seconds)} sec`
      : `in ${twoDigits(Math.max(1, seconds))} sec`;
  }
  return `in ${formatRemaining(untilStart)}`;
}

/** The chip of a registered player's game while the pill of the host counts
 *  down the last five minutes to the join. */
const STARTING_SOON = "game starting soon";

/** The chip of a game the player is registered for: the countdown, except
 *  under the pill of the host, which is then the only countdown on screen. */
export function formatRegisteredCountdown(gameDateSeconds: number, nowSeconds: number): string {
  return hostPillUp(gameDateSeconds, nowSeconds)
    ? STARTING_SOON
    : formatCountdown(gameDateSeconds, nowSeconds);
}

// The game block writes its dates and countdowns as the Jollity chat's card
// does (apps/jollity-worker/src/card/format.ts), so the two read the same for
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

/** The date of a game ahead: "Dec 24 at 20:00". */
export function formatCardDate(unixSeconds: number): string {
  const date = new Date(unixSeconds * 1000);
  return `${MONTHS[date.getMonth()]} ${date.getDate()} at ${formatCardClock(unixSeconds)}`;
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

/** The start of a game as a person says it: "20:00 today", "4 PM tomorrow",
 *  "20:00 on Thursday". */
export function formatSpokenTime(unixSeconds: number, nowSeconds: number): string {
  const clock = formatCardClock(unixSeconds).replace(":00 ", " ");
  const days = calendarDaysBetween(nowSeconds, unixSeconds);
  if (days === 0) return `${clock} today`;
  if (days === 1) return `${clock} tomorrow`;
  return `${clock} on ${WEEKDAY_NAMES[new Date(unixSeconds * 1000).getDay()]}`;
}

/** The countdown to the join, a minute ahead of the start, where the pill of
 *  the host counts to: "2:34", or "1:02:34" from an hour out. */
export function formatJoinCountdown(gameDateSeconds: number, nowSeconds: number): string {
  const total = Math.max(0, gameDateSeconds - JOIN_LEAD_S - nowSeconds);
  const hours = Math.floor(total / HOUR);
  const minutes = Math.floor((total % HOUR) / MINUTE);
  const seconds = total % MINUTE;
  return hours > 0 ? `${hours}:${twoDigits(minutes)}:${twoDigits(seconds)}` : `${minutes}:${twoDigits(seconds)}`;
}
