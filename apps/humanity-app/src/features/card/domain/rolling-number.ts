// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/** Which characters of a number roll when it changes, so `RollingNumber`
 *  draws only those. The characters are matched from the right, so the units
 *  stay where they are while a thousands separator or a new leading digit
 *  comes in on the left. */

export interface RollSlot {
  /** Its place counted from the right: the same place keeps its key. */
  key: string;
  char: string;
  /** The character that leaves this place as `char` comes in; none for a place that is new. */
  leaving: string | null;
  /** This place changed, so it rolls. */
  rolls: boolean;
}

/** The places of `next`, left to right, against `previous`; with no previous
 *  value nothing rolls, as the first value is simply there. */
export function rollSlots(previous: string | null, next: string): RollSlot[] {
  const chars = [...next];
  const before = previous == null ? null : [...previous];
  return chars.map((char, index) => {
    const fromRight = chars.length - 1 - index;
    const was = before == null ? undefined : before[before.length - 1 - fromRight];
    const rolls = before != null && was !== char;
    return { key: `r${fromRight}`, char, leaving: rolls ? (was ?? null) : null, rolls };
  });
}
