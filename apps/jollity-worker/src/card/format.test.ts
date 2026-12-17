// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { formatClock, formatGameDate, formatGameTime, formatSpokenTime } from "./format"

describe("game times across a daylight saving switch", () => {
  let previousZone: string | undefined

  beforeEach(() => {
    previousZone = process.env.TZ
  })

  afterEach(() => {
    if (previousZone === undefined) delete process.env.TZ
    else process.env.TZ = previousZone
  })

  it("shows a 15:00 Berlin game as 15:00 on both sides of the switch to CET", () => {
    // Given
    process.env.TZ = "Europe/Berlin"
    const beforeSwitch = Date.UTC(2026, 9, 24, 13) / 1000
    const afterSwitch = Date.UTC(2026, 9, 26, 14) / 1000

    // When
    const times = [formatGameTime(beforeSwitch, "en-US"), formatGameTime(afterSwitch, "en-US")]
    const clocks = [formatClock(beforeSwitch, "en-US-u-hc-h23"), formatClock(afterSwitch, "en-US-u-hc-h23")]
    const date = formatGameDate(afterSwitch, "en-US-u-hc-h23")

    // Then
    expect(times).toEqual(["Sat, Oct 24 at 3:00 PM", "Mon, Oct 26 at 3:00 PM"])
    expect(clocks).toEqual(["15:00", "15:00"])
    expect(date).toBe("Oct 26th, 15:00")
  })

  it("shows a 15:00 New York game as 15:00 on both sides of the switch to EST", () => {
    // Given
    process.env.TZ = "America/New_York"
    const beforeSwitch = Date.UTC(2026, 9, 31, 19) / 1000
    const afterSwitch = Date.UTC(2026, 10, 2, 20) / 1000

    // When
    const times = [formatGameTime(beforeSwitch, "en-US"), formatGameTime(afterSwitch, "en-US")]
    const clocks = [formatClock(beforeSwitch, "en-US-u-hc-h23"), formatClock(afterSwitch, "en-US-u-hc-h23")]

    // Then
    expect(times).toEqual(["Sat, Oct 31 at 3:00 PM", "Mon, Nov 2 at 3:00 PM"])
    expect(clocks).toEqual(["15:00", "15:00"])
  })

  it("dates a game just past midnight in Berlin by the Berlin day", () => {
    // Given
    process.env.TZ = "Europe/Berlin"
    const pastMidnight = Date.UTC(2026, 9, 25, 23, 30) / 1000

    // When
    const time = formatGameTime(pastMidnight, "en-US")
    const date = formatGameDate(pastMidnight, "en-US-u-hc-h23")

    // Then
    expect(time).toBe("Mon, Oct 26 at 12:30 AM")
    expect(date).toBe("Oct 26th, 00:30")
  })
})

describe("the clock of the game card works", () => {
  let previousZone: string | undefined

  beforeEach(() => {
    previousZone = process.env.TZ
  })

  afterEach(() => {
    vi.restoreAllMocks()
    if (previousZone === undefined) delete process.env.TZ
    else process.env.TZ = previousZone
  })

  it("writes an ended game and a game ahead in the same clock", () => {
    // Given
    process.env.TZ = "Europe/Berlin"
    const at = Date.UTC(2026, 10, 3, 14) / 1000

    // When
    const ended = formatGameDate(at)
    const ahead = formatGameTime(at)

    // Then
    expect(ended.endsWith(" PM")).toBe(ahead.endsWith(" PM"))
  })

  it("writes the clock as the phone does, 12 hour with AM or PM or 24 hour", () => {
    // Given
    process.env.TZ = "Europe/Berlin"
    const afternoon = Date.UTC(2026, 10, 3, 14) / 1000
    const noon = Date.UTC(2026, 10, 3, 11, 30) / 1000
    const pastMidnight = Date.UTC(2026, 9, 25, 23, 30) / 1000

    // When
    const twelve = [formatGameTime(afternoon, "en-US"), formatGameTime(noon, "en-US"), formatGameDate(pastMidnight, "en-US")]
    const twentyFour = [formatGameTime(afternoon, "en-US-u-hc-h23"), formatGameTime(noon, "en-US-u-hc-h23"), formatGameDate(pastMidnight, "en-US-u-hc-h23")]

    // Then
    expect(twelve).toEqual(["Tue, Nov 3 at 3:00 PM", "Tue, Nov 3 at 12:30 PM", "Oct 26th, 12:30 AM"])
    expect(twentyFour).toEqual(["Tue, Nov 3 at 15:00", "Tue, Nov 3 at 12:30", "Oct 26th, 00:30"])
  })

  it("pads the hour of a 24 hour clock as the phone does", () => {
    // Given
    process.env.TZ = "Europe/Berlin"
    const morning = Date.UTC(2026, 10, 3, 8, 5) / 1000
    const pastMidnight = Date.UTC(2026, 9, 25, 23, 30) / 1000

    // When
    const german = [formatGameTime(morning, "de-DE"), formatGameDate(pastMidnight, "de-DE")]
    const british = [formatGameTime(morning, "en-GB"), formatGameDate(pastMidnight, "en-GB")]

    // Then
    expect(german).toEqual(["Tue, Nov 3 at 09:05", "Oct 26th, 00:30"])
    expect(british).toEqual(["Tue, Nov 3 at 09:05", "Oct 26th, 00:30"])
  })

  it("writes the clock in Latin digits with AM or PM whatever the language of the phone", () => {
    // Given
    process.env.TZ = "Europe/Berlin"
    const afternoon = Date.UTC(2026, 10, 3, 14) / 1000

    // When
    const clocks = [formatGameTime(afternoon, "ar-EG"), formatGameTime(afternoon, "ko-KR"), formatGameTime(afternoon, "en-AU")]

    // Then
    expect(clocks).toEqual(["Tue, Nov 3 at 3:00 PM", "Tue, Nov 3 at 3:00 PM", "Tue, Nov 3 at 3:00 PM"])
  })

  it("leaves the clock to the phone when the caller names no locale", () => {
    // Given
    process.env.TZ = "Europe/Berlin"
    const at = Date.UTC(2026, 10, 3, 14) / 1000
    const phone = vi.spyOn(Intl, "DateTimeFormat").mockImplementation(function () { return { resolvedOptions: () => ({ hour12: false }) } } as never)

    // When
    const ended = formatGameDate(at)
    const ahead = formatGameTime(at)

    // Then
    expect([ended, ahead]).toEqual(["Nov 3rd, 15:00", "Tue, Nov 3 at 15:00"])
    expect(phone.mock.calls.map(([locale]) => locale)).toEqual([undefined, undefined])
  })
})

describe("the spoken time of a game works", () => {
  let previousZone: string | undefined

  beforeEach(() => {
    previousZone = process.env.TZ
    process.env.TZ = "America/New_York"
  })

  afterEach(() => {
    if (previousZone === undefined) delete process.env.TZ
    else process.env.TZ = previousZone
  })

  const at = (month: number, day: number, hour: number, minute = 0) => new Date(2026, month - 1, day, hour, minute).getTime() / 1000

  it("says today and drops the minutes on the hour", () => {
    // Given
    const now = at(10, 7, 15, 10)

    // When
    const spoken = formatSpokenTime(at(10, 7, 16), now, "en-US")

    // Then
    expect(spoken).toBe("4 PM today")
  })

  it("says tomorrow by the calendar day and keeps the minutes off the hour", () => {
    // Given
    const now = at(10, 7, 15, 10)
    const lateNight = at(10, 7, 23, 50)

    // When
    const nextAfternoon = formatSpokenTime(at(10, 8, 16, 30), now, "en-US")
    const pastMidnight = formatSpokenTime(at(10, 8, 0, 30), lateNight, "en-US")

    // Then
    expect(nextAfternoon).toBe("4:30 PM tomorrow")
    expect(pastMidnight).toBe("12:30 AM tomorrow")
  })

  it("says the weekday from two days out", () => {
    // Given
    const monday = at(10, 5, 9)

    // When
    const wednesday = formatSpokenTime(at(10, 7, 16), monday, "en-US")
    const sunday = formatSpokenTime(at(10, 11, 16), monday, "en-US")

    // Then
    expect(wednesday).toBe("4 PM on Wednesday")
    expect(sunday).toBe("4 PM on Sunday")
  })

  it("says the weekday with no date seven days out", () => {
    // Given
    const wednesday = at(10, 7, 15, 10)

    // When
    const spoken = formatSpokenTime(at(10, 14, 16), wednesday, "en-US")

    // Then
    expect(spoken).toBe("4 PM on Wednesday")
  })

  it("says noon and midnight on the 12 hour clock", () => {
    // Given
    const now = at(10, 7, 9)

    // When
    const noon = formatSpokenTime(at(10, 7, 12), now, "en-US")
    const midnight = formatSpokenTime(at(10, 8, 0), now, "en-US")

    // Then
    expect([noon, midnight]).toEqual(["12 PM today", "12 AM tomorrow"])
  })

  it("keeps the minutes on a 24 hour phone language", () => {
    // Given
    const now = at(10, 7, 15, 10)

    // When
    const today = formatSpokenTime(at(10, 7, 16), now, "en-US-u-hc-h23")
    const tomorrow = formatSpokenTime(at(10, 8, 16, 30), now, "en-US-u-hc-h23")

    // Then
    expect([today, tomorrow]).toEqual(["16:00 today", "16:30 tomorrow"])
  })

  it("says tomorrow across the 23 and 25 hour days of the Berlin switches", () => {
    // Given
    process.env.TZ = "Europe/Berlin"

    // When
    const fromTheSummerSwitch = formatSpokenTime(at(3, 30, 15), at(3, 29, 20), "en-US")
    const fromTheWinterSwitch = formatSpokenTime(at(10, 26, 15), at(10, 25, 20), "en-US")

    // Then
    expect([fromTheSummerSwitch, fromTheWinterSwitch]).toEqual(["3 PM tomorrow", "3 PM tomorrow"])
  })
})
