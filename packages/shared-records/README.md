# @individuality/shared-records

The records Jollity and Humanity share: the ones one product keeps in its host
storage for the other to read through a `trustedProducts` storage grant. Both
products import each record's shape, storage key and lifetimes from here, so
neither mirrors the other. The package depends on neither product and on no
host SDK; each product hands the store its own storage handle.

## Entry points

`.` (`src/index.ts`):

- `game-registration.ts`: the game registration record a surface writes while
  a sign-up is on its way, so another surface does not start a second one.
  `GAME_REGISTRATION_KEY`, its lifetimes (`REGISTERING_TTL_MS`, `SENT_TTL_MS`,
  `ENDED_TTL_MS`, `REGISTRATION_WATCH_MS`, `MAX_CLOCK_SKEW_MS`),
  `registrationInFlight`, `liveGameRegistration`, `latestGameRegistration`,
  and the types `GameRegistration`, `RegistrationPhase`,
  `RegistrationSurface`.
- `game-registration-store.ts`: `gameRegistrationStore`, `decodeStoredJSON`,
  with `GameRegistrationStore` and `JSONStorage`.
- `game-timing.ts`: `TURN_SECONDS`, `ROUND_GAP_SECONDS`, `playEndsSeconds`,
  `registrationOpensSeconds`, with `GameClock` and `ScheduledWindow`.
- `communication-key.ts`: the stored communication key
  (`COMMUNICATION_KEY_KEY`, `COMMUNICATION_KEY_VERSION`,
  `parseCommunicationKey`, `matchCommunicationKey`, `communicationKeyStore`,
  `toHex`, `fromHex`).
- `participation.ts`: where a player stands with the weekly games (new,
  taking part, opted out, skipping one game, each of those two with the chain
  still holding them for the game, unknown), derived from Jollity's record
  (`JOLLITY_PARTICIPATION_KEY`), Humanity's (`HUMANITY_PARTICIPATION_KEY`: out,
  in, or skip with the game's index) and the chain (the index of the game it
  runs, and whether it holds the player), and what each state does:
  `participation`, `participationEffects`, `sittingOut`, `actAt`,
  `humanityAct`, `parseJollityParticipation`, `parseHumanityParticipation`. A
  skip holds while the chain runs the skipped game or an earlier one, and ends
  with no write once it runs a later one. A choice this build does not know
  does not parse, so it is unknown and signs nothing. Its header holds
  the state table and the transitions; both products show and do what it
  says, and neither works the standing out on its own.

- `removed.ts`: Humanity's record that the player's Membership on a network
  was removed (a member kicked out or offboarded), which Jollity's chat worker
  cannot see on the chain and reads here. One entry per People genesis hash,
  naming the game account, under `HUMANITY_REMOVED_KEY`; Humanity clears it
  when it sees a score row with a recognition again. `removedStore`,
  `removedRecordFor`, `parseRemovedRecords`, `rowClearsRemoved`, with
  `RemovedRecord`, `RemovedRecords`, `RemovedScope` and `RemovedStore`.

## Used by

`apps/jollity-app`, `apps/jollity-worker`, `apps/humanity-app` and
`@individuality/sign-up`.

## Status

The package is `"private": true` and is consumed as TypeScript source from
this npm workspace (its main entry is `src/index.ts`); it is not published to
npm. It has no dependencies. It has no typecheck script of its own; the
consumers' typechecks compile it through their imports.

## Testing

From the repository root:

```bash
npm run test:shared-records
```

A change here affects both products: run `npm test` and
`npm run humanity:test` as well.
