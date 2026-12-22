// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Leaving the game the chain runs: `Game.unregister()`, unsigned, with no
 * arguments. The SDK builds no such call, and the products' typed
 * descriptors may predate it, so it is built on the unsafe API's shape.
 *
 * It is sent as the restore is: signed by the game account, the signer
 * wrapped in the SDK's `withScoreParticipant`, so it rides the participant
 * origin's fee-free allowance. It is final for that game: the chain takes no
 * second sign-up for it (`UnregisteredFromGame`), the game still counts as a
 * miss, and the draw entries and the tenure claim stay. A product sends it
 * when the player skips or opts out while the chain holds them for a game
 * whose sign-up is still open.
 *
 * RE-CHECK ON AN SDK OR RUNTIME BUMP, against individuality-community (at
 * 9a964d1a3d when this was written), pallets/game/src/lib.rs 1937-1977: the
 * game must be in `Registration`, the caller registered; and the call is
 * still on the participant origin's fee-free list
 * (runtimes/next-people-paseo/src/lib.rs, `OperationAllowedOneTimeExcess`).
 * If the SDK grows a builder for it, delete this one and use it.
 */

/** What the builder needs of an API: `tx.Game.unregister()`, as papi's unsafe API has it. */
export interface UnregisterApi<Tx> {
  tx: { Game: { unregister(): Tx } }
}

export function unregisterTx<Tx>(api: UnregisterApi<Tx>): Tx {
  return api.tx.Game.unregister()
}
