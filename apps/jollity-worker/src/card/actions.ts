// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * The ids the buttons of a chat card fire, and the custom message types the
 * renderer keys off.
 *
 * The worker handles the ids in its render handler.
 */
export const ACTION_REGISTER = "jollity.register"
export const ACTION_OPEN_GAME = "jollity.open"
export const ACTION_TUTORIAL = "jollity.tutorial"
export const ACTION_USERNAME = "jollity.username"
/** Opens the Humanity card, which alone may sign for the person (the restore of a suspended Membership). */
export const ACTION_OPEN_HUMANITY = "jollity.open-humanity"
/** Opens the collectibles of the player in the stash product. */
export const ACTION_STASH = "jollity.stash"
/** Asks the host for the camera again, which iOS answers without a prompt once it was declined. */
export const ACTION_TURN_ON_CAMERA = "jollity.turn-on-camera"
export const ACTION_NOTIFICATION_SETTINGS = "jollity.notification-settings"
/** Opens the weekly games on the Humanity card, where the player opts out of being signed up for every game. */
export const ACTION_OPT_OUT = "jollity.participation.opt-out"
/** Opt back in, for a player who opted out and is still on the list, or Play after all, for one who skips the game: it records the act and signs nothing, so a second tap changes nothing. */
export const ACTION_TAKE_PART = "jollity.participation.take-part"
/**
 * Join the weekly game, the one tap of a brand-new account: it records the
 * player taking part, so the worker signs them up for every game from now
 * on, and signs up at once while the card's game takes sign-ups (the tap's
 * own sign-up, whose gate may ask for the reminders); before that it asks
 * the phone for the notifications the worker's sign-up will need.
 */
export const ACTION_JOIN = "jollity.participation.join"

export const MESSAGE_WELCOME = "jollity.welcome"
export const MESSAGE_GAME_CARD = "jollity.gamecard"
export const MESSAGE_INTRO = "jollity.intro"
export const MESSAGE_DAILY_DOLLAR = "jollity.dailydollar"
