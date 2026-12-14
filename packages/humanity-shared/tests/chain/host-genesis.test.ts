// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const host = vi.hoisted(() => ({
  getHostChainInfo: vi.fn<(ids: readonly string[]) => Promise<unknown>>(),
}));
const env = vi.hoisted(() => ({
  network: "previewnet",
  build: { people: null as `0x${string}` | null, assetHub: null as `0x${string}` | null },
}));

vi.mock("@humanity/shared/chain/host-api.ts", () => ({
  getHostChainInfo: host.getHostChainInfo,
  isChainSupported: vi.fn(),
  isInsideContainerSync: () => true,
}));
vi.mock("@humanity/shared/logging/logger.ts", () => ({
  loggerFor: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }),
}));
vi.mock("@humanity/shared/config/env.ts", () => ({
  envConfig: {
    chain: {
      get network() {
        return env.network;
      },
      peopleWsUrl: null,
      localNetwork: {},
      get genesisOverride() {
        return env.build;
      },
    },
  },
}));

import {
  discoverHostGenesis,
  resetHostGenesisForTests,
  type GenesisSources,
} from "@humanity/shared/chain/host-genesis.ts";
import { NETWORKS, resolveNetwork } from "@humanity/shared/chain/networks.ts";

type Genesis = `0x${string}`;

const people: Genesis = `0x${"ec".repeat(32)}`;
const assetHub: Genesis = `0x${"d1".repeat(32)}`;
const stalePeople: Genesis = `0x${"7f".repeat(32)}`;
const staleAssetHub: Genesis = `0x${"41".repeat(32)}`;
const table = NETWORKS.previewnet;

/** The host serves `served`; `live` maps an endpoint to the genesis it reports. */
function sources(served: readonly Genesis[] | null, live: Record<string, Genesis> = {}): GenesisSources & {
  readonly serves: ReturnType<typeof vi.fn>;
  readonly live: ReturnType<typeof vi.fn>;
} {
  return {
    inHost: () => true,
    discover: host.getHostChainInfo as unknown as GenesisSources["discover"],
    serves: vi.fn(async (genesis: Genesis) => (served == null ? null : served.includes(genesis))),
    live: vi.fn(async (url: string) => live[url] ?? null),
    timeoutMs: 3_000,
  };
}

beforeEach(() => {
  resetHostGenesisForTests();
  host.getHostChainInfo.mockReset();
  env.network = "previewnet";
  env.build = { people: null, assetHub: null };
});

afterEach(() => vi.useRealTimers());

describe("the genesis the host serves", () => {
  it("replaces the table's after a reset, for every reader of the network", async () => {
    host.getHostChainInfo.mockResolvedValue({ network: "paseo", chains: { People: people, AssetHub: assetHub } });
    expect(resolveNetwork("previewnet")).toBe(table);

    await discoverHostGenesis(sources([people, assetHub]));

    const network = resolveNetwork("previewnet");
    expect(host.getHostChainInfo).toHaveBeenCalledWith(["People", "AssetHub"]);
    expect(network.peopleChain).toEqual({ ...table.peopleChain, genesisHash: people });
    expect(network.assetHub).toEqual({ ...table.assetHub, genesisHash: assetHub });
  });

  it("passes over a discovery answer the host will not connect to, for the build's or the table's", async () => {
    // The Android host answers discovery from a stack packed into the app, which lags a reset.
    host.getHostChainInfo.mockResolvedValue({
      network: "paseo",
      chains: { People: stalePeople, AssetHub: staleAssetHub },
    });
    env.build = { people, assetHub: null };

    await discoverHostGenesis(sources([people, table.assetHub.genesisHash]));

    expect(resolveNetwork("previewnet").peopleChain.genesisHash).toBe(people);
    expect(resolveNetwork("previewnet").assetHub.genesisHash).toBe(table.assetHub.genesisHash);
  });

  it("asks the network itself when the host serves none of the hashes it knows", async () => {
    host.getHostChainInfo.mockResolvedValue({
      network: "paseo",
      chains: { People: stalePeople, AssetHub: staleAssetHub },
    });
    const from = sources([people, assetHub], {
      [table.peopleChain.wsUrl]: people,
      [table.assetHub.wsUrl]: assetHub,
    });

    await discoverHostGenesis(from);

    expect(from.live).toHaveBeenCalledWith(table.peopleChain.wsUrl);
    expect(from.live).toHaveBeenCalledWith(table.assetHub.wsUrl);
    expect(resolveNetwork("previewnet").peopleChain.genesisHash).toBe(people);
    expect(resolveNetwork("previewnet").assetHub.genesisHash).toBe(assetHub);
  });

  it("keeps the discovery answer when the host cannot say what it serves", async () => {
    host.getHostChainInfo.mockResolvedValue({ network: "paseo", chains: { People: people } });
    env.build = { people: null, assetHub: assetHub };

    await discoverHostGenesis(sources(null));

    expect(resolveNetwork("previewnet").peopleChain.genesisHash).toBe(people);
    expect(resolveNetwork("previewnet").assetHub.genesisHash).toBe(assetHub);
  });

  it("asks once, however many readers wait on it", async () => {
    host.getHostChainInfo.mockResolvedValue({ network: "paseo", chains: { People: people } });
    const from = sources([people]);
    await Promise.all([discoverHostGenesis(from), discoverHostGenesis(from), discoverHostGenesis(from)]);
    await discoverHostGenesis(from);
    expect(host.getHostChainInfo).toHaveBeenCalledTimes(1);
  });

  it("keeps the table when the host names nothing and serves it, and does not ask again", async () => {
    host.getHostChainInfo.mockResolvedValue(null);
    const from = sources([table.peopleChain.genesisHash, table.assetHub.genesisHash]);
    await discoverHostGenesis(from);
    await discoverHostGenesis(from);
    expect(resolveNetwork("previewnet")).toBe(table);
    expect(host.getHostChainInfo).toHaveBeenCalledTimes(1);
    expect(from.live).not.toHaveBeenCalled();
  });

  it("keeps the table when the host fails or is too slow, and asks again next time", async () => {
    vi.useFakeTimers();
    const from = sources([people]);
    host.getHostChainInfo.mockReturnValueOnce(new Promise(() => {}));
    const slow = discoverHostGenesis(from);
    await vi.advanceTimersByTimeAsync(3_000);
    await slow;
    expect(resolveNetwork("previewnet")).toBe(table);

    host.getHostChainInfo.mockRejectedValueOnce(new Error("bridge closed"));
    await discoverHostGenesis(from);
    expect(resolveNetwork("previewnet")).toBe(table);
    expect(from.serves).not.toHaveBeenCalled();

    host.getHostChainInfo.mockResolvedValueOnce({ network: "paseo", chains: { People: people } });
    await discoverHostGenesis(from);
    expect(resolveNetwork("previewnet").peopleChain.genesisHash).toBe(people);
    expect(host.getHostChainInfo).toHaveBeenCalledTimes(3);
  });

  it("asks nothing outside a host or on a local network", async () => {
    await discoverHostGenesis({ ...sources([]), inHost: () => false });
    env.network = "local";
    await discoverHostGenesis(sources([]));
    expect(host.getHostChainInfo).not.toHaveBeenCalled();
  });
});
