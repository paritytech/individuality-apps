// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * No automatic sign-up starts this close to the end of the window: the draws,
 * the signing and the block it lands in take longer, and the chain would turn
 * it down as closed. The card reads it too, to offer I'll be there once the
 * worker will not try, so it lives in a module with no imports: the card is
 * imported by the app and by Humanity's tests, which must not load the
 * worker's build-time globals.
 */
export const AUTO_SIGNUP_CLOSE_MARGIN_MS = 60_000
