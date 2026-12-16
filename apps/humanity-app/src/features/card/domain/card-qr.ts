// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * What the code on the card's back says.
 *
 * The bare SS58 address of the account that owns the person's username,
 * as plain text. It is the one payload both Polkadot app scanners turn into
 * a chat with that person: each looks the address up in the People chain's
 * username registry for the name and the chat key, so the card stays right
 * after a name upgrade or a key rotation. It is also exactly what the app's
 * own "share my ID" code prints. No URL form works on both platforms today
 * (the Android chat link waits for a chat that does not exist yet, the iOS
 * one needs its own parameters, and the plain web host is not an app link
 * on iOS), and a stock camera does nothing with a bare address — the back
 * says to scan it from the Polkadot app.
 *
 * One function, so a proper "message me" link is a one-line change here.
 */
export function cardQrPayload(card: { ownerAccount: string | null }): string | null {
  const account = card.ownerAccount?.trim();
  return account == null || account === "" ? null : account;
}

/** The line under the code on the back. */
export const CARD_QR_NOTE = "Scan from the Polkadot app to start a chat";

/** The ink the code on the back is filled with: dark or light, whichever
 *  reads better against both ends of the card's body (its two tints,
 *  `card-looks/designs.ts`). Plastic and silver take the dark ink, dark
 *  silver and black the light one; the worst case, dark silver, still clears
 *  3:1, which scans. */
export function qrInkFor(base1: string, base2: string): string {
  const worst = (ink: string) => Math.min(contrast(ink, base1), contrast(ink, base2));
  return worst(DARK_QR_INK) >= worst(LIGHT_QR_INK) ? DARK_QR_INK : LIGHT_QR_INK;
}

const DARK_QR_INK = "#101114";
const LIGHT_QR_INK = "#F4F4F5";

/** WCAG contrast ratio of two colours. */
function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

/** Relative luminance of a #rrggbb; unknown formats read as mid grey. */
function luminance(hex: string): number {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (m == null) return 0.5;
  const n = parseInt(m[1]!, 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
    const x = v / 255;
    return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
