# @individuality/standing

Where a player stands on the People chain, defined once for both products:
the stage of their Membership, their game seat, whether the next miss
suspends them, and what the next-game block shows for it. Each product keeps
its own words, looks and storage. Nothing imports it yet: the products switch
over in later changes.

## Entry points

- `.` (`src/index.ts`), pure, with no I/O:
  - the standing: `playerStanding`, `holdsMembership`, `nextMissSuspends`,
    with the types `ChainStanding`, `ChainSeat`, `StandingBlock`,
    `StandingRules`, `PlayerStanding`, `Stage`, `Seat`, `SittingOutWhy`,
    `ComeBack`, `RemovalDeadline`, `RingStanding`;
  - the next-game block: `nextGame`, `nextGameAt`, `gameMoment`, with
    `GameRead`, `GameMode`, `GameMoment`, `NextGameMoment`, `NextGameRules`,
    `NextGameBlock`, `NextGameAction`, `NextGameNote`, `MustPlay`;
  - the restore: `restoreReadiness`, `restoring`, with `RestoreReadiness`;
  - the constants kept per runtime: `constantsCache`, `constantsFor`,
    `parseConstantsEntry`, with `ConstantsCache`, `ConstantsEntry`,
    `RuntimeSeen`, `StandingConstants`;
  - the block time: `blockTimeBetween`, `blockTimeMeter`, `MIN_BLOCK_SPAN`,
    with `BlockSample`, `BlockTimeMeter`.
- `./chain` (`src/chain/index.ts`): `readChainStanding`, `pinnedBlock`,
  `readMembershipRing`, `readTier`, `readStandingConstants`, `standingRules`,
  `restoreMembershipTx`, with `StandingClient`, `StandingAt`,
  `ChainStandingRead`, `ReadChainStandingOptions`, `StandingTier`. A subpath
  of its own, so a screen that only draws a standing does not bundle the
  reads.

## One read

```ts
import { blockTimeMeter, constantsCache, nextGame, playerStanding } from "@individuality/standing"
import { readChainStanding, readStandingConstants, standingRules } from "@individuality/standing/chain"

const constants = constantsCache(stored)
const meter = blockTimeMeter()

const { standing: chain, tier } = await readChainStanding(client, { account, at: "best" })
meter.sample(chain.at)
const rules = standingRules(tier, await readStandingConstants(client, constants), meter.blockTimeMs())
const standing = playerStanding(chain, rules, choice, Date.now())
const block = nextGame(standing, game, choice, nowSeconds, {
  closeMarginSeconds: 60,
  joinLeadSeconds: 60,
  signUpWhileChoiceUnread: false,
  joinAgainSignsUp: false,
  takePartWithoutChoice: true,
})
```

## Status

The package is `"private": true` and is consumed as TypeScript source from
this npm workspace (its exports point at `src/*.ts`); it is not published to
npm. Peer dependencies: `polkadot-api` and
`@parity/product-sdk-individuality`.

Rules for changing this package, its vocabulary and the SDK-bump checklist:
[`AGENTS.md`](AGENTS.md).

## Testing

From the repository root:

```bash
npm test -w @individuality/standing
npm run typecheck -w @individuality/standing
```

`npm run test:shared` runs the tests of every `individuality-*` package.
