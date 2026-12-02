# Weekly registration checks

The default Humanity tests cover the first-game signing boundary, two returning players opening their cards, the ticket after promotion, and Jollity reading each player's communication key. Run `npm run humanity:test` at the root.

The first-game Product Lab feature uses the Humanity A1 fork session and the cross-app funding steps. It needs the restored Product Lab support tree (`lab/shared`, the Humanity scenario adapter and Product Lab 0.7.0). On a checkout with that support and a prepared Paseo copy, run:

```sh
HUMANITY_SCENARIOS_SETUP=fast PRODUCT_LAB_FORK_BUNDLE=keep \
  node_modules/.bin/product-lab test --own-lab --config apps/humanity-app/lab.weekly-registration.config.ts
```

Set `PRODUCT_LAB_CACHE_DIR` to the prepared Engine's absolute cache directory. The feature observes synthetic test accounts on the owned fork. It checks the real card in two tabs, counts the signer's log, and scans finalized extrinsics until registration closes.

On the merged feature branch the shared lab lives in a separate commit. With the cache prepared, run `LAB_REPO="$PWD" PRODUCT_LAB_CACHE_DIR=/absolute/path/to/cache LAB_RUN_DIR=/absolute/new/private-directory apps/humanity-app/scripts/lab/qualify-weekly-registration.sh` from the repository root. The helper stages its pinned support tree and serves the installed local checkout.

The weekly registration fork workflow uses the pinned support checkout and one fresh Paseo copy for manual dispatch and same-repository pull requests that change the registration flow. The existing Humanity CI job also checks the captured score and missing-ticket regression and runs a real two-browser video exchange on loopback. Run the camera control with `node lab/cross-app/scripts/weekly-peer-video.mjs` and set `CHROME_PATH` to use an installed Chrome. It checks reciprocal decoded video independently of Jollity's score.

The other two features replay observations of a completed game. They run with the published Product Lab package and require no chain, host credentials or camera:

```sh
WEEKLY_GAME_CAPTURE="$PWD/lab/cross-app/fixtures/game-365-366.json" \
  node_modules/.bin/product-lab test --own-lab --config lab/cross-app/weekly-game-evidence.config.ts
```

The JSON carries `version: 1`, `played: { game, players }` and `renewal: { scan, players }`. The player and scan types are in `weekly-game-results.ts`. Use one pseudonym per player throughout. The capture must identify the other player's video for each direction, the Humanity origin of each registration, finalized scores and attendance, the full registration window, signer requests from all observed tabs, and events scoped to each individual extrinsic. Game 365 passes the peer-and-score check. Game 366 passes only when the ticket check rejects player B’s successful renewal for its missing draw entry. A replay result describes the build that produced its recording.

## Two games on one fork

The two-game feature provisions two independent named players on one owned People and Asset Hub fork. Both tap Register in Humanity for the first game. Their cards unload after registration and keep their host storage. The players use the game clients for the round. The observer requires one finalized report from each, a vote for the other player, positive scores and the first game’s attendance index. The second game uses the same accounts and the fork’s prize-game setup. Its step reopens each card once, scans through registration close and checks each ticket’s draw ID at the sign-up’s finalized block and extrinsic index.

With a prepared Engine cache, an installed candidate checkout and its Jollity static build, run from the repository root:

```sh
LAB_REPO="$PWD" LAB_RUN_DIR=/absolute/new/run \
LAB_JOLLITY_BUILD=/absolute/path/to/jollity/out \
PRODUCT_LAB_CACHE_DIR=/absolute/path/to/prepared/cache \
WEEKLY_ATTENDED_RUN=1 apps/humanity-app/scripts/lab/qualify-weekly-registration.sh two-games
```

The attended setting opens the game windows with physical media devices. The players provide their own game verdicts. Without this setting the same command can diagnose registration and media using the lab’s headless browsers. A completed receipt for each game is required for a pass.

The two-game workflow is selected at 02:17 UTC nightly and on manual dispatch. Set the repository variable `HUMANITY_ATTENDED_LAB_RUNNER` to a runner label with an interactive desktop, cameras and two available players. GitHub marks the job skipped when the variable is unset. The first-game workflow uses its own runner and path filter.
