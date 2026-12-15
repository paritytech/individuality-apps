// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Asks the host which People chain and Asset Hub it serves, so Humanity
 * connects to those instead of the genesis hashes built into `networks.ts`.
 *
 * Previewnet restarts from a new genesis on every reset. A host only serves
 * the chains of its own network and refuses any other ("host-declined-chain"),
 * so a build that carries the old hash cannot read the chain at all until it is
 * rebuilt. The host always knows the current chains, so its answer replaces the
 * table's for every reader (`resolveNetwork`): the connection, the personhood
 * rings, the signed name link and the cache keys all follow it. Jollity has
 * done the same from the start (`apps/jollity-app/lib/engine.ts`).
 *
 * The app awaits this before its first render and the worker before it starts,
 * and the People and Asset Hub clients await it before connecting, so nothing
 * reads a genesis before the host has answered. A host that answers nothing
 * (outside a container, an older host, or no answer in time) leaves the table
 * in force, as before.
 */

import { envConfig } from "@humanity/shared/config/env.ts";
import { loggerFor } from "@humanity/shared/logging/logger.ts";

import { getHostChainInfo, isInsideContainerSync } from "./host-api.ts";
import { DEFAULT_NETWORK, NETWORKS, parseNetworkKey, setHostGenesis } from "./networks.ts";

/** How long a boot waits for the host's answer before it goes on with the table. */
export const HOST_GENESIS_TIMEOUT_MS = 3_000;

const logger = loggerFor("chain", "host-genesis");

type Hash = `0x${string}`;

let asked: Promise<void> | undefined;

/**
 * Asks the host once and records its answer for `resolveNetwork`. Resolves
 * when the answer is recorded or there is none; it never rejects. An answer
 * that did not come in time is not kept, so the next caller asks again.
 */
export function discoverHostGenesis(
  inHost: () => boolean = isInsideContainerSync,
  timeoutMs: number = HOST_GENESIS_TIMEOUT_MS,
): Promise<void> {
  // A local network names its own chains, and outside a host there is no one to ask.
  if (parseNetworkKey(envConfig.chain.network) === "local" || !inHost()) return Promise.resolve();
  asked ??= ask(timeoutMs).then((answered) => {
    if (!answered) asked = undefined;
  });
  return asked;
}

/** Whether the host gave an answer, empty or not, to keep. */
async function ask(timeoutMs: number): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timedOut = new Promise<"timeout">((resolve) => {
    timer = setTimeout(() => resolve("timeout"), timeoutMs);
  });
  try {
    const discovery = await Promise.race([getHostChainInfo(["People", "AssetHub"]), timedOut]);
    if (discovery === "timeout") {
      logger.warn("the host named no chains in {timeoutMs} ms; the built-in genesis stays", { timeoutMs });
      return false;
    }
    const people = (discovery?.chains.People as Hash | undefined) ?? null;
    const assetHub = (discovery?.chains.AssetHub as Hash | undefined) ?? null;
    setHostGenesis({ people, assetHub });
    noteDrift(people, assetHub);
    return true;
  } catch (error) {
    logger.warn("the host's chain discovery failed; the built-in genesis stays: {error}", { error });
    return false;
  } finally {
    clearTimeout(timer);
  }
}

/** Says when the host serves other chains than the table names: the network was reset since this build. */
function noteDrift(people: Hash | null, assetHub: Hash | null): void {
  const key = parseNetworkKey(envConfig.chain.network.trim() || DEFAULT_NETWORK);
  const table = key == null || key === "local" ? undefined : NETWORKS[key];
  if (table == null) return;
  const moved = [
    people != null && people !== table.peopleChain.genesisHash ? "People" : null,
    assetHub != null && assetHub !== table.assetHub.genesisHash ? "Asset Hub" : null,
  ].filter((chain) => chain != null);
  if (moved.length > 0) {
    logger.info("the host serves a newer {chains} than this build's table; following the host", {
      chains: moved.join(" and "),
      people,
      assetHub,
    });
  }
}

/** Forgets the host's answer. Tests only. */
export function resetHostGenesisForTests(): void {
  asked = undefined;
  setHostGenesis(undefined);
}
