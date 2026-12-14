// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import { people } from "@polkadot-api/descriptors";
import { paseo } from "../../.papi/paseo-descriptors/dist/index.js";
import type { PolkadotClient, TypedApi } from "polkadot-api";

import { envConfig } from "@humanity/shared/config/env.ts";
import { withTimeout } from "@humanity/shared/utils/with-timeout.ts";
import { evictClient, getOrCreateClient } from "./connection.ts";
import { resolveNetwork, type NetworkConfig } from "./networks.ts";
import { discoverHostGenesis } from "./host-genesis.ts";

// The worker build folds this branch before bundling generated metadata.
declare const __WORKER_PASEO__: boolean | undefined;

export type PeopleApi = TypedApi<typeof people> | TypedApi<typeof paseo>;

export interface PeopleClient {
  readonly client: PolkadotClient;
  readonly api: PeopleApi;
  readonly network: NetworkConfig;
  readonly wsUrl: string;
}

/** The message callers match on to tell a People Chain timeout from other failures. */
export const PEOPLE_CHAIN_TIMEOUT_MESSAGE = "People Chain did not respond in time.";

/** How long a caller waits for the People client before the connect is given up on. */
export const PEOPLE_CLIENT_TIMEOUT_MS = 30_000;

/**
 * Both descriptors are generated at install time from the committed SCALE metadata.
 * Rejects after PEOPLE_CLIENT_TIMEOUT_MS so a stuck host bridge cannot hang a caller.
 */
export async function getPeopleClient(): Promise<PeopleClient> {
  // The host names the chains it serves; until it has, the genesis below may be a reset network's old one.
  await discoverHostGenesis();
  const network = resolveNetwork(envConfig.chain.network);
  const wsUrl = envConfig.chain.peopleWsUrl ?? network.peopleChain.wsUrl;
  const genesis = network.peopleChain.genesisHash;
  const client = await withTimeout(
    getOrCreateClient(genesis, wsUrl),
    PEOPLE_CLIENT_TIMEOUT_MS,
    PEOPLE_CHAIN_TIMEOUT_MESSAGE,
    // A hung connect must not stay cached, or every retry waits on it too.
    () => evictClient(genesis),
  );
  const usePaseo = typeof __WORKER_PASEO__ === "undefined" ? network.key === "paseo-next-v2" : __WORKER_PASEO__;
  const api = usePaseo
    ? client.getTypedApi(paseo)
    : client.getTypedApi(people);
  return { client, api, network, wsUrl };
}
