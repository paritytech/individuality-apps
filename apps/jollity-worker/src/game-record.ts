// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * The count of players of the current game, from the `Game.Game` record the
 * SDK reads for it. Apart from chain.ts, with no imports, so Humanity's block,
 * which reads the same record, can hold its reader to this one
 * (apps/humanity-app/tests/features/card/chain/game-player-count.test.ts).
 */

/**
 * How many players a `Game.Game` record says are in the game, or null for a
 * shape it does not know. These are the shapes read on Previewnet (runtime
 * 3_007_000) and paseo-next-v2 (3_006_000):
 *
 *     Registration   { next_player_index }               the sign-ups so far
 *     Shuffle        { step: { type, value: {} } }       none
 *     Reporting      { player_count }                    the players
 *     PlayerProcess  { step: { value: { player_count } } }
 *
 * `Game.GameParticipantCount` is not it: it holds nothing until the game is over.
 */
export function playerCountOf(record: unknown): number | null {
  const state = field(record, "state")
  const value = field(state, "value")
  const count =
    field(state, "type") === "Registration"
      ? field(value, "next_player_index")
      : field(state, "type") === "Reporting"
        ? field(value, "player_count")
        : field(state, "type") === "PlayerProcess"
          ? field(field(field(value, "step"), "value"), "player_count")
          : undefined
  return typeof count === "number" && Number.isInteger(count) && count >= 0 ? count : null
}

function field(value: unknown, key: string): unknown {
  return typeof value === "object" && value !== null ? (value as Record<string, unknown>)[key] : undefined
}

/**
 * The chain the SDK reads the game through, with what it reads of
 * `Game.Game` kept, so the count of players comes with no read of its own.
 *
 * The SDK keeps only the `player_count` of the record's state, so the sign-ups
 * of an open game would take a second read. It reads `Game.Game` through
 * `individuality.query.Game.Game.getValue`, which this wraps; should a
 * release read it otherwise, `record()` stays undefined and the card shows no
 * count (src/game-record-tap.test.ts runs the SDK's own read through it).
 */
export function tapGameRecord<C>(chain: C): { chain: C; record(): unknown } {
  let record: unknown
  const api = field(chain, "individuality")
  if (typeof api !== "object" || api === null) return { chain, record: () => undefined }
  const entry = (game: object) =>
    new Proxy(game, {
      get(target, key) {
        const value: unknown = Reflect.get(target, key)
        if (key !== "getValue" || typeof value !== "function") return value
        return (...args: unknown[]) =>
          Promise.resolve((value as (...args: unknown[]) => unknown).apply(target, args)).then((read) => {
            record = read
            return read
          })
      },
    })
  const individuality = through(api, "query", (query) => through(query, "Game", (pallet) => through(pallet, "Game", entry)))
  return { chain: { ...(chain as object), individuality } as C, record: () => record }
}

/** `target` with `key` handed through `wrap` as it is read. */
function through(target: object, key: string, wrap: (value: object) => object): object {
  return new Proxy(target, {
    get(inner, name) {
      const value: unknown = Reflect.get(inner, name)
      return name === key && typeof value === "object" && value !== null ? wrap(value) : value
    },
  })
}
