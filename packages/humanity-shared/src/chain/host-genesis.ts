// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Works out which People chain and Asset Hub genesis the host serves, so
 * Humanity keeps reading through a network reset without a new build.
 *
 * Previewnet restarts from a new genesis every few weeks, and a host refuses
 * any chain it does not serve ("host-declined-chain"), so a wrong hash means
 * no chain at all. No single source is current after a reset: the table in
 * `networks.ts` and a build's `VITE_*_GENESIS_HASH` lag until someone edits
 * them, and the host's own chain discovery can lag too. The Android host
 * answers discovery from a stack descriptor packed into the app at build time,
 * while the chains it serves follow the network.
 *
 * So each chain's genesis is chosen by `servedGenesis`
 * (`@individuality/people-chain`). The candidates are the host's discovery
 * answer, then the build's override, then the table, and the first one the
 * host says it serves (`isChainSupported`) wins. When it serves none, the
 * network's public endpoint is asked for its genesis, and that is kept if the
 * host serves it. Humanity and Jollity are privileged products, which the host
 * lets reach the network without asking the person; a PR preview is not, and
 * shows a permission prompt for that last step.
 *
 * The choice replaces the table's hash for every reader (`resolveNetwork`):
 * the connection, the personhood rings, the signed name link and the cache
 * keys. The app awaits this before its first render and the worker before it
 * starts, and the People and Asset Hub clients await it before connecting.
 * Outside a host, or with no answer in time, the table stays, as before.
 */

import { readLiveGenesis, servedGenesis, type Genesis, type ServedGenesis } from "@individuality/people-chain";

import { envConfig } from "@humanity/shared/config/env.ts";
import { loggerFor } from "@humanity/shared/logging/logger.ts";

import { getHostChainInfo, isChainSupported, isInsideContainerSync } from "./host-api.ts";
import { DEFAULT_NETWORK, NETWORKS, parseNetworkKey, setHostGenesis, type NetworkConfig } from "./networks.ts";

/** How long a boot waits for the host's discovery answer before it goes on without it. */
export const HOST_GENESIS_TIMEOUT_MS = 3_000;
/**
 * How long the last resort waits for the network's public endpoint. Only a
 * host that serves none of the candidates gets here; for a PR preview this
 * includes the person answering the permission prompt.
 */
export const LIVE_GENESIS_TIMEOUT_MS = 8_000;

const logger = loggerFor("chain", "host-genesis");

/** How the worker or the app asks the host and the network; tests replace them. */
export interface GenesisSources {
  readonly inHost: () => boolean;
  readonly discover: typeof getHostChainInfo;
  readonly serves: (genesis: Genesis) => Promise<boolean | null>;
  readonly live: (url: string) => Promise<Genesis | null>;
  readonly timeoutMs: number;
}

// The host calls are read when asked, not when this module loads.
const hostSources: GenesisSources = {
  inHost: () => isInsideContainerSync(),
  discover: (chains) => getHostChainInfo(chains),
  serves: async (genesis) => {
    const answer = await within(isChainSupported(genesis), HOST_GENESIS_TIMEOUT_MS);
    return answer === "timeout" || !answer.ok ? null : answer.value;
  },
  live: (url) => readLiveGenesis(url, LIVE_GENESIS_TIMEOUT_MS),
  timeoutMs: HOST_GENESIS_TIMEOUT_MS,
};

let asked: Promise<void> | undefined;

/**
 * Works out the served genesis once and records it for `resolveNetwork`.
 * Resolves when it is recorded or there is nothing to record; never rejects.
 * When the host's discovery did not answer in time the table stays and
 * nothing is kept, so the next caller tries again.
 */
export function discoverHostGenesis(sources: GenesisSources = hostSources): Promise<void> {
  const table = hostedTable();
  // A local network names its own chains, and outside a host there is no one to ask.
  if (table == null || !sources.inHost()) return Promise.resolve();
  asked ??= resolve(table, sources).then((settled) => {
    if (!settled) asked = undefined;
  });
  return asked;
}

/** Whether the outcome is settled enough to keep. */
async function resolve(table: NetworkConfig, sources: GenesisSources): Promise<boolean> {
  const discovery = await discover(sources);
  // A host that does not answer discovery is not asked anything else; the table stays.
  if (!discovery.settled) return false;
  const build = envConfig.chain.genesisOverride;
  const [people, assetHub] = await Promise.all([
    servedGenesis({
      candidates: [discovery.people, build.people, table.peopleChain.genesisHash],
      serves: sources.serves,
      live: () => sources.live(envConfig.chain.peopleWsUrl ?? table.peopleChain.wsUrl),
    }),
    servedGenesis({
      candidates: [discovery.assetHub, build.assetHub, table.assetHub.genesisHash],
      serves: sources.serves,
      live: () => sources.live(table.assetHub.wsUrl),
    }),
  ]);
  setHostGenesis({ people: people.genesis, assetHub: assetHub.genesis });
  note("People", people, discovery.people, table.peopleChain.genesisHash);
  note("Asset Hub", assetHub, discovery.assetHub, table.assetHub.genesisHash);
  return true;
}

interface Discovery {
  readonly people: Genesis | null;
  readonly assetHub: Genesis | null;
  /** False when the host did not answer in time or the call failed. */
  readonly settled: boolean;
}

async function discover(sources: GenesisSources): Promise<Discovery> {
  try {
    const answer = await within(sources.discover(["People", "AssetHub"]), sources.timeoutMs);
    if (answer === "timeout") {
      logger.warn("the host named no chains in {timeoutMs} ms", { timeoutMs: sources.timeoutMs });
      return { people: null, assetHub: null, settled: false };
    }
    return {
      people: (answer?.chains.People as Genesis | undefined) ?? null,
      assetHub: (answer?.chains.AssetHub as Genesis | undefined) ?? null,
      settled: true,
    };
  } catch (error) {
    logger.warn("the host's chain discovery failed: {error}", { error });
    return { people: null, assetHub: null, settled: false };
  }
}

/** The promise's value, or "timeout" if it has none within `ms`. */
async function within<T>(promise: Promise<T>, ms: number): Promise<T | "timeout"> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timedOut = new Promise<"timeout">((done) => {
    timer = setTimeout(() => done("timeout"), ms);
  });
  try {
    return await Promise.race([promise, timedOut]);
  } finally {
    clearTimeout(timer);
  }
}

/** One line per chain whose genesis is not the table's, or that the host could not confirm. */
function note(chain: string, outcome: ServedGenesis, discovered: Genesis | null, table: Genesis): void {
  if (outcome.via === "served" && outcome.genesis === table && (discovered == null || discovered === table)) return;
  const fields = { chain, genesis: outcome.genesis, via: outcome.via, discovered, table };
  if (outcome.via === "none") {
    logger.warn("the host serves none of the {chain} genesis hashes Humanity knows, nor the network's own", fields);
  } else if (discovered != null && discovered !== outcome.genesis) {
    logger.warn("the host's chain discovery names a {chain} genesis it does not serve; using another", fields);
  } else {
    logger.info("{chain} genesis chosen ({via}), not the table's", fields);
  }
}

/** The hosted network this build is for, or null for a local one. */
function hostedTable(): NetworkConfig | null {
  const key = parseNetworkKey(envConfig.chain.network.trim() || DEFAULT_NETWORK);
  return key == null || key === "local" ? null : NETWORKS[key];
}

/** Forgets the outcome. Tests only. */
export function resetHostGenesisForTests(): void {
  asked = undefined;
  setHostGenesis(undefined);
}
