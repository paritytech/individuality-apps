# @individuality/standing

Where a player stands on the People chain, defined once for Humanity and
Jollity, so neither works it out on its own. Two layers, both pure, and the
chain side beside them:

- **`playerStanding(chain, rules, choice, nowMs)`** (`standing.ts`): the
  standing. Its header holds the machine: every stage, seat and transition,
  what triggers each and who submits it. Read it before changing a rule.
- **`nextGame(standing, game, choice, nowSeconds, rules)`** (`next-game.ts`):
  what the next-game block shows for that standing, as decisions and no words.
- **`restoreReadiness(standing, game, nowSeconds)`** (`restore.ts`): whether a
  suspended Membership is restored now, as data the product acts on.
  `nowSeconds` is the timestamp of the block the standing was read at, never
  the device clock.
- **`/chain`**: `readChainStanding` (the score row, the seat, the ring, the
  block's time and the tier, all at one block), `readMembershipRing`,
  `readTier`, `readStandingConstants`, and `restoreMembershipTx`.

## Vocabulary

Use these words, in code and in each product's copy, and no others for the
same thing ("paused" is not one of them).

| Word | Means |
| :-- | :-- |
| **stage** | Where the Membership is: `new`, `candidate`, `finishing` (step `register`, then `ring`), `member`, `suspended` (restore `ready` or `play`), `removed`. `unknown` while the chain is unread. |
| **seat** | Where the game seat is: `playing`, `sitting-out` (opted out, skipping, unregistered, or no choice on record), `out` (archived: no misses recorded), `removable` (archived past the kickout delay). `none` and `unread` beside them. |
| **at risk** | A flag on a member: the next recorded miss suspends them. A projection of one miss, under the tier in force. |
| **choice** | The player's word on the weekly games, `Participation` of `@individuality/shared-records`. It moves the seat between playing and sitting out, and nothing else. |
| **tier** | `Score.PersonhoodThreshold` and `Score.AbsenceGraceRatio` as stored at the row's block. |
| **rules** | The tier, the constant `Game.NonPlayingKickoutTime`, and the measured block time. |
| **restore** | `Score.register(None)`, which makes a suspended member a member again. |
| **removed** | The Membership is gone for good on this account: a member or suspended member kicked out or offboarded. |

Suspended is about the Membership only; archived (out, removable) is about
the seat, and happens to candidates and members alike. A member can be out
and still a member.

## What it owns

- The stage, the seat and the at-risk flag, from one chain read and the choice.
- Which game the block is about, the player's status with it, the one button
  and what it does, the tone, the line under it (`note`, a key), the game an
  at-risk member must play, the running game they can now only miss
  (`shut`, with the note `missed-game-suspends`), which opt-out line shows
  (`optOut`, a key), and whether missing the game suspends. A surface that holds the moment of its
  game already hands it in (`nextGameAt`).
- The guard of the restore, the one rule a surface says "Restoring" by
  (`restoring`), and its transaction.
- The reads behind all of it, at one block, and the policy of the two things
  kept between reads: the constants per `spec_version`
  (`constants-cache.ts`) and the block time (`block-time.ts`).

## What stays per product

- **Words, looks and layout.** Nothing here returns a sentence, a colour or a
  date string. A product switches on the stage and the seat exhaustively, so
  a new value fails to compile.
- **Storage.** `constantsCache` holds one entry in memory; a product that
  wants it across a cold start stores `snapshot()` itself. The removed record
  is `@individuality/shared-records`' (`removedStore`): Humanity writes it,
  Jollity reads it and hands the answer in as `ChainStanding.removedOnRecord`.
- **Reads only a product can make.** The host's own ring key (Humanity hands
  `ring: { key }` to `readChainStanding`; the chat worker walks from the
  row), the SDK's seat path (`readGameSeat`, handed in as
  `ChainStanding.seatPath`), the game (`GameRead`, mapped from each
  product's own current-game read), and a row under a personal alias.
- **Signing.** The chat worker's automatic sign-up keeps its own rule and its
  own window; `nextGame` only shows. Sending the restore, its backoff and its
  record are Humanity's. A choice of `new` or `unknown` never reads as taking
  part here, and must never sign there.
- **Devicehood**, which splits stage `new` for Humanity's card alone.

## Never a number of its own

Every threshold comes from the chain, per network. With the rules unread, or
the grace ratio still (0, 0), the stage and seat are still derived and every
count, verdict and date is null: a product then says it without a number,
and never guesses one.

## SDK-bump checklist

The SDK holds the People chain's game code, and this package imports it
(`missesInWindow`, `derivePersonhoodState` for the candidate's games,
`readyToRegister`, `decodeAbsenceGracePolicy`, `toPersonhoodParticipant`,
`toPlayerRegistrationState`, `ringCollectionId`, the `RegisterChain` type).
What it ports from the runtime, because the SDK does not export it, is
listed here. On every `@parity/product-sdk-individuality` bump, and on every
People runtime upgrade, hold each against individuality-community (the lines
are as of `9a964d1a3d`), and delete the port if the SDK now exports it:

| Port | File | Runtime |
| :-- | :-- | :-- |
| The next-miss projection: the history shifted by one missed game, then `misses > allowed_misses` | `src/misses.ts` | `pallets/score/src/lib.rs` 1296-1315, `pallets/score/src/types.rs` 47-60 |
| The kickout guard: `now > archived_since + NonPlayingKickoutTime`, and `Unkickable` for an alias seat | `src/standing.ts` (`removalDeadline`) | `pallets/game/src/lib.rs` 1448-1472, `pallets/game/src/types.rs` 318-322 |
| The restore guard: `Suspended(id)` and `reached_personhood \|\| score >= PersonhoodThreshold` | `src/standing.ts` (`restoreOf`), `src/restore.ts` | `pallets/score/src/lib.rs` 963-1007 |
| The restore transaction: `Score.register` with no key | `src/chain/restore-tx.ts` | the same, and the participant origin's fee-free list in `runtimes/next-people-paseo/src/lib.rs` |
| Ring coverage: `RingKeysStatus.included > ring_position` | `src/chain/ring.ts` | `pallets/members/src/lib.rs` |
| The shapes read through the unsafe API: `Game.ArchivedPlayers`, `Members.Members`, `Score.AbsenceGraceRatio`, the constants `Game.NonPlayingKickoutTime` and `System.Version` | `src/chain/*.ts`, `@individuality/people-chain` `rows.ts` | the runtime metadata of each live network |

`src/misses.test.ts` holds the projection to the SDK's Caution for every
history and every window, so a change in the SDK's rule fails there first.

Rules, as for every `packages/individuality-*` package (root `AGENTS.md`,
"Shared packages"):

- **No product's package.** Nothing here imports `@jollity/*` or `@humanity/*`:
  the products depend on these packages, never the reverse.
- **Framework-free and host-free.** No React, and no call into the host SDK
  (its types at most). What only a product can reach comes in as arguments,
  and the product keeps its own words.
- **A named surface.** `index.ts` names what it exports, never `export *`:
  a helper only this package uses stays out of it.
- **Peers, not copies.** papi and the Parity SDKs are peer dependencies, so
  a product hands in its own instance; only pure libraries are dependencies.
- **Every importer's checks.** CI (`.github/workflows/ci.yml`) runs both
  products' checks on every pull request. Before you push, run the tests of
  every product that imports the package (`npm test` for Jollity,
  `npm run humanity:test` for Humanity).
