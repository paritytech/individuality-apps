// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/** The weekly game block writes a game's date, its time and the countdown to
 *  the join as the Jollity chat's card does (apps/jollity-worker/src/card/format.ts),
 *  so the two read the same for the same instant, whatever the zone and the
 *  hour cycle the tests run in. */
import { describe, expect, it } from "vitest";

import * as chat from "../../../../../jollity-worker/src/card/format.ts";
import {
  formatCardClock,
  formatCardDate,
  formatCardEndedDate,
  formatJoinCountdown,
  formatSpokenTime,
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
    expect(formatSpokenTime(instant, now)).toBe(chat.formatSpokenTime(instant, now));
  });

  it("names the weekday, date and time of a game ahead", () => {
    expect(formatCardDate(at(11, 24, 20))).toBe(`Thu, Dec 24 at ${clock("20:00", "8:00 PM")}`);
    expect(formatCardDate(at(11, 18, 0))).toBe(`Fri, Dec 18 at ${clock("00:00", "12:00 AM")}`);
    expect(formatCardDate(at(11, 21, 19, 30))).toBe(`Mon, Dec 21 at ${clock("19:30", "7:30 PM")}`);
    expect(formatCardDate(new Date(2027, 0, 7, 18, 5).getTime() / 1000)).toBe(`Thu, Jan 7 at ${clock("18:05", "6:05 PM")}`);
  });

  it("says the start of a game the player is in as a person says it", () => {
    expect(formatSpokenTime(at(11, 17, 20), now)).toBe(`${clock("20:00", "8 PM")} today`);
    expect(formatSpokenTime(at(11, 18, 0), now)).toBe(`${clock("00:00", "12 AM")} tomorrow`);
    expect(formatSpokenTime(at(11, 18, 20, 30), now)).toBe(`${clock("20:30", "8:30 PM")} tomorrow`);
    expect(formatSpokenTime(at(11, 21, 19, 30), now)).toBe(`${clock("19:30", "7:30 PM")} on Monday`);
  });

  it("names a game that is over with its day's ordinal", () => {
    expect(formatCardEndedDate(at(11, 1, 20))).toBe(`Dec 1st, ${clock("20:00", "8:00 PM")}`);
    expect(formatCardEndedDate(at(11, 12, 20))).toBe(`Dec 12th, ${clock("20:00", "8:00 PM")}`);
    expect(formatCardEndedDate(at(11, 23, 20))).toBe(`Dec 23rd, ${clock("20:00", "8:00 PM")}`);
  });
});

describe("the countdown to the join", () => {
  const start = now + 600;

  it("counts to a minute ahead of the start, as the chat card does", () => {
    for (const left of [3_725, 600, 299, 154, 61, 60, 59, 0, -5]) {
      expect(formatJoinCountdown(start, start - left)).toBe(chat.formatCountdown(start - 60, start - left));
    }
  });

  it("reads m:ss, or h:mm:ss from an hour out, and stops at 0:00", () => {
    expect(formatJoinCountdown(start, start - 60 - 154)).toBe("2:34");
    expect(formatJoinCountdown(start, start - 60 - 3_725)).toBe("1:02:05");
    expect(formatJoinCountdown(start, start - 60)).toBe("0:00");
    expect(formatJoinCountdown(start, start)).toBe("0:00");
  });
});
