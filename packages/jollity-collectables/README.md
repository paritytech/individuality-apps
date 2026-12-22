# @jollity/collectables

The collectables of a Jollity player: which claims the player holds, minted or
not, the item each one would mint in every collection it can be claimed from,
the item's rarity, and the verified art. The app draws this on its collectables screen and the
chat worker on the results card, so both read it from one place and never
disagree. Nothing here imports React or a host; the caller passes how art is
read.

## Entry points

`.` (`src/index.ts`, which re-exports every module):

- `collectables.ts`: `readCollectables`, `readCollectablesPinned`, `CollectablesReadError`, and the types
  `CollectablesView`, `CollectablesItem`, `CollectablesChoice`, `CollectablesRarity`, `CollectablesLog`,
  `ScarcityChain`, `ReadCollectablesOptions`. Reads go through
  `@parity/product-sdk-nfts`, pinned to one Asset Hub block.
- `picks.ts`: the collection picked for each claim, under Jollity's key and
  the Stash's, whose picks win (`JOLLITY_PICKS_KEY`, `STASH_PICKS_KEY`,
  `parseCollectablesPicks`, `collectionFor`, `defaultCollectionFor`, `indexFor`,
  `collectablesValue`, `normalizeCreditHash`, `storedJSON`).
- `with-picks.ts`: `withPicks`, `canChangePick` (false for a minted claim and
  for one the Stash picked).
- `names.ts`: `itemTitle`, `humanizeArchetype`, `TitledItem`: an item's
  title as Scarcity's Collectibles gives it (its own name, else its
  archetype, else its collection's name).
- `rarity.ts`: `DEFAULT_RARITIES`, `parseRarities`, `rarityName`,
  `compareRarities`, `effectiveRarities`, `rarerThanCommonest`, `Tier`.
- `manifest.ts`: `manifestPicture`, `ManifestAsset`.

## Used by

`apps/jollity-app` and `apps/jollity-worker`.

## Status

The package is `"private": true` and is consumed as TypeScript source from
this npm workspace (its main entry is `src/index.ts`); it is not published to
npm. It depends on `@jollity/protocol` and `@parity/product-sdk-nfts`. It has
no typecheck script of its own; the app's and the worker's typechecks compile
it through their imports.

## Testing

From the repository root:

```bash
npm run test:collectables
```

The root `npm test` does not include these tests; run the command above
separately.
