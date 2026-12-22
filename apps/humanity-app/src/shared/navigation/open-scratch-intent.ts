// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * What the page was opened to, from the Pocket card's links: the scratch
 * (`pocketScratchDeeplink`, `https://<product>?card=humanity&open=scratch`),
 * or the weekly games with Take a break? open, where the chat card's Opt out leads
 * (`open=games`, `HUMANITY_OPEN_GAMES` in `@individuality/shared-records`).
 *
 * The chat's link carries a value that only makes each tap's link new
 * (`HUMANITY_OPEN_NONCE`), since a host keeps the page it holds when a link
 * repeats the last one; it goes with `open`.
 *
 * Read once, the first time it is asked, and taken out of the address bar so a
 * reload or a back step does not open it again. The routes are in the hash,
 * so the query before it is free for this and dropping it leaves the route
 * as it was. A value this build does not know is left where it is.
 */
import { HUMANITY_OPEN_GAMES, HUMANITY_OPEN_NONCE } from "@individuality/shared-records";
import { OPEN_PARAM, OPEN_SCRATCH } from "@humanity/shared/pocket/pocket-card-link.ts";

type OpenIntent = typeof OPEN_SCRATCH | typeof HUMANITY_OPEN_GAMES;

/** The intent not yet handled; undefined until the address is read. */
let pending: OpenIntent | null | undefined;

function readAndStrip(): OpenIntent | null {
  if (typeof window === "undefined") return null;
  const url = new URL(window.location.href);
  const value = url.searchParams.get(OPEN_PARAM);
  if (value !== OPEN_SCRATCH && value !== HUMANITY_OPEN_GAMES) return null;
  url.searchParams.delete(OPEN_PARAM);
  url.searchParams.delete(HUMANITY_OPEN_NONCE);
  window.history.replaceState(window.history.state, "", url.toString());
  return value;
}

function intent(): OpenIntent | null {
  if (pending === undefined) pending = readAndStrip();
  return pending;
}

/** Whether a scratch was asked for and not yet handled. */
export function openScratchPending(): boolean {
  return intent() === OPEN_SCRATCH;
}

/** Marks the request handled, whether the scratch opened or there was none to open. */
export function settleOpenScratch(): void {
  if (intent() === OPEN_SCRATCH) pending = null;
}

/** Whether the weekly games were asked for and not yet brought into view. */
export function openGamesPending(): boolean {
  return intent() === HUMANITY_OPEN_GAMES;
}

/** Marks the weekly games brought into view. */
export function settleOpenGames(): void {
  if (intent() === HUMANITY_OPEN_GAMES) pending = null;
}

/** Exposed for tests so each case starts from a fresh load. */
export function __resetOpenScratchIntentForTests(): void {
  pending = undefined;
}
