// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Every string the game card says, in ASCII only.
 *
 * The host loads the worker script as Latin-1 and the payload codec of a
 * custom message is `charCodeAt & 0xff`, so there are no emoji, em-dashes or
 * curly quotes, only hyphens and straight quotes. The rules are in intro.ts.
 */

export const NEXT_GAME = "Next game"
/**
 * The line a host shows for the game card where it lists the card without drawing it, such as the chats list.
 *
 * It stays as posted while the card redraws, since truapi has no way to edit a message, so it holds for every face, a cancelled game included.
 */
export const GAME_CARD_ALT = "Your weekly game. Tap to join or see results."
/** The button that signs the player up for the next game. */
export const ILL_BE_THERE = "I'll be there"
/**
 * The one tap of a brand-new account, in place of I'll be there wherever it
 * would be and before the sign-up opens too: it turns the weekly sign-up on
 * for good, and signs up at once while the sign-up is open.
 */
export const JOIN_WEEKLY_GAME = "Join the weekly game"
/** The label on the slide that registers, where the host draws one in place of I'll be there. */
export const SLIDE_TO_REGISTER = "Slide to register"
/** The line under the card of a player who declined the camera. */
export const CAMERA_OFF = "Camera is off. Turn it on to play."
/** The button beside the camera line. */
export const TURN_ON = "Turn on"
/** Under the card of a game ahead, for a player who takes part or skips a game: one quiet centred line, the whole of it a link to the weekly games on the Humanity card, where the player opts out. This one is for a player whose Membership the misses put at stake. */
export const OPT_OUT = "Opt out of Polkadot membership"
/** The same line for everyone else, who only leaves the games: a new player, a candidate, an account whose Membership has ended. */
export const OPT_OUT_GAMES = "Opt out of the weekly games"
/** Where a player who skips this game stands, at the right of the foot of the card of a game ahead, over Play after all. */
export const SKIPPING = "Skipping this game"
/** Where a player who is in, or whom the worker signs up by itself, stands, at the right of the foot of the card of a game ahead, on every day. */
export const GOING = "You're going"
/** The button of a player who opted out, on the card a player who never signed up sees, in place of I'll be there. */
export const ILL_JOIN_AGAIN = "I'll join again"
/** The way back in for a player who skips this game, which signs nothing. */
export const PLAY_AFTER_ALL = "Play after all"
export const REGISTERED = "Registered"
export const HOW_TO_PLAY = "How to play"
/** Heads the countdown of the last five minutes, on the pill of a host. */
export const GAME_STARTING_IN = "Game starting in"
/** Over the start time in the right half of the leaf of a game ahead, the weekday being over the day in the left. */
export const STARTS_AT = "Starts at"
/** The large word of the left half of the leaf on the day of the game, under the weekday and the day. */
export const TODAY = "Today"
/** At the left of the foot of the card of a game ahead: how many signed up so far, "558 going", and while the game is on, "558 playing". */
export const PLAYERS_GOING = "going"
export const PLAYERS_PLAYING = "playing"
/**
 * It stands where the date was when the chain lists no game ahead: the card of
 * a game the player is not in gives way to the next one once its sign-up has
 * shut, and says this only while no next one is listed. Never "Registration
 * closed": the chat signs a player who takes part up for every game.
 */
export const NOT_SCHEDULED = "Not scheduled yet"
export const GAME_CANCELLED = "Game cancelled"
/** The way into a running game from the card. */
export const START_PLAYING = "Start playing"
/** Where a player who is in stands once the game is on, beside the red dot. */
export const LIVE_NOW = "Live now"
/** Along the top of the card of a sign-up that has closed, beside a circle for each game still between a candidate and membership. */
export const GAMES_TO_MEMBERSHIP = (count: number) => `${count} ${count === 1 ? "game" : "games"} to Membership`

export const REGISTRATION_CLOSED_NOTICE = "You just missed this one. Stay tuned for the next game."
/** The notice under I'll be there when a sign-up from the chat did not go through. */
export const SIGN_UP_FAILED = "Couldn't sign you up."
/** The same, under I'll be there, for a sign-up the worker started without a tap, worded apart so the player does not read it as their own tap's. */
export const AUTO_SIGN_UP_FAILED = "Couldn't sign you up for this game."
/** The notice under I'll be there, here and in the app, while the People chain says nobody owns the username of the player. */
export const NAME_UNOWNED = "Your username isn't registered. Open your membership card to set it up."
/** The notice under I'll be there while the host or the phone refuses the reminders of the game. */
export const NOTIFICATIONS_REQUIRED = "Enable notifications to join game."
/** The notice under I'll be there while the player refuses the alarm the host rings for the game. */
export const ALARMS_REQUIRED = "Enable alarms to join game."
/** The notice under I'll be there while the player refuses the calendar the host writes the game to. */
export const CALENDAR_REQUIRED = "Enable calendar to join game."
export const SETTINGS = "Settings"
/** What the Polkadot app calls the page the settings link opens, for the notice when it could not. */
export const NOTIFICATION_SETTINGS = "its notification settings"
/** The notice under I'll be there of the game product in a host that cannot remind yet. */
export const REMINDERS_UNSUPPORTED = "Update to new version to join game."
/** The notice under a button whose product the host did not open, by the name the player knows. */
export const openFailed = (product: string) => `The Polkadot app couldn't open ${product}. Update it to the latest version.`

/** The pending card, while the chain still takes the votes on the player. */
export const VOTES_COMING = "We are still waiting for the votes on you."
/** Under the votes, counting to when the chain stops taking them. */
export const VOTING_ENDS = (countdown: string) => `Voting ends in ${countdown}`
export const GAME_ENDED = "Game ended"
/** Under Game ended for a member who did not pass, as the native card says it. */
export const GOT_AWAY = "This one got away."
/** The line under it. */
export const NEXT_CHANCE = "Your next chance awaits."

/** The new member card, one sentence a line since the host does not centre wrapped text. */
export const GAME_SUCCEEDED = "Game succeeded."
/** Under Game succeeded for a new member and for a standing one, the one line native has for a pass. */
export const GOT_MEMBERSHIP = "You got Membership!"
/** Under the new member card, the line the native chat list shows for the moment. */
export const MEMBER_STATUS = "You're a Polkadot Member!"
/** The collectibles box of the new member card, with no number until the claims on Asset Hub are read. */
export const EARNED_COLLECTIBLES = (count: number | null) =>
  count === null ? "You've earned collectibles." : `You've earned ${count} ${count === 1 ? "collectible" : "collectibles"}.`
export const OPEN_COLLECTIBLES = "Open Collectibles"
/** The same box when the game earned nothing, in the words of the native results card. */
export const NO_REWARDS = "No rewards for this game"
/** The progress line under the headline, only ever with a count the source
 *  knows. A null count says nothing rather than invent one. */
export const N_MORE_TO_MEMBER = (count: number) =>
  `${count} more ${count === 1 ? "game" : "games"} to become a Polkadot Member.`
/** The same nudge without a number, for a source that cannot count, so the
 *  card still points forward. The worker sends a null `gamesToMembership` when
 *  the chain gives no count. */
export const PLAY_AGAIN = "Play again to get your Membership."
export const MEMBER_NAME = "Set up your member name"
/** In place of the name button while the chain is still adding the member to the ring the name is claimed with. */
export const NAME_PENDING = "Finishing your membership..."
/** In place of the name button once the full username is set, the note of the design. */
export const NAME_UPGRADED = "You upgraded your username"

// The prize draw shows as the won ticket of the design. The prize is claimed
// by itself, by the app's draw screen or else by the worker after the game
// settles, so the card has no Claim button: a line under the ticket says
// where the claim stands. A winner the chain will not pay, for not being a
// member after the game, gets no ticket, only two lines that say why.
export const PRIZE_DRAW = "Prize draw"
export const YOU_WON = "You won the prize"
export const CLAIMING = "Claiming your prize…"
export const CLAIMED = "Prize claimed."
export const CLAIM_IN_APP = "You can still claim it in Jollity."
export const NOT_ELIGIBLE = "You aren't eligible for the prize draw yet."
export const MEMBERS_ONLY = "Only members can claim prizes."
export const CLAIM_CANCELLED = "The claim didn't go through."
export const CLAIM_FAILED = "This prize can't be claimed right now."

// The missed card draws each sentence as its own line, since the host has no
// text alignment and a wrapped line would sit left in the centred card.
export const MISSED_OR_FAILED = "You missed the game or didn't pass."
export const MISSED_PLAY_N_MORE = (count: number) =>
  `Play ${count} more ${count === 1 ? "game" : "games"} to get your Membership.`
export const MISSED = "You missed the game."
/**
 * The one line a player who missed several games they never saw gets, in place
 * of one card per game. Posted as plain text, since it is no card.
 */
export const MISSED_N_GAMES = (count: number) => `You missed ${count} ${count === 1 ? "game" : "games"}.`
export const PLAYED_NOT_PASSED = "You played but didn't pass."
export const PLAYED_EARNED = (count: number) => `You earned ${count} ${count === 1 ? "collectible" : "collectibles"}.`
export const PLAYED_CLAIM_IN_STASH = (count: number) => `Open your Stash to claim ${count === 1 ? "it" : "them"}.`
export const OPEN_STASH = "Open Stash"

// Where the player stands (@individuality/standing), in the words Humanity
// says it with. A line of two sentences is drawn a sentence a line on the
// centred missed card.
/** Under a missed game, for a member whose next recorded miss suspends them. */
export const AT_RISK_LINE = "Miss the next game and your Membership is suspended."
/** Under a missed game and under the card of a game ahead, for a suspended member. */
export const SUSPENDED_LINE = "Your Membership is suspended."
/** The same two places, for a player the chain archived: no miss is recorded, and a sign-up brings them back. */
export const OUT_OF_GAMES = "You're out of the games. Sign up to play again."
/** Under the card of a game ahead, for an archived player the chain gives no way back on this account: the card offers no sign-up. */
export const CANNOT_REJOIN = "You can't rejoin the games on this account."
/** Under the card of a game ahead, for a member at risk who takes part. */
export const PLAY_THIS_GAME = "Play this game to keep your Membership."
/** The same on the day of the game. */
export const PLAY_TODAY = "Play today to keep your Membership."
/** The same place, for a member at risk who sits the game out by a skip or an opt-out, or left it. */
export const MISSING_SUSPENDS = "Missing this game suspends your Membership."
/**
 * The same place, for a member at risk not in the game the chain runs, whose
 * sign-up has shut: the card shows the game after it. Names the shut game by
 * its start, in the card's own clock (`formatClock`), so it reads the same
 * across midnight.
 */
export const missedGameSuspends = (clock: string) => `You're not in the ${clock} game. Missing it suspends your Membership.`
/** The same place, for a member archived for longer than the chain keeps one. */
export const REMOVABLE = "Anyone can now remove your Membership. Play the next game to keep it."
/** The same place, for an account whose Membership was removed: the card offers it no sign-up, only the way into a game the chain holds it for. */
export const MEMBERSHIP_ENDED = "Your Membership has ended."
