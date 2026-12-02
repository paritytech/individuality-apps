// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import { beforeEach, describe, expect, it, vi } from "vitest";
import { linkName, type NameLink } from "@individuality/name-link";
import { previewnet_individuality } from "@parity/product-sdk-descriptors/previewnet-individuality";
import { paseo_individuality } from "@parity/product-sdk-descriptors/paseo-individuality";

import { NETWORKS, resolveNetwork } from "@humanity/shared/chain/networks.ts";
import type { NetworkConfig } from "@humanity/shared/chain/networks.ts";
import { resolveGameAccount } from "@humanity/shared/identity/game-account.ts";
import { resolveHumanityUserId } from "@humanity/shared/identity/humanity-user-id.ts";
import { AccountId } from "polkadot-api";
import { hasLinkedSeatName, linkSeatName } from "@features/card/chain/seat-name-link.ts";

const state = vi.hoisted(() => ({
  lookup: vi.fn(),
  owner: vi.fn(),
  network: null as NetworkConfig | null,
  sign: vi.fn(async () => ({
    accountId: `0x${"01".repeat(32)}`,
    signature: new Uint8Array(64),
  })),
}));

vi.mock("@parity/product-sdk", () => ({
  createApp: vi.fn(async () => ({ wallet: { signMessageWithDotNsIdentity: state.sign } })),
}));
vi.mock("@individuality/name-link", async (original) => ({
  ...(await original<object>()),
  dotnsNames: () => ({ lookup: state.lookup }),
  reviveCall: vi.fn(), peopleNames: vi.fn(),
  linkName: vi.fn(async (link: NameLink) => {
    await link.signAsRoot(link.username, new Uint8Array([1, 2]));
    return "linked";
  }),
}));
vi.mock("@humanity/shared/chain/client.ts", () => ({
  getPeopleClient: vi.fn(async () => ({ network: state.network, client: { getUnsafeApi: () => ({ query: { Resources: { UsernameOwnerOf: { getValue: state.owner } } } }) } })),
}));
vi.mock("@humanity/shared/chain/asset-hub-client.ts", () => ({
  getAssetHubClient: vi.fn(async () => ({ client: {} })),
}));
vi.mock("@humanity/shared/chain/host-api.ts", () => ({
  getAccountsProvider: vi.fn(async () => ({ getProductAccountSigner: vi.fn() })),
}));
vi.mock("@humanity/shared/identity/game-account.ts", () => ({
  CANDIDATE_PRODUCT_DOMAIN: "dim2.testnet",
  resolveGameAccount: vi.fn(async () => ({ address: "seat-A", account: { publicKey: new Uint8Array(32) } })),
}));
vi.mock("@humanity/shared/identity/humanity-user-id.ts", () => ({
  resolveHumanityUserId: vi.fn(async () => ({ username: "alice" })),
}));
vi.mock("@humanity/shared/logging/logger.ts", () => ({
  loggerFor: () => ({ info: vi.fn(), warning: vi.fn() }),
}));

beforeEach(() => {
  state.sign.mockClear();
});

describe("seat name root signature", () => {
  it("keeps a delayed link scoped to the account and current username", async () => {
    state.network = NETWORKS.previewnet;
    const started = Promise.withResolvers<void>();
    const answer = Promise.withResolvers<"linked">();
    vi.mocked(linkName).mockImplementationOnce(() => { started.resolve(); return answer.promise; });
    const first = linkSeatName("register");
    await started.promise;
    const game = await resolveGameAccount();
    if (!game) throw new Error("Missing fixture game account");
    vi.mocked(resolveGameAccount).mockResolvedValueOnce({ ...game, address: "seat-B" });
    vi.mocked(resolveHumanityUserId).mockResolvedValueOnce({ username: "bob", primaryUsername: "bob.paseo", isUpgraded: true });
    vi.mocked(linkName).mockResolvedValueOnce("unfunded");
    const second = linkSeatName("register");
    answer.resolve("linked");
    expect(await first).toBe("linked");
    expect(await second).toBe("unfunded");

  });

  it("passes the local People genesis to the SDK without changing the descriptor metadata", async () => {
    state.network = resolveNetwork("local", {
      VITE_LOCAL_PEOPLE_WS_URL: "ws://127.0.0.1:9944",
      VITE_LOCAL_PEOPLE_GENESIS_HASH: `0x${"12".repeat(32)}`,
      VITE_LOCAL_ASSET_HUB_WS_URL: "ws://127.0.0.1:9945",
      VITE_LOCAL_ASSET_HUB_GENESIS_HASH: `0x${"34".repeat(32)}`,
    });
    expect(await linkSeatName("register")).toBe("linked");
    expect(state.sign).toHaveBeenCalledWith({
      peopleChain: { ...previewnet_individuality, genesis: state.network.peopleChain.genesisHash },
      username: "alice",
      message: new Uint8Array([1, 2]),
    });
    expect(previewnet_individuality.genesis).not.toBe(state.network.peopleChain.genesisHash);
  });

  it.each([
    ["paseo-next-v2", paseo_individuality],
    ["previewnet", previewnet_individuality],
  ] as const)("signs on the genesis the build overrides %s with, not the descriptor's", async (key, descriptor) => {
    const relaunched = `0x${"ab".repeat(32)}` as const;
    state.network = resolveNetwork(key, undefined, { people: relaunched, assetHub: null });
    expect(await linkSeatName("register")).toBe("linked");
    expect(state.sign).toHaveBeenCalledWith({
      peopleChain: { ...descriptor, genesis: relaunched },
      username: "alice",
      message: new Uint8Array([1, 2]),
    });
    expect(descriptor.genesis).not.toBe(relaunched);
  });

  it.each([
    ["paseo-next-v2", paseo_individuality],
    ["previewnet", previewnet_individuality],
  ] as const)("signs on the %s table's People genesis, whatever the descriptor's", async (key, descriptor) => {
    // The table is what the People client reads. Where the SDK's descriptor names another chain (previewnet after a
    // relaunch, until the SDK follows) the table's wins; where the two agree this only pins that nothing else changed.
    state.network = NETWORKS[key];
    expect(await linkSeatName("register")).toBe("linked");
    expect(state.sign).toHaveBeenCalledWith({
      peopleChain: { ...descriptor, genesis: NETWORKS[key].peopleChain.genesisHash },
      username: "alice",
      message: new Uint8Array([1, 2]),
    });
  });
});

describe("read-only seat name", () => {
  const root = AccountId().dec(new Uint8Array(32).fill(1));
  it.each([
    ["the signing root owns the host username", root, true],
    ["the host username has no owner", undefined, true],
    ["another root owns the host username", AccountId().dec(new Uint8Array(32).fill(2)), false],
  ] as const)("%s", async (_label, owner, accepted) => {
    state.lookup.mockResolvedValue({ name: "old-name", reason: "named", root });
    state.owner.mockResolvedValue(owner);
    expect(await hasLinkedSeatName("seat")).toBe(accepted);
    expect(state.sign).not.toHaveBeenCalled();
  });
});
