// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * The name as a renderer tree prints it (`NAME.style`, on the flat card and
 * under the materials card): cut short with three dots where it would run past
 * the room it has (`NAME_ROOM`). Three dots, as the face's own text is ASCII
 * (the status line's middle dot aside).
 *
 * A renderer tree has no way to measure text or clip it to a width, so the
 * name's width is estimated here from the advances of the face the phone sets
 * it in, Manrope SemiBold at 16. The estimate leans wide: a name it cuts a
 * letter early reads the same, one it lets through runs into the QR glyph.
 *
 * Every string literal here is ASCII: the host reads worker JS as Latin-1.
 */
import { NAME, NAME_ROOM } from "@humanity/shared/card-looks/card-layout.ts";

/**
 * Manrope SemiBold's advance for each printable ASCII character, from the space
 * (32) to the tilde (126), in hundredths of an em, rounded up (measured from
 * the app's `manrope-var.woff2` at weight 600, without kerning).
 */
const ASCII_ADVANCE = [
  20, 35, 45, 93, 62, 91, 67, 25, 45, 45, 46, 58, 30, 42, 29, 42, 65, 43, 59, 58, 61, 59, 63, 53, 61, 63, 33, 34, 63, 75, 63,
  55, 92, 66, 63, 74, 70, 58, 52, 73, 71, 27, 49, 63, 53, 86, 71, 75, 63, 75, 66, 65, 61, 72, 63, 97, 64, 60, 65, 42, 42, 42,
  68, 66, 53, 57, 61, 57, 61, 60, 38, 61, 62, 27, 28, 53, 27, 89, 62, 61, 61, 61, 39, 54, 43, 62, 54, 80, 55, 55, 54, 44, 29,
  44, 70,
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

/** The estimated width of `text` in the name's type, in dp. */
export function flatNameWidth(text: string): number {
  return [...text].reduce((width, char) => width + advanceOf(char) * NAME.size, 0);
}

/** `name`, cut short with three dots where it would run past `room` dp in the name's type. */
export function fitFlatName(name: string, room: number = NAME_ROOM): string {
  if (flatNameWidth(name) <= room) return name;
  const chars = [...name];
  while (chars.length > 1 && flatNameWidth(`${chars.join("")}${ELLIPSIS}`) > room) chars.pop();
  // A dot or a space left at the cut would run into the dots after it.
  while (chars.length > 1 && /[.\s]/.test(chars.at(-1)!)) chars.pop();
  return `${chars.join("")}${ELLIPSIS}`;
}
