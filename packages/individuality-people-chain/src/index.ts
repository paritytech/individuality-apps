// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * The People chain, as every shared package that reads or submits speaks it:
 * the client a surface connects (./client.ts), what a transaction is signed
 * with and comes back as (./types.ts), settling one at the best block and
 * naming a refusal (./submit.ts), the words of a host's failure
 * (./host-failure.ts), and which genesis of a chain to ask the host for when
 * a network may have been reset (./served-genesis.ts).
 */
export type { PeopleApi, PeopleClient } from "./client"
export type { DispatchResult, PeopleSigner } from "./types"
export { abortError, dispatchErrorName, isNonceRefusal, isTrackingStopped, submitToBestBlock, toDispatchResult, type TxEvent } from "./submit"
export {
  chainVerdict,
  classifyHostFailure,
  HOST_FAILURE_CLASSES,
  walkTags,
  type ChainVerdict,
  type HostFailureClass,
} from "./host-failure"
export { readLiveGenesis, servedGenesis, type Genesis, type ServedGenesis, type ServedGenesisSources } from "./served-genesis"
