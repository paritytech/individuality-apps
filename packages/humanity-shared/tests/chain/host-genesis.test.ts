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
} from "@humanity/shared/chain/host-genesis.ts";
import { NETWORKS, resolveNetwork } from "@humanity/shared/chain/networks.ts";

const people = `0x${"ec".repeat(32)}` as const;
const assetHub = `0x${"d1".repeat(32)}` as const;
const inHost = () => true;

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
    expect(resolveNetwork("previewnet").peopleChain.genesisHash).toBe(NETWORKS.previewnet.peopleChain.genesisHash);

    await discoverHostGenesis(inHost);

    const network = resolveNetwork("previewnet");
    expect(host.getHostChainInfo).toHaveBeenCalledWith(["People", "AssetHub"]);
    expect(network.peopleChain).toEqual({ ...NETWORKS.previewnet.peopleChain, genesisHash: people });
    expect(network.assetHub).toEqual({ ...NETWORKS.previewnet.assetHub, genesisHash: assetHub });
  });

  it("wins over the build's override, which wins over the table", async () => {
    const built = `0x${"ab".repeat(32)}` as const;
    env.build = { people: built, assetHub: built };
    host.getHostChainInfo.mockResolvedValue({ network: "paseo", chains: { People: people } });

    await discoverHostGenesis(inHost);

    expect(resolveNetwork("previewnet").peopleChain.genesisHash).toBe(people);
    expect(resolveNetwork("previewnet").assetHub.genesisHash).toBe(built);
  });

  it("asks once, however many readers wait on it", async () => {
    host.getHostChainInfo.mockResolvedValue({ network: "paseo", chains: { People: people } });
    await Promise.all([discoverHostGenesis(inHost), discoverHostGenesis(inHost), discoverHostGenesis(inHost)]);
    await discoverHostGenesis(inHost);
    expect(host.getHostChainInfo).toHaveBeenCalledTimes(1);
  });

  it("keeps the table when the host names nothing, and does not ask again", async () => {
    host.getHostChainInfo.mockResolvedValue(null);
    await discoverHostGenesis(inHost);
    await discoverHostGenesis(inHost);
    expect(resolveNetwork("previewnet")).toBe(NETWORKS.previewnet);
    expect(host.getHostChainInfo).toHaveBeenCalledTimes(1);
  });

  it("keeps the table when the host fails or is too slow, and asks again next time", async () => {
    vi.useFakeTimers();
    host.getHostChainInfo.mockReturnValueOnce(new Promise(() => {}));
    const slow = discoverHostGenesis(inHost, 3_000);
    await vi.advanceTimersByTimeAsync(3_000);
    await slow;
    expect(resolveNetwork("previewnet")).toBe(NETWORKS.previewnet);

    host.getHostChainInfo.mockRejectedValueOnce(new Error("bridge closed"));
    await discoverHostGenesis(inHost, 3_000);
    expect(resolveNetwork("previewnet")).toBe(NETWORKS.previewnet);

    host.getHostChainInfo.mockResolvedValueOnce({ network: "paseo", chains: { People: people } });
    await discoverHostGenesis(inHost, 3_000);
    expect(resolveNetwork("previewnet").peopleChain.genesisHash).toBe(people);
    expect(host.getHostChainInfo).toHaveBeenCalledTimes(3);
  });

  it("asks nothing outside a host or on a local network", async () => {
    await discoverHostGenesis(() => false);
    env.network = "local";
    await discoverHostGenesis(inHost);
    expect(host.getHostChainInfo).not.toHaveBeenCalled();
  });
});
