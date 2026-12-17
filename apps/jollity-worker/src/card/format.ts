// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]
const WEEKDAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]
const DAY_MS = 24 * 60 * 60 * 1000

function ordinal(day: number): string {
  const rest = day % 100
  if (rest >= 11 && rest <= 13) return `${day}th`
  const last = day % 10
  return `${day}${last === 1 ? "st" : last === 2 ? "nd" : last === 3 ? "rd" : "th"}`
}

function dayStart(date: Date): number {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime()
}

/** A countdown as m:ss, or h:mm:ss from an hour out, against the clock of the caller. */
export function formatCountdown(untilUnixSeconds: number, nowUnixSeconds: number): string {
  const total = Math.max(0, untilUnixSeconds - nowUnixSeconds)
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const seconds = total % 60
  return hours > 0
    ? `${hours}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`
    : `${minutes}:${String(seconds).padStart(2, "0")}`
}

/** The wall clock in the hour cycle of the phone, "16:00" or "4:00 PM". */
export function formatClock(unixSeconds: number, locale?: string): string {
  const date = new Date(unixSeconds * 1000)
  const minutes = String(date.getMinutes()).padStart(2, "0")
  const hours = date.getHours()
  const { hour12 } = new Intl.DateTimeFormat(locale, { hour: "numeric" }).resolvedOptions()
  if (hour12) return `${hours % 12 || 12}:${minutes} ${hours < 12 ? "AM" : "PM"}`
  return `${String(hours).padStart(2, "0")}:${minutes}`
}

/** The date line of the game card, such as "Jan 21st, 16:00". */
export function formatGameDate(unixSeconds: number, locale?: string): string {
  const date = new Date(unixSeconds * 1000)
  return `${MONTHS[date.getMonth()]} ${ordinal(date.getDate())}, ${formatClock(unixSeconds, locale)}`
}

/**
 * The date of a game ahead on the registration card, with its weekday, such
 * as "Wed, Oct 7 at 4:00 PM". The weekday is the short one: the full name
 * makes the line too long for the second line of the slide to register, and
 * for the card on a narrow phone, where the host would wrap it.
 */
export function formatGameTime(unixSeconds: number, locale?: string): string {
  const date = new Date(unixSeconds * 1000)
  return `${WEEKDAYS[date.getDay()]}, ${MONTHS[date.getMonth()]} ${date.getDate()} at ${formatClock(unixSeconds, locale)}`
}

/** The start of a game as a person says it, such as "4 PM today", "4:30 PM tomorrow" or "4 PM on Wednesday". */
export function formatSpokenTime(unixSeconds: number, nowUnixSeconds: number, locale?: string): string {
  const start = new Date(unixSeconds * 1000)
  const clock = formatClock(unixSeconds, locale).replace(":00 ", " ")
  // Rounded, since the day of a daylight saving switch is 23 or 25 hours long.
  const days = Math.round((dayStart(start) - dayStart(new Date(nowUnixSeconds * 1000))) / DAY_MS)
  if (days === 0) return `${clock} today`
  if (days === 1) return `${clock} tomorrow`
  return `${clock} on ${WEEKDAY_NAMES[start.getDay()]}`
}

/** The day divider of the chat, such as "Wed, 14 Jan". */
export function formatDayDivider(unixSeconds: number): string {
  const date = new Date(unixSeconds * 1000)
  return `${WEEKDAYS[date.getDay()]}, ${date.getDate()} ${MONTHS[date.getMonth()]}`
}

/**
 * The unit the player reads a prize in: `NEXT_PUBLIC_PRIZE_UNIT`, which
 * defaults to CASH as lib/draw/prize-unit.ts does in the app.
 */
export function prizeUnit(): string {
  return process.env.NEXT_PUBLIC_PRIZE_UNIT?.trim() || "CASH"
}

/** The amount of a prize alone, "$200". */
export function formatPrizeAmount(amount: number): string {
  return `$${Number.isFinite(amount) && amount >= 0 ? amount : 0}`
}

/** The prize as the app writes it, "$200 CASH", in the unit the player reads. */
export function formatPrize(amount: number): string {
  return `${formatPrizeAmount(amount)} ${prizeUnit()}`
}
