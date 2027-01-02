// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/** Whether the next game calls for the player now or soon, as the screen after the
 *  last game last heard it (lib/use-next-game-call), for that screen's way out. */
let calling: (() => boolean) | null = null

export function noteNextGame(ask: (() => boolean) | null): void {
  calling = ask
}

export function nextGameCalls(): boolean {
  return calling?.() ?? false
}
