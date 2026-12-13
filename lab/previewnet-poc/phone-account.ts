// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

// Where the phone lab learns Pat's game account (lab.paseo-phone.config.ts, `app.account`). The Android host cannot
// tell it, so product-lab's "Given Pat is a new actor" reads it from Jollity's home, after pressing "Allow access" on
// the one-time permissions screen of a phone that has never opened Jollity.
//
// The play lab of a notified run (phone-notified-play.feature, after notified-join.mts) is the exception. It opens
// Jollity seconds before the game, and Jollity goes from its first screen straight into the game's room, where no home
// shows the account. In Paseo game 417 (10 December 2026) the home still showed for a moment and the step passed in
// 12.9 s; in games 423 and 424 (12 and 13 December) the page was in the room with its co-players while the step read
// for 60 s and failed, and the game went unplayed. That lab is handed her account by the sign-up lab instead
// (PREVIEWNET_POC_ACCOUNT_IN, people.ts), and android-phone-bot.sh declares the same account to product-lab
// (PRODUCT_LAB_LIVE_ACCOUNTS), which takes a declared account, unchecked, only on a host the page reader does not
// apply to. So where an account is handed over, the reader names the desktop host alone.
import { existsSync, readFileSync } from 'node:fs';

/** The account the sign-up lab handed over in `file`, if there is one. */
export function handedAccount(file: string | undefined): string | undefined {
  if (!file || !existsSync(file)) return undefined;
  return readFileSync(file, 'utf8').trim() || undefined;
}

/** `app.account` of the phone lab, for a run whose sign-up lab handed the account over in `handed` (a file) or not. */
export function phoneAccount(handed = process.env.PREVIEWNET_POC_ACCOUNT_IN) {
  return {
    testId: 'home', attribute: 'data-account',
    ...(handedAccount(handed) ? { hosts: ['desktop'] } : {}),
    firstRun: { on: { url: '/permissions' }, steps: [{ click: { role: 'button', name: 'Allow access' } }] },
  };
}
