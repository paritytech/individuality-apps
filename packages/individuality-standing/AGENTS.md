# @individuality/standing

Where a player stands on the People chain, defined once for Humanity and
Jollity, so neither works it out on its own. Two layers, both pure, and the
chain side beside them:

- **`playerStanding(chain, rules, choice, nowMs)`** (`standing.ts`): the
  standing. Its header holds the machine: every stage, seat and transition,
  what triggers each and who submits it. Read it before changing a rule.
- **`nextGame(standing, game, choice, nowSeconds, rules)`** (`next-game.ts`):
  what the next-game block shows for that standing, as decisions and no words.
- **`restoreReadiness(standing, signUpOnItsWay)`** (`restore.ts`): whether a
  suspended Membership is restored now, as data the product acts on: as soon
  as no sign-up of any surface is on its way.
- **`missCost(standing, chain, rules)`** (`miss-cost.ts`): what one more
  recorded miss costs, as numbers: a member's misses left before the one
  that suspends, a candidate's or a suspended member's games before and
  after it.
- **`standingEffects(standing, choice)`** (`effects.ts`): what the choice
  does where the player stands (the automatic sign-up and the reminders): a
  removed Membership takes no part.
- **`/chain`**: `readChainStanding` (the score row, the seat, the ring, the
  block's time and the tier, all at one block), `readMembershipRing`,
  `readTier`, `readStandingConstants`, `restoreMembershipTx` and
  `unregisterTx` (`Game.unregister`).

## Vocabulary

Use these words, in code and in each product's copy, and no others for the
same thing ("paused" is not one of them).

| Word | Means |
| :-- | :-- |
| **stage** | Where the Membership is: `new`, `candidate`, `finishing` (step `register`, then `ring`), `member`, `suspended` (restore `ready` or `play`), `removed`. `unknown` while the chain is unread. |
| **seat** | Where the game seat is: `playing`, `sitting-out` (opted out, skipping, unregistered, or the choice unread; a seat with no choice on record takes part), `out` (archived: no misses recorded), `removable` (archived past the kickout delay). `none` and `unread` beside them. |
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
  (`restoring`), and its transaction; the transaction that leaves a game.
- What one more miss costs, in numbers (`missCost`), and what the choice
  does where the player stands (`standingEffects`).
- The reads behind all of it, at one block, and the policy of the two things
  kept between reads: the constants per `spec_version`
  (`constants-cache.ts`) and the block time (`block-time.ts`).

**Going, optimistically.** A player who takes part reads going from the moment the
block names the game (before its window opens, while it is open, once the
chain holds them), with the opt-out line under it, before the worker's
sign-up has landed: no sign-up concepts for a player the automatic sign-up
covers (the owner's call of 22 Dec). The sign-up button comes back only
at a real failure: the worker gave up on the game, or the last minute
before its window closes with the chain still not holding them. A skip or
an opt-out acts at once: recorded, and `Game.unregister` where the chain
already holds them; otherwise the worker never signs.

**Join, for a brand-new account.** An account at stage `new` with no
choice on record and no seat gets one action, read `join`, whenever the
block names a game: `take-part` before the window opens, `sign-up` while it
is open. A product decides where it is offered (the owner's call of 22
Dec): the Jollity chat draws Join the weekly game, and its tap records
taking part, signing up at once in an open window; Humanity offers no join
and points a newcomer to the chat instead.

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
  own window; `nextGame` only shows. Sending the restore, its backoff, its
  record and its mark (`HUMANITY_RESTORE_KEY` of
  `@individuality/shared-records`) are Humanity's, and so is sending
  `Game.unregister` at a skip or an opt-out. A choice of `unknown` never
  reads as taking part here, and must never sign there; a seat in
  `Game.Players` with no choice on record (`new`) takes part (the
  participation machine's `seated`), a parked seat never by itself, and the
  worker reads the seat afresh before it signs by it.
- **Devicehood**, which splits stage `new` for Humanity's card alone.

## The account's transactions, in order

The game account signs every transaction below on the participant origin,
whose allowance has no headroom: a transaction is valid only while the
account's usage is back at zero, it spends its weight and length, and the
usage recovers over a relay block or two (`OperationAllowedOneTimeExcess`
and `ACCOUNT_PARTICIPANT_RECOVERY`, individuality-community
`runtimes/next-people-paseo/src/lib.rs`; `pallets/origin-restriction/src/lib.rs`
32-37). A call that succeeds with `Pays::No` gives back what it spent; one
that fails, or that pays (`Game.unregister`), keeps it spent until it
recovers. Where two could meet, the higher one goes first and the lower one
waits:

1. **The in-game report** (`Game.report`, Jollity's app). Never starved:
   the app sends it again every 1.5 s while the report window is open
   (`apps/jollity-app/lib/report-outbox.ts`), so nothing below it needs a
   guard against it.
2. **The restore** (`Score.register(None)`, Humanity, `restore.ts`). Sent
   as soon as it passes, a sign-up window open or not; it waits only while a
   sign-up of any surface is on its way, and marks itself on its way for
   the chat worker (`HUMANITY_RESTORE_KEY`).
3. **The first Membership claim** (`Score.register(key)`, Humanity).
4. **The sign-up** (`Game.sign_up_*`, the chat worker or a tap). The
   worker's automatic one holds while the restore's mark is open, and a few
   blocks after it: a sign-up refused for the allowance (`Payment`) is
   refused for good by the retry policy of `@individuality/sign-up`.
5. **Leaving a game** (`Game.unregister`, Humanity, at the tap of a skip or
   an opt-out). The player is there to try again. It pays, so Humanity holds
   the account's submission lock a little after it went out, and its own
   restore, claim and sign-up wait behind it
   (`apps/humanity-app/src/features/card/chain/leave-game.ts`).

## Never a number of its own

Every threshold comes from the chain, per network. With the rules unread, or
only partly read, the stage and seat are still derived and every
count, verdict and date that needs the missing part is null: a product then
says it without a number, and never guesses one. A grace ratio of (0, 0) is
read, not missing: the pallet allows no absence then
(`pallets/score/src/lib.rs` 532-536, 1296-1315), so every member is at risk
and has no miss left.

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
| No restore while parked: a suspended member on an archived seat reads restore "play", since a seat is parked only at score 0, the suspension clears `reached_personhood`, and `PersonhoodThreshold` is above 0 | `src/standing.ts` (`parked`) | `pallets/game/src/lib.rs` 3140-3160, `pallets/score/src/lib.rs` 1343-1347, the threshold schedule in `pallets/score/src/lib.rs` 111-150 |
| One more recorded miss: the absence streak grows by one (or starts at one), the score loses it (saturating, not for an externally recognised row), the history shifts in an absent game; then the SDK's games count before and after; a member's misses stepped one at a time until the one that suspends or the one that leaves the score at 0 and parks the seat | `src/miss-cost.ts` (`afterOneMiss`, `memberCost`) | `pallets/score/src/lib.rs` 1281-1293, `pallets/score/src/types.rs` 47-50, 95-104, `pallets/game/src/lib.rs` 3133-3160 |
| Leaving a game: `Game.unregister` with no arguments, only in `Registration` and while registered, on the participant origin's list, paying its fee (no `Pays::No`) | `src/chain/unregister-tx.ts` | `pallets/game/src/lib.rs` 1937-1977, `OperationAllowedOneTimeExcess` in `runtimes/next-people-paseo/src/lib.rs` |
| The restore transaction: `Score.register` with no key | `src/chain/restore-tx.ts` | the same, `Pays::No` on success, and the participant origin's list in `runtimes/next-people-paseo/src/lib.rs` |
| Ring coverage: `RingKeysStatus.included > ring_position` | `src/chain/ring.ts` | `pallets/members/src/lib.rs` |
| The shapes read through the unsafe API: `Game.ArchivedPlayers`, `Members.Members`, `Score.AbsenceGraceRatio`, the constants `Game.NonPlayingKickoutTime` and `System.Version` | `src/chain/*.ts`, `@individuality/people-chain` `rows.ts` | the runtime metadata of each live network |

`src/misses.test.ts` holds the projection to the SDK's Caution for every
history and every window, so a change in the SDK's rule fails there first;
`src/miss-cost.test.ts` holds the one-miss step to one written from the
pallet's lines.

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
