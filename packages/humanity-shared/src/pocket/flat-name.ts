// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * The name as the flat card prints it: cut short with three dots where it
 * would run past the room the materials card gives it (`NAME_ROOM`), as
 * `art.ts` cuts the materials card's name with an ellipsis. Three dots, as
 * the face's own text is ASCII (the status line's middle dot aside).
 *
 * A renderer tree has no way to measure text or clip it to a width, so the
 * name's width is estimated here from Inter Regular's advances, the face the
 * phone sets the flat name in (`TitleMediumRegular`, 16), with the preset's
 * tracking. The estimate leans wide: a name it cuts a letter early reads the
 * same, one it lets through runs into the QR glyph.
 *
 * Every string literal here is ASCII: the host reads worker JS as Latin-1.
 */
import { NAME_ROOM } from "@humanity/shared/card-looks/card-layout.ts";

/** The flat name's type: Inter Regular at 16, tracked 0.15 (Material's `TitleMedium`). */
export const FLAT_NAME_TYPE = { size: 16, tracking: 0.15 } as const;

/**
 * Inter Regular's advance for each printable ASCII character, from the space
 * (32) to the tilde (126), in hundredths of an em (measured from
 * `card-looks/assets/inter-400.woff2`, without kerning).
 */
const ASCII_ADVANCE = [
  28, 29, 47, 63, 64, 98, 64, 30, 36, 36, 50, 66, 29, 46, 29, 36, 63, 41, 61, 62, 65, 59, 62, 57, 62, 62, 29, 30, 66, 66, 66,
  51, 97, 69, 65, 73, 72, 60, 59, 75, 74, 27, 57, 67, 57, 90, 75, 76, 64, 76, 64, 64, 65, 74, 69, 99, 68, 68, 63, 36, 36, 36,
  47, 46, 32, 56, 61, 57, 61, 58, 37, 61, 59, 24, 24, 55, 24, 88, 59, 60, 61, 61, 38, 53, 33, 59, 56, 82, 55, 56, 55, 43, 33,
  43, 66,
] as const;

/** Any other character's advance, in ems: as wide as a wide Latin letter, or a full em for CJK and the like. */
const OTHER_ADVANCE = 0.75;
const WIDE_ADVANCE = 1;
/** What a cut name ends in. */
const ELLIPSIS = "...";

/** One character's advance, in ems. */
function advanceOf(char: string): number {
  const code = char.codePointAt(0) ?? 0;
  if (code >= 32 && code <= 126) return ASCII_ADVANCE[code - 32]! / 100;
  return code >= 0x2e80 ? WIDE_ADVANCE : OTHER_ADVANCE;
}

/** The estimated width of `text` in the flat name's type, in dp. */
export function flatNameWidth(text: string): number {
  const { size, tracking } = FLAT_NAME_TYPE;
  return [...text].reduce((width, char) => width + advanceOf(char) * size + tracking, 0);
}

/** `name`, cut short with three dots where it would run past `room` dp in the flat name's type. */
export function fitFlatName(name: string, room: number = NAME_ROOM): string {
  if (flatNameWidth(name) <= room) return name;
  const chars = [...name];
  while (chars.length > 1 && flatNameWidth(`${chars.join("")}${ELLIPSIS}`) > room) chars.pop();
  // A dot or a space left at the cut would run into the dots after it.
  while (chars.length > 1 && /[.\s]/.test(chars.at(-1)!)) chars.pop();
  return `${chars.join("")}${ELLIPSIS}`;
}
