// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * The title an item goes by, as Scarcity's Collectibles titles it.
 *
 * A player looks a piece up in Collectibles under the name the collectables
 * screen gave it, so the two must agree. This ports Scarcity's rule
 * (`scarcity-stash`, `src/entities/art/display.ts` `resolveDisplay` and
 * `src/entities/collections/catalogue.ts` `displayInputOf`):
 *
 * 1. the item's own `name`, as written;
 * 2. else its `archetype` slug, humanized ("ice-hockey" is "Ice Hockey");
 * 3. else the collection's name.
 *
 * The item's own name comes first because one archetype can hold several
 * pieces ("actor" holds "Stage Actor" and "Period Drama Actor"), and because a
 * slug cannot carry an acronym ("youtuber" is "YouTuber").
 *
 * `CollectionItem.name` from `@parity/product-sdk-nfts` 0.4 inherits the
 * collection's `name` when the item sets none, so a name equal to the
 * collection's is not the item's own. An archetype that is not a slug is
 * ignored, as Scarcity ignores it.
 */
import type { CollectionItem } from "@parity/product-sdk-nfts"

/** What `itemTitle` reads of an item: its SDK `name` and its attribute bag. */
export type TitledItem = Pick<CollectionItem, "name" | "attributes">

const SLUG = /^[a-z0-9-]{1,64}$/

/** An archetype slug as words: each part between hyphens, capitalised. */
export function humanizeArchetype(slug: string): string {
  return slug
    .split("-")
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ")
}

/** The item's title, or undefined when neither the item nor its collection names it. */
export function itemTitle(item: TitledItem | undefined, collectionName: string | null): string | undefined {
  const own = item?.name === collectionName ? null : item?.name
  if (own) return own
  const archetype = item?.attributes?.archetype
  if (archetype !== undefined && SLUG.test(archetype)) return humanizeArchetype(archetype)
  return collectionName || undefined
}
