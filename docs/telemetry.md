# Telemetry (Jollity)

Jollity can report errors, journeys, metrics and per-game logs to a [Sentry](https://sentry.io)
project. **Nothing is sent unless the deployer configures their own project.** The code has no
built-in DSN, organisation or project; a build without a DSN makes every telemetry call a no-op.
Humanity has its own switch and its own guide: [`apps/humanity-app/docs/telemetry.md`](../apps/humanity-app/docs/telemetry.md).
The full list of metrics is in [`apps/jollity-app/docs/metrics.md`](../apps/jollity-app/docs/metrics.md).

## Turning it on

All settings are build-time environment variables, read when you run `npm run build` (the app) and
`npm run build:chat` (the chat worker, which reports on its own). On `previewnet` and `paseo` the
worker build reads them from the shell only, not from `apps/jollity-app/.env.local`: a DSN placed
there reaches the app but not the worker, so export it in the shell for both builds.

| Variable | Default | What it does |
| :-- | :-- | :-- |
| `NEXT_PUBLIC_SENTRY_DSN` | empty: off | Your project's DSN. Set it to send anything at all. |
| `NEXT_PUBLIC_SENTRY_DSN_TEST` | empty | A second project's DSN. Pages and workers served from `localhost` or a loopback address report there instead, so development traffic stays out of your production project. A page served from any other origin always uses the production DSN. |
| `NEXT_PUBLIC_SENTRY_TAG` | empty | Adds a `test.tag` to events, metrics and log records, so scripted runs can be filtered out. It does nothing else. |
| `NEXT_PUBLIC_E2E_HARNESS` | empty: off | `1` compiles in the live E2E bots' read-only hook, `window.__jollityHarness` (`lib/telemetry/harness.ts`), which installs only on a page whose test tag is set. The deploy sets it on previewnet only. |
| `NEXT_PUBLIC_TELEMETRY_LOGS` | on | `0` sends game logs as events with an attachment instead of Sentry log items. |
| `NEXT_PUBLIC_APP_VERSION` | `package.json` version | The release is `jollity@<this>`, for the app and the worker alike. |
| `NEXT_PUBLIC_DEBUG_LOGS` | on | The on-device debug log. `0` turns off the log, its hidden sheet (five taps at the top of the screen, or Cmd/Ctrl+D), and with them the log-line breadcrumbs and the game logs below. |

## What is sent

When a DSN is set:

- **Errors and failures**, with the page, the host kind, the game index, and the player's own
  account address and username (the app as Sentry's user, the worker on its events). At most a few
  events of one kind per page session. There is no switch to leave the player's identity out while
  telemetry is on; Humanity has one (`VITE_SENTRY_SEND_IDENTITY`).
- **Journeys** (sign-up, joining a game, the game itself, the payoff) as transactions with their
  timings. A game's `rtc.reconnect` span (a link that dropped after it had connected) always
  ends, with `rtc.outcome` `reconnected` (the link came back), `retired` (the roster dropped the
  peer, as at a round boundary) or `unrecovered` (the mesh closed first). The last two carry
  `away.reason` (`said`, `timeout` or `none`: why the far phone was away) and `rtc.turn_servers`
  (this phone's TURN server count). Both are for filtering only.
  The join and the game say which surface signed the player up for that game
  (`signup.surface`: `humanity`, `app`, `chat`, `none`, or `unreadable` when no record was found
  and a store could not be read) and how the read of Humanity's store went
  (`signup.humanity_read`: `ok`, `refused`, `failed`, `no-answer` or `no-host`).
- **A missing video key.** The video signalling of a game is sealed with the player's own key.
  When it cannot be found, the join and the game say why (`rtc.own_key.cause`: `read-refused`,
  `no-match`, `no-identifier`, or `no-answer` for a read that hung or failed), which kept key matched once it is found
  (`rtc.own_key.source`: `jollity`, `humanity` or `derived`), and `rtc.own_key.recovered` when a
  later try found it. The failure `own-key-missing` goes out once per join, its reason the cause:
  `read-refused` and `no-match` as error events, `no-identifier` as a `failure` count and a log,
  and nothing for `no-answer`. Its context holds how each read went (`own_read`,
  `humanity_read`), the host's words for a refusal (`refusal`), the Humanity product read
  (`humanity_product`) and the sign-up surface above.
- **Metrics**: video link quality per round, frame smoothness and connection funnel steps. A link
  is named by `rtc.pair`, a short hash of the game, the round and the two players' accounts, and a
  peer by `rtc.peer`, its index in the game; neither carries another player's account. Anyone who
  knows a game's roster can recompute a pair id.
- **Debug log lines** as breadcrumbs, and the device's log of each game as **game logs**, sent in
  batches after the game and keyed to the player's account (or a device id before there is one).
  These lines name co-players by account address. Connection candidates are logged without
  addresses or ports, but the line that reports a change of the device's own local address carries
  the player's own private IP addresses.

In the app, anything shaped like a 12-word recovery phrase is redacted from messages, exceptions,
breadcrumbs, extras, tags and span data before it leaves the device
(`apps/jollity-app/lib/debug/scrub.ts`). The worker's own sender does not run that scrub; it masks
only keys named like auth, secret, credential or password. Account addresses are public on chain,
but together with usernames, device and network details they are personal data in many
jurisdictions: as the deployer, you are the controller of what you collect, and your privacy notice
should say so.

## Where it lives

- `apps/jollity-app/lib/telemetry/` — the only importer of `@sentry/react`; `init.ts` starts it.
- `apps/jollity-app/lib/journeys/` — journeys and per-round link metrics.
- `apps/jollity-app/lib/debug/` — the debug log, its scrub, and what it hands to telemetry.
- `apps/jollity-worker/src/telemetry.ts` — the worker's own small sender (no SDK).
