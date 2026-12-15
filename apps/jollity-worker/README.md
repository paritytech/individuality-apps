# @jollity/worker

Jollity's chat worker: the second executable of the product, which the host
runs beside the app in a long-lived worker context. It owns the product's chat
surface and the work that must happen while the app is closed:

- registers the bot and the room, posts the rules on the first open, then
  keeps one card per game up to date, from the next game through sign-up to
  the results and what is left to collect (`src/card/`, `src/index.ts`);
- signs the player up from the card's Register button, with the prize-draw
  tickets the host signs (`src/signup.ts`, over `@individuality/sign-up`);
- signs a player who signed up before up for every game by itself, until
  they turn it off on the card (`src/auto-signup.ts`, see below);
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

- **The choice** is kept under `jollity.wg.autoSignup` in host storage, read
  once per run of the worker. It turns on by itself the first time the poll
  finds that the player signed up: the chain holds them for the game it runs,
  a game in `jollity.wg.games` had them registered, or the chain names a first
  game for them. It is the player's from the first tap on the card on: off
  stays off, a later sign-up by hand included, until they turn it on again.
- **The card** says it in the foot of the faces with nothing left to tap
  (Opening soon, and See you soon once the player is in): "Auto sign-up is
  on." or "... off." with Turn off or Turn on, and "Signed up automatically."
  for a game the worker signed them up for.
- **When it acts**: the choice is on, the chain runs a game in registration
  whose window closes more than a minute ahead on the chain clock and whose
  draws take entries, the read says the player is out (`false`, never an
  unread `null`), and no sign-up of the chat, the app or Humanity is on its
  way or has landed. Every other state costs the poll nothing: the chain read
  and the records are the ones it reads anyway for the reminders.
- **What it never does**: put a prompt in front of the player. Its reminder
  gate is silent (`remindersInPlace(..., silent)`): it never asks the phone for
  the notifications, and it skips the game where a tap's gate would ask. It
  never opens the app, for an unfunded account or a host with no signer. A
  player who turns it off while it runs gets nothing signed.
- **Tries**: at most three per game, counted in the record before each runs
  (so a restart cannot add more), five minutes and then ten apart. A declined
  signing, a closed window, an unfunded account, no signer, an unowned
  username, an outdated host or a reminder it would have to ask for ends the
  tries for that game.
- **Telemetry**: the `game-signup` journey carries `signup.source` (`tap` or
  `auto`), `chat.register.blocked` carries `source`, and the worker counts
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
