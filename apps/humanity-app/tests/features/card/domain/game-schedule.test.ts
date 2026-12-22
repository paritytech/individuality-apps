// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/** The weekly game block writes a game's date, the leaf of a game ahead and
 *  its count of players as the Jollity chat's card does
 *  (apps/jollity-worker/src/card/format.ts), so the two read the same for the
 *  same instant, whatever the zone and the hour cycle the tests run in. */
import { describe, expect, it } from "vitest";

import * as chat from "../../../../../jollity-worker/src/card/format.ts";
import {
  calendarDaysBetween,
  formatCardClock,
  formatCardDate,
  formatCardEndedDate,
  formatCardLeaf,
  formatPlayerCount,
} from "@features/card/domain/game-schedule.ts";

/** Local wall-clock instants, so the calendar-day rules hold in any zone. */
const at = (month: number, day: number, hour: number, minute = 0) =>
  new Date(2026, month, day, hour, minute).getTime() / 1000;

// Thursday 17 December 2026, 10:00 local.
const now = at(11, 17, 10);
const twelveHours = new Intl.DateTimeFormat(undefined, { hour: "numeric" }).resolvedOptions().hour12 === true;
/** The clock as the phone's hour cycle writes it, for the literal expectations. */
const clock = (h24: string, h12: string) => (twelveHours ? h12 : h24);

const instants: [string, number][] = [
  ["today", at(11, 17, 20)],
  ["tomorrow", at(11, 18, 20)],
  ["later this week", at(11, 21, 19, 30)],
  ["another month", new Date(2027, 0, 7, 18, 5).getTime() / 1000],
  ["midnight", at(11, 18, 0)],
  ["a minute before midnight", at(11, 17, 23, 59)],
  ["noon", at(11, 24, 12)],
];

describe("the block's dates are the chat card's", () => {
  it.each(instants)("writes %s as the chat card does", (_case, instant) => {
    expect(formatCardClock(instant)).toBe(chat.formatClock(instant));
    expect(formatCardDate(instant)).toBe(chat.formatGameTime(instant));
    expect(formatCardEndedDate(instant)).toBe(chat.formatGameDate(instant));
    expect(formatCardLeaf(instant)).toEqual(chat.formatGameLeaf(instant));
    expect(calendarDaysBetween(now, instant) === 0).toBe(chat.isSameDay(instant, now));
  });

  it("names the weekday, date and time of a game ahead", () => {
    expect(formatCardDate(at(11, 24, 20))).toBe(`Thu, Dec 24 at ${clock("20:00", "8:00 PM")}`);
    expect(formatCardDate(at(11, 18, 0))).toBe(`Fri, Dec 18 at ${clock("00:00", "12:00 AM")}`);
    expect(formatCardDate(at(11, 21, 19, 30))).toBe(`Mon, Dec 21 at ${clock("19:30", "7:30 PM")}`);
    expect(formatCardDate(new Date(2027, 0, 7, 18, 5).getTime() / 1000)).toBe(`Thu, Jan 7 at ${clock("18:05", "6:05 PM")}`);
  });

  it("spells out the month and the weekday on the leaf, with the time in the phone's hour cycle", () => {
    expect(formatCardLeaf(at(11, 24, 20))).toEqual({
      month: "December",
      year: "2026",
      weekday: "Thursday",
      day: "24",
      time: clock("20:00", "8:00 PM"),
    });
    expect(formatCardLeaf(new Date(2027, 0, 7, 18, 5).getTime() / 1000)).toMatchObject({ month: "January", year: "2027", day: "7" });
  });

  it("names a game that is over with its day's ordinal", () => {
    expect(formatCardEndedDate(at(11, 1, 20))).toBe(`Dec 1st, ${clock("20:00", "8:00 PM")}`);
    expect(formatCardEndedDate(at(11, 12, 20))).toBe(`Dec 12th, ${clock("20:00", "8:00 PM")}`);
    expect(formatCardEndedDate(at(11, 23, 20))).toBe(`Dec 23rd, ${clock("20:00", "8:00 PM")}`);
  });
});

describe("the count of players", () => {
  it.each([0, 1, 7, 558, 999, 1_000, 12_480, 1_234_567])("writes %i as the chat card does", (count) => {
    expect(formatPlayerCount(count)).toBe(chat.formatCount(count));
  });

  it("splits the thousands with commas, whatever the locale", () => {
    expect(formatPlayerCount(558)).toBe("558");
    expect(formatPlayerCount(12_480)).toBe("12,480");
    expect(formatPlayerCount(1_234_567)).toBe("1,234,567");
  });
});
