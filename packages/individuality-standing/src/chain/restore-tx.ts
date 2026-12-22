// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * The restore of a suspended Membership: `Score.register(None)`, unsigned.
 * The SDK builds only the key-carrying arm of the call
 * (`registerPersonhoodTx`), so the resume arm is built here, on the SDK's own
 * structural type of the call (`RegisterChain`).
 *
 * It is sent as the first registration is: signed by the game account, the
 * signer wrapped in the SDK's `withScoreParticipant`, so it rides the
 * participant origin; `Pays::No` on success, which gives back the allowance
 * it used. A failed one keeps it spent until it recovers, and the chat
 * worker's sign-up and the report share it, so it is sent only when
 * `restoreReadiness` of the root entry says so, and retried with the first
 * registration's backoff.
 *
 * RE-CHECK ON AN SDK OR RUNTIME BUMP, against individuality-community (at
 * 9a964d1a3d when this was written), pallets/score/src/lib.rs 963-1007:
 *  - the participant must be `Suspended(id)`, and no key may be sent
 *    (`KeyMustNotBeProvided`): `key` stays absent, which encodes `None`;
 *  - the guard is `reached_personhood || score >= PersonhoodThreshold`
 *    (`HasNotReachedPersonhood`);
 *  - the call is still on the participant origin's list
 *    (runtimes/next-people-paseo/src/lib.rs, `OperationAllowedOneTimeExcess`),
 *    and still returns `Pays::No` on success.
 * If the SDK grows a builder for this arm, delete this one and use it.
 */
import type { RegisterChain } from "@parity/product-sdk-individuality"

export function restoreMembershipTx<Tx>(chain: RegisterChain<Tx>): Tx {
  return chain.individuality.tx.Score.register({})
}
