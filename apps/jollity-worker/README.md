# @jollity/worker

Jollity's chat worker: the second executable of the product, which the host
runs beside the app in a long-lived worker context. It owns the product's chat
surface and the work that must happen while the app is closed:

- registers the bot and the room, posts the rules on the first open, then
  keeps one card per game up to date, from the next game through sign-up to
  the results and what is left to collect (`src/card/`, `src/index.ts`);
- signs the player up from the card's Register button, with the prize-draw
  tickets the host signs (`src/signup.ts`, over `@individuality/sign-up`);
- signs a player up for every game by itself once they signed up for one,
  until they opt out on the Humanity card (`src/auto-signup.ts`, see below);
- asks the host for its game reminder, and books the player's own
  notifications for a game (`src/host.ts`, `src/index.ts`);
- registers the person for the Daily Dollar draws and posts their news in the
  room (`src/daily-dollar/`), and posts the Membership news, one line per
  change of where the player stands (`src/membership/`, see below);
- keeps a TURN pass in host storage around a game the player is registered
  for, so the app can open its mesh at once;
- migrates the state it keeps in host storage, once per device
  (`src/migrations/`);
- sends its own telemetry to Sentry when a DSN is built in (`src/telemetry.ts`).

The worker navigates to the app by product name, not by path, because some
hosts drop the path; that is why every build must state the name it is
deployed under. Where a host draws less than the card design assumes, the
worker says so in plain text instead of faking it.

## The weekly sign-up

Once a player has signed up for a game of their own accord, the poll signs
them up for every game after it, with no tap and with neither Jollity nor
Humanity open, until they opt out in Humanity, or for one game they skip
there. The rules are the pure
`autoSignupDecision` in `src/auto-signup.ts`; `keepAutoSignup` in
`src/index.ts` runs them on every poll.

The host runs the worker only while the Polkadot app is in the foreground and
suspends it at any point, so every rule below holds when a timer or a decision
is acted on minutes or hours late.

### Where the player stands

Whether the player takes part is one pure state machine both products derive
what they show from: `participation()` in `@individuality/shared-records`
(`packages/shared-records/src/participation.ts`, with its table test). It
reads two records and the chain:

- **Jollity's** `jollity.participation`, which this worker keeps: when the
  player last took part from Jollity (`tookPartAt`), the tries for the running
  game, and `hostHeld`. Written only by this worker.
- **Humanity's** `humanity.participation`, which only Humanity writes: the
  player's last word, `out`, `in`, or `skip` with the index of the game sat
  out, and when. The worker reads it with `readProductJSON`.
- **The chain**: the index of the game it runs, and whether the player is on
  its list.

The newest act wins; an opt-out or a skip and a take-part stamped the same
millisecond is the opt-out or the skip. A skip holds while the chain runs the
skipped game or an earlier one, or while there is no read; once the chain runs
a later game it is over and the player takes part, with no write. Every act is stamped after the newest one either record holds
(`actAt`), so a clock set back never leaves a new act behind an old one.

| Standing | From | Chat card | Auto sign-up | Reminders |
| :-- | :-- | :-- | :-- | :-- |
| New | no act in either record | as before, no line | no | as the chain says |
| Taking part | the newest act is a take-part | "Opt out of Polkadot membership" under the card, one quiet centred line that is all link | yes | as the chain says |
| Opted out | the newest act is Humanity's opt-out, not on the list | the card of a player who never signed up, its button I'll join again | no | none |
| Opted out, still on the list | as above, the chain holds them | as Opted out; I'll join again signs nothing | no | none |
| Skipping | the newest act is Humanity's skip of this game or a later one, not on the list | "Skipping this game" with its dash at the foot, Play after all, and the opt-out line under the card | no | none |
| Skipping, still on the list | as above, the chain holds them | as Skipping | no | none |
| Unknown | Jollity's record unread or unreadable, or Humanity's when Jollity saw them take part | as New | no | held as they are: nothing booked, and nothing cancelled but the alarm of a game called off or over |

What changes the standing:

- **New to taking part**: the chain holds the player for the game it runs and
  no try of the worker's for that game may have gone out (`tookPartSeen`).
  The worker records `tookPartAt`. Its own sign-ups never count, so an
  automatic sign-up never changes the standing. Nor does anything while
  Humanity's record is unread: the sign-up may be one the player made in
  Humanity before opting out there, and recording it would stamp a take-part
  newer than that opt-out. A read the host refused is no record, not unread,
  so on such a host the player still turns the weekly sign-up on.
- **Taking part to opted out or skipping**: the opt-out line under the card opens the
  Humanity card at its weekly games
  (`polkadotapp://pocket/open?product=…&card=humanity&open=games`) and writes
  nothing; Humanity asks, and records the opt-out or the skip.
- **Skipping to taking part, by itself**: the chain runs a game after the
  skipped one. The worker signs that game up as for any player who takes part.
- **Opted out or skipping to taking part**: Humanity's I'll join again or its own
  Register (it records `in`); the chat's I'll be there, once its sign-up goes out;
  I'll join again (to a player the chain still holds) or Play after all on the
  card, which sign nothing; or a
  sign-up from the app for a game the poll saw them off the list of; or a
  sign-up of the app's or Humanity's for the game the chain runs, newer than
  the opt-out, whose shared registration record is still live (on its way,
  or landed within its lifetime). That record also finds the sign-up for a
  worker that never saw them off the list (it just started, or the read in
  between got no answer). For a player who opted out or skips the game each
  poll reads the two registration records for it.

**Reading Humanity's record** costs one read on the worker's first poll, then
one a minute for a player either record has a word of, none for a new one. A
game card drawn reads it again when the last read is over five seconds old,
and asks for a poll at once when it changed, so a player back from Humanity
sees the card follow at once; a poll asked for while one runs is dropped,
and the next 15 s poll catches up. For three minutes after the chat's line
sent the player to Humanity, every poll reads it, so the card they come back
to follows within a poll. An automatic try reads it afresh after
counting itself, before the signer and before the send. So an opt-out goes unnoticed for at most
a minute and a poll while the chat is open elsewhere, five seconds on the game
card, and never by a try. A read the host refused (`ProductStorageRefused`) is
no record. A read with no answer keeps the last known record. A record that
does not parse is unknown and the worker never writes it (it cannot write
Humanity's storage at all). A Jollity record this build cannot parse is
unknown for the run, and nothing writes over it. A Jollity record that parses
keeps the fields this build does not know, so its next write leaves a newer
build's word in place.

**Reminders follow the standing.** Opting out, or skipping the running game,
cancels the host's reminder of it (`cancelNextGame`, counted as
`chat.reminder.cancel` with `why: opted-out` for both) and every notification
of the worker's booked for it, and none is booked while the player is out or
skips it: the opening of sign-up, the closing
notices and the start notices. Taking part again books them as the chain says.
A sign-up of the player's own for the game is the one exception: the tap of
the chat's Register while its sign-up is on its way, or a sign-up of the
app's or Humanity's newer than the opt-out whose record is live. The alarm
its gate asked for stands, and the sign-up takes part again once it lands. A
player who takes part never has a reminder cancelled for it. An unknown
standing books nothing and makes no cancel that depends on the standing:
only the host's alarm of a game the chain called off or finished is
cancelled, as for every player.

### The automatic sign-up

- **The record** is read once per run of the worker. A read that fails goes
  again on the next poll, for three reads in all, then after a wait that
  doubles from a minute up to fifteen, so a host with no storage costs few
  reads and a read that failed for a while still gets the standing back. Games gone by do not
  count, so a player from before this existed starts like a new one: they sign
  up by hand once, and every game after that is signed up for them. A record
  of the old `jollity.wg.autoSignup` is not read.
- **It lives on this device only.** Jollity's record is in this phone's host
  storage. A storage wipe, a reinstall or a new phone leaves none, and the
  player's next sign-up records them taking part again, unless Humanity's
  record says they opted out after it.
- **Writing it**: a write that fails leaves the record dirty: the next poll
  writes it again, at most three times per run, and nothing is tried while it
  is dirty or a write is on its way. A try whose own claim could not be
  written does not run. I'll join again and Play after all do nothing once the
  player takes part, so a double tap writes once.
- **The card** never says how the player got on a game: one the worker
  signed them up for looks the same as one they signed up for by hand. The
  player's words are the game, Membership, opting out and skipping, never the
  sign-up the worker runs. A player who takes part reads "You're going" from
  the moment the game opens, before the worker's sign-up has landed, and a
  failure of a try the worker will make again is not shown. In the last
  minute of the window (`AUTO_SIGNUP_CLOSE_MARGIN_MS`) the worker starts no
  try, so a player it has not signed up by then gets I'll be there, as one
  does once the worker gave up on the game (any stop below), from the stop
  host storage keeps, so it holds after a restart. The opt-out line sits
  under every card of a game ahead of a player who takes part or skips.
- **When it acts**: the player takes part, the chain runs a game in registration
  whose window closes more than a minute ahead on the chain clock and whose
  draws take entries, the read says the player is out (`false`, never an
  unread `null`), and no sign-up of the chat, the app or Humanity is on its
  way or has landed. Every other state costs the poll nothing: the chain read
  and the records are the ones it reads anyway for the reminders.
- **Right before the signer, and again right before the send**, it checks,
  from the latest poll's read at no extra cost, that the player still takes part,
  the chain still runs the same game in registration with the window open on
  the chain clock, and the player is not shown registered. Each time it also
  reads the shared registration record, Humanity's record of its sign-up and
  Humanity's record of the player's choice, and signs nothing when the player
  opted out, when another surface's sign-up for the game is on its way, landed
  or failed, or when any of them got no answer: an unread Humanity record is
  not evidence that Humanity has nothing on its way. A read of Humanity's
  storage the host refused counts as no record, since a host that grants no
  such read refuses every time and would otherwise sign nobody up; the chain
  still refuses a second sign-up of one game. Before the send it reads
  its own stored try as well, which must still be the open one this run
  counted: the host may have started another run while this one was frozen.
  The read and the clock are checked after the reads, since a frozen worker
  resumes with time gone by. The seat the SDK read must name the same game
  and be open: the sign-up call takes no game index and goes to whichever game
  the chain runs. These reads happen only inside a try.
- **What it never does**: put a prompt in front of the player. Its reminder
  gate is silent (`remindersInPlace(..., silent)`): it never asks the phone
  for the notifications, and it asks the host for the game reminder only on
  evidence that doing so prompts nothing: the last reminder record is `held`
  or `unsupported`, or the record holds `hostHeld`. The worker sets `hostHeld`
  when the poll finds the host holding a reminder, when the poll drops a held
  reminder after a game (before the record is rewritten as `dropped`, which no
  longer shows the hold), and from a booking made while the host held one. A
  granted notification permission is no such evidence: the host may still ask
  for the alarm or the calendar inside its reminder call. Without evidence the
  game stops as `would-ask`. It never opens the app, for an unfunded account
  or a host with no signer. A player whose opt-out the read right before the
  send finds gets nothing signed. One who opts out after that read is too
  late for the try: the sign-up goes out and, since the chain cannot take it
  back, they are opted out and still on the list. A held reminder that
  answers late sends a sign-up again only when the chat's last word on that
  game is a tap's failure, never for an automatic try.
- **Tries**: at most three per game, counted in the record and marked open
  before each runs, five minutes and then ten apart. A try that ended before
  anything was signed (the sign-up was busy, a recovery failed) gives its try
  back. Only a real refusal ends the tries for that game: a declined signing,
  a closed window, an unfunded account, no signer, an unowned username, an
  outdated host, or a reminder it would have to ask for, or that the host
  refused or denied. Anything else is a counted retry, a try withdrawn by the
  checks above included.
- **A try cut short**: right before its first submit the try stores a marker
  (`sending`) and waits for storage to take it; if it does not, nothing is
  sent. If the marker's write took longer than a minute (the worker was
  frozen in it), the checks are stale and nothing is sent either. A run that
  finds a try left open that it is not running gives the try back when the
  marker is not there, since nothing was signed, and the usual rules run again
  after its wait (at most three times a game, then it counts). With the marker
  it stops the game as `unconfirmed`. A try of this run that is thawed rather
  than restarted goes on, and runs every check above before it signs.
- **Never a second signature**: an automatic try never signs again while its
  first send may still land: a nonce refusal after the broadcast ends it
  withdrawn, with the sent record kept for every surface. One refusal says the
  first cannot land, and the try sends once more: a Stale nonce with a seat
  read that answers "not in", since another transaction of the account took
  the nonce. That was seen on a phone: the prize claim the worker sends as a
  game settles went out with the sign-up and took its nonce. So the two also
  wait for each other: no automatic sign-up starts while a claim is on its
  way, and no automatic claim while a sign-up is. A try that broadcast and was
  never confirmed (the watch ran out, the pool refused it after the
  broadcast), or a try cut short after its marker, stops the game as
  `unconfirmed`. So does a submit that was not on the wire three minutes after
  it started: that is a host call that died, since an automatic signing
  prompts nothing; it is aborted, which keeps it off the wire, and the worker's
  sign-up is free again for the player's tap. The transaction is mortal, but
  over a count of blocks a suspended phone cannot time (papi's default era, 32
  blocks and at most 4096, about 6.8 hours), so the worker does not try that
  game again at all. Every step of a try has a deadline, so a host call that
  died never leaves the worker's sign-up busy for good.
- **Telemetry**: the `game-signup` journey, `signup-failed`, `draw-skipped`
  and `chat.signup.resend` carry `signup.source` (`tap` or `auto`; an
  interrupted journey says `unknown` when the stored record cannot be read),
  and `chat.register.blocked` and the gate's `chat.reminder.ask` carry
  `source`. The per-session caps of those two counts are now kept per source:
  their keys gained a suffix (`<reason>:tap` or `<reason>:auto`, and
  `<outcome>:tap` or `<outcome>:auto` for an ask of the gate; the poll's own
  asks keep the bare `<outcome>`). A withdrawn automatic journey names why in
  `signup.withdrawn` (`not-wanted`, `game-moved`, `broadcast`,
  `marker-unwritten`, `checks-stale`), and one given up on before its broadcast
  ends `unknown` with `signup.stage` `sign-deadline`. The worker counts
  `chat.autosignup.try` (`try`) and `chat.autosignup.end` (`outcome`,
  `stopped`), and for the standing `chat.participation.took_part` (`by`:
  `sign-up-seen`, `tap-sign-up`, `take-part-again`),
  `chat.participation.opt_out_tap` and `chat.participation.read_failed`.

## The player's standing on the chain

Where a player stands on the People chain is `@individuality/standing`'s to
say, once for this worker and for Humanity: the **stage** of the Membership
(new, candidate, finishing, member, suspended, removed), the game **seat**
(playing, sitting out, out of the games, removable) and the **at-risk** flag.
The worker decides none of it. It reads, words and remembers:

- **The read** (`readPlayerStanding` in `src/chain.ts`): the package's
  `readChainStanding` at one best block, with the ring walked from the
  personal id on the score row (the worker holds no key of the person). A key
  counts as in the ring only under a root that covers it, so a new member's
  name, and a restored member's, wait for it. The constant
  `Game.NonPlayingKickoutTime` is kept in memory per `spec_version`. The read
  also gives the SDK's own, narrower member rule, which `memberBefore` and
  the results card still go by. Once a minute, as before. For a seat that is
  out of the games the worker also reads the SDK's seat path, as the sign-up
  does (`seatPathOf` in `src/index.ts`), and hands it in as
  `ChainStanding.seatPath`: an account the SDK rules out is told it cannot
  rejoin, and offered no sign-up, as in Humanity.
- **The card of a game ahead** takes what it shows from the package's
  `nextGame` (`aheadBlock` in `src/card/game-slot.ts`): where the player
  stands with the game, the one button and what a tap on it does, which
  opt-out line sits beneath (of Polkadot membership, or of the weekly games
  for a player with no Membership to lose), and the line under it, as a key
  the card words. The slot still says which moment of its game a card is at,
  and hands it over as one; what a tap does is unchanged. `nextGame` signs nothing; the
  automatic sign-up keeps its own rule.
- **The card of a missed game** stores what the chain held
  (`StoredOutcome.standing`) with the tier in force at that block
  (`StoredOutcome.tier`), and derives its line from the two when it is drawn:
  a past card never moves with a later read. An outcome stored by an older
  build has none, and says only that the game was missed.
- **The news** (`src/membership/chat.ts`): at risk, out of the games,
  removable, suspended, restore ready (open Humanity for a seated member,
  sign up first for one without a seat), restored, removed, and a candidate
  back at the start, beside the congratulation and the username claim. One
  fold (`foldMembership`) takes a read and returns the record and the lines
  owed. Each is said once per episode, remembered in
  `jollity.membership.chat:<address>` (version 2; a version 1 record keeps
  all it announced and nothing else). The first look on a chain is a quiet
  baseline about what it finds already so, except that a suspended member,
  and a member who is out of the games or removable, is told once. Nothing
  is said about the player's own skip or opt-out.
- **Removed**: the chain cannot tell the worker, since a removed member has
  no score row and reads as a new player. Humanity's record
  (`humanity.removed`, per genesis, read with `readProductJSON`) says so, and
  so does the worker's own record once it saw the game recognise the player
  on that chain and finds the row gone. Either goes into the read as
  `removedOnRecord`. A chain that started over under the same genesis (a
  block below the oldest the record saw) is read as another chain. A removed
  account gets its one line, and its cards offer no sign-up; while it still
  takes part they keep Start playing for a game the chain holds it for, and
  the opt-out line, so the automatic sign-up can be stopped.

`npm run standing:preview -w @jollity/worker` prints every card and line for
every situation, with no chain (`src/testing/standing-preview.ts`).

## The card of a game ahead

From the moment the chain lists the next game until it is on, its card is
one face (`aheadCard` in `src/card/game-card.ts`):

- **On top**, NEXT GAME and the game's number: the index of the game the
  chain runs, or that index plus one for the game after it
  (`gameNumber` in `src/index.ts`). With no index read the number is left
  out and its place kept.
- **The calendar leaf**: a band in the primary text colour with the month and
  the year, over two halves on one baseline, the weekday over the day and
  Starts at over the time (`formatGameLeaf`). On the game's day the left half
  reads Today, under the weekday and the day.
- **The foot**, at the left how many are in, "558 going", or "558 playing"
  once the game is on (from the join, a minute ahead of the start); at the
  right where the player stands: "You're going", "Live now" or "Skipping this
  game", nothing for one who never signed up or opted out.
- **The button**, where the standing has one: I'll be there, I'll join again,
  Play after all or Start playing. No countdown: the pill of the host is it.

The chat card draws no fonts, weights, icons or animation, and its text is
Latin-1: the check before "You're going" is a small dot in the primary text
colour, the dot of "Live now" is red and does not pulse, and the dash of a
skip is a short bar. Humanity draws the same face with the check, the pulse
and a rolling count.

**The count** is read from the game record the poll already reads, never from
`Game.GameParticipantCount`: `playerCountOf` in `src/game-record.ts` takes
`Registration.next_player_index`, `Reporting.player_count` and
`PlayerProcess.step.value.player_count`; the shuffle and any shape it does not
know give none. A read with no count keeps the last count of the same game
(`keepCount`), so the foot never blinks out mid-shuffle, and the card never
waits for one. The count changes only with a poll, and the card is drawn
again only when its tree changed, so a new count redraws it once and nothing
redraws more often than before.

## Entry points

The bundle entry is `src/index.ts`. The package also exports `./card`
(`src/card/index.ts`), the card trees and copy, which the app imports so the
two surfaces word things the same way.

## Build

From the repository root:

```bash
NEXT_PUBLIC_NETWORK_NAME=paseo PRODUCT_DOTNS=my-game.paseo npm run build:chat
```

- `PRODUCT_DOTNS` is required: the DotNS name the build will be deployed to,
  the same one passed to bulletin-deploy. `PRODUCT_DOTNS=local` builds a
  worker that will never be deployed.
- `NEXT_PUBLIC_NETWORK_NAME` is required (`paseo`, `previewnet` or `local`).
- For a hosted network the build reads the shell only. It loads the app's
  `apps/jollity-app/.env*` files only when they select `local` and the shell
  does not set a network (`scripts/build-config.mjs`). Pass
  `NEXT_PUBLIC_SENTRY_DSN` and the network overrides
  (`NEXT_PUBLIC_DEVICE_UNIQUENESS_BACKEND_URL`,
  `NEXT_PUBLIC_SIGNUP_ACCOUNT_INDEX` and others listed in `scripts/build.mjs`)
  in the shell too.

The build writes `dist/index.js` (esbuild, ASCII output, since the host reads
worker code as Latin-1) and copies the card pictures it names from
`apps/jollity-app/public` into `dist/chat-intro` and `dist/chat-card`.

## How it ships

`deploy/bulletin-deploy.config.ts` declares `dist/` as the product's worker
executable (`entrypoint: "index.js"`, `includes: { chat: true }`), which is
what makes the host register the chat extension. Before it publishes, the
config checks that the bundle was built for the name being deployed
(`DEPLOY_DOMAIN`); `SKIP_WORKER_NAME_CHECK=1` skips that check. See
[`docs/deploying.md`](../../docs/deploying.md).

## Testing

From the repository root:

```bash
npm run test:chat
npm run typecheck -w @jollity/worker
```

`src/hostStack.test.ts` pins the host wire (the `@parity/truapi` codec version
and schema) that the app and the worker share.
