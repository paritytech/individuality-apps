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
  until they turn it off on the card (`src/auto-signup.ts`, see below);
- asks the host for its game reminder, and books the player's own
  notifications for a game (`src/host.ts`, `src/index.ts`);
- registers the person for the Daily Dollar draws and posts their news in the
  room (`src/daily-dollar/`), and posts Humanity's membership news
  (`src/membership/`);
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
Humanity open. The rules are the pure `autoSignupDecision` in
`src/auto-signup.ts`; `keepAutoSignup` in `src/index.ts` runs them on every
poll.

The host runs the worker only while the Polkadot app is in the foreground and
suspends it at any point, so every rule below holds when a timer or a decision
is acted on minutes or hours late.

- **The choice** is kept under `jollity.wg.autoSignup` in host storage, read
  once per run of the worker. It turns on by itself the first time the poll
  finds that the player signed up: the chain holds them for the game it runs.
  Games gone by do not count, neither the ones in `jollity.wg.games` nor the
  chain's history, so a player from before this existed starts like a new
  one: they sign up by hand once, and every game after that is signed up for
  them. It is the player's from the first tap on the card on: off
  stays off, a later sign-up by hand included, until they turn it on again.
  A stored choice the worker cannot read counts as off and is never written
  over; an absent one is a new player's.
- **Off lives on this device only.** The choice is in host storage, which
  belongs to this phone's Polkadot app. A storage wipe, a reinstall or a new
  phone leaves no choice, and the player's next sign-up turns it on again,
  the same as for a new player.
- **Writing it**: Turn on and Turn off are two actions (`jollity.auto-signup.on`
  and `.off`), and each does nothing when the choice already says it, so a
  double tap cannot flip it back. A write that fails leaves the choice dirty:
  the next poll writes it again, at most three times per run, and nothing is
  tried while it is dirty or a write is on its way, so an "off" that was never
  saved still signs nothing. A try whose own claim could not be written does
  not run.
- **The card** says "Signed up automatically." on a line of its own for a
  game the worker signed them up for, and under it "Auto sign-up for future
  games is on." with Turn off, or "Auto sign-up is off." with Turn on. That
  foot is on the faces with nothing left to tap (Opening soon, and See you
  soon once the player is in) and under the Register button, below a notice
  unless the notice is one that blocks the sign-up. "Signed up automatically."
  is shown only when the chain confirmed the worker's own transaction (its
  watch settled with success), never for a sign-up a re-read found after a
  refusal or a lost watch, which may be another surface's. Once the worker
  gave up on the game (any stop below) and the choice is on, the Register face
  says "You weren't signed up automatically for this game. Sign up to join."
  in place of the try's own failure notice, from the stop host storage keeps,
  so it holds after a restart.
- **When it acts**: the choice is on, the chain runs a game in registration
  whose window closes more than a minute ahead on the chain clock and whose
  draws take entries, the read says the player is out (`false`, never an
  unread `null`), and no sign-up of the chat, the app or Humanity is on its
  way or has landed. Every other state costs the poll nothing: the chain read
  and the records are the ones it reads anyway for the reminders.
- **Right before the signer, and again right before the send**, it checks,
  from the latest poll's read at no extra cost, that the choice is still on,
  the chain still runs the same game in registration with the window open on
  the chain clock, and the player is not shown registered. Each time it also
  reads the shared registration record and Humanity's record, and signs
  nothing when another surface's sign-up for the game is on its way, landed or
  failed, or when either record got no answer: an unread Humanity record is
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
  or `unsupported`, or the choice holds `hostHeld`. The worker sets `hostHeld`
  when the poll finds the host holding a reminder, when the poll drops a held
  reminder after a game (before the record is rewritten as `dropped`, which no
  longer shows the hold), and from a booking made while the host held one. A
  granted notification permission is no such evidence: the host may still ask
  for the alarm or the calendar inside its reminder call. Without evidence the
  game stops as `would-ask`. It never opens the app, for an unfunded account
  or a host with no signer. A player who turns it off while it runs gets
  nothing signed. A held reminder that answers late sends a sign-up again only
  when the chat's last word on that game is a tap's failure, never for an
  automatic try.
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
- **Never a second signature**: an automatic try never signs again once its
  first send went out: a nonce refusal after the broadcast ends it withdrawn,
  with the sent record kept for every surface. A try that broadcast and was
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
  interrupted journey says `unknown` when the stored choice cannot be read),
  and `chat.register.blocked` and the gate's `chat.reminder.ask` carry
  `source`. The per-session caps of those two counts are now kept per source:
  their keys gained a suffix (`<reason>:tap` or `<reason>:auto`, and
  `<outcome>:tap` or `<outcome>:auto` for an ask of the gate; the poll's own
  asks keep the bare `<outcome>`). A withdrawn automatic journey names why in
  `signup.withdrawn` (`not-wanted`, `game-moved`, `broadcast`,
  `marker-unwritten`, `checks-stale`), and one given up on before its broadcast
  ends `unknown` with `signup.stage` `sign-deadline`. The worker counts
  `chat.autosignup.try` (`try`), `chat.autosignup.end` (`outcome`, `stopped`)
  and `chat.autosignup.choice` (`on`, `by`).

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
