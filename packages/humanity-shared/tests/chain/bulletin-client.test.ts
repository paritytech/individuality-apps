// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import { beforeEach, describe, expect, it, vi } from "vitest";

import { getBulletinApi, hasBulletin } from "@humanity/shared/chain/bulletin-client.ts";
import { NETWORKS } from "@humanity/shared/chain/networks.ts";

const chain = vi.hoisted(() => ({
  hasBulletin: true,
  untypedApi: { query: {} },
  clients: [] as unknown[][],
}));

vi.mock("@humanity/shared/chain/networks.ts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@humanity/shared/chain/networks.ts")>();
  const { bulletin: _bulletin, ...withoutBulletin } = actual.NETWORKS.previewnet;
  return { ...actual, resolveNetwork: () => (chain.hasBulletin ? actual.NETWORKS.previewnet : withoutBulletin) };
});

vi.mock("@humanity/shared/chain/connection.ts", () => ({
  getOrCreateClient: (...args: unknown[]) => {
    chain.clients.push(args);
    return Promise.resolve({ getUnsafeApi: () => chain.untypedApi });
  },
}));

beforeEach(() => {
  chain.hasBulletin = true;
  chain.clients = [];
});

describe("getBulletinApi", () => {
  it("returns the untyped API of the selected network's Bulletin client", async () => {
    expect(await getBulletinApi()).toBe(chain.untypedApi);
    const endpoint = NETWORKS.previewnet.bulletin;
    expect(chain.clients).toEqual([[endpoint.genesisHash, endpoint.wsUrl, { metadataSlot: "per-genesis" }]]);
  });

  it("rejects and creates no client on a network without a Bulletin endpoint", async () => {
    chain.hasBulletin = false;
    await expect(getBulletinApi()).rejects.toThrow("no Bulletin chain");
    expect(chain.clients).toHaveLength(0);
  });
});

describe("hasBulletin", () => {
  it("is whether the selected network has a Bulletin endpoint", () => {
    expect(hasBulletin()).toBe(true);
    chain.hasBulletin = false;
    expect(hasBulletin()).toBe(false);
  });
});
