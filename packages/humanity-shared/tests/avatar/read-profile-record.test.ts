// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import { QUERY_FALLBACK_ORIGIN } from "@parity/product-sdk/contracts";
import { DOTNS_ADDRESSES, dotNsTld, namehash } from "@parity/product-sdk/identity";
import { fromHex, toHex } from "polkadot-api/utils";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { NETWORKS } from "@humanity/shared/chain/networks.ts";

/**
 * The call data and return data below are the ABI encodings of the two dotNS
 * reads. They fix what the reader sends to the chain: the function, the
 * registry key, the node of the name and the text key.
 */
const REGISTRY = DOTNS_ADDRESSES.protocolRegistry.toLowerCase();
const RESOLVER = `0x${"5e".repeat(20)}`;
/** `get(bytes32("contentResolver"))`. */
const GET_CALL = "0x8eaa6ac0636f6e74656e745265736f6c7665720000000000000000000000000000000000";
/** One `address`: {@link RESOLVER}. */
const GET_RESULT = `0x${"00".repeat(12)}${RESOLVER.slice(2)}`;
const NODE_DAVE_01 = "0x55e94d95807fa72883cf4bafdc5fabb9b6d62b1621e8c7c5e963ad4bc59172bf";
const NODE_DAVE = "0xfa736c525c30b59713828f7c71f4e080764d69e9d1482e96ff39bd1f84e72135";
/** `text(node, "profile")` without the selector and the node: the string offset, its length and its bytes. */
const PROFILE_KEY_TAIL =
  "0000000000000000000000000000000000000000000000000000000000000040" +
  "0000000000000000000000000000000000000000000000000000000000000007" +
  "70726f66696c6500000000000000000000000000000000000000000000000000";
const TEXT_SELECTOR = "0x59d1d43c";
/** A profile record with one avatar entry, and the digest in that entry. */
const AVATAR_RECORD = "BIgAC9G7V+P56oAZVqdw/hBo+VA4NUespF4dPTVNV9AUywwA";
const AVATAR_DIGEST = "0x0bd1bb57e3f9ea801956a770fe1068f950383547aca45e1d3d354d57d014cb0c";

type CallResult = { result: { success: boolean; value: unknown } };

const ok = (data: string | Uint8Array, flags = 0): CallResult => ({
  result: { success: true, value: { flags, data: typeof data === "string" ? fromHex(data) : data } },
});
const failed: CallResult = { result: { success: false, value: { type: "Module" } } };

/** One `string` that contains `text`, ABI-encoded. */
function abiString(text: string): Uint8Array {
  const bytes = new TextEncoder().encode(text);
  const data = new Uint8Array(64 + Math.ceil(bytes.length / 32) * 32);
  data[31] = 0x20;
  new DataView(data.buffer).setUint32(60, bytes.length);
  data.set(bytes, 64);
  return data;
}

const chain = vi.hoisted(() => ({
  network: "previewnet" as "previewnet" | "paseo-next-v2",
  registry: null as unknown,
  text: null as unknown,
  calls: [] as unknown[][],
  clients: [] as unknown[][],
}));

vi.mock("@humanity/shared/chain/networks.ts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@humanity/shared/chain/networks.ts")>();
  return { ...actual, resolveNetwork: () => actual.NETWORKS[chain.network] };
});

vi.mock("@humanity/shared/chain/connection.ts", () => ({
  getOrCreateClient: (...args: unknown[]) => {
    chain.clients.push(args);
    return Promise.resolve({
      getUnsafeApi: () => ({
        apis: {
          ReviveApi: {
            call: (...callArgs: unknown[]) => {
              chain.calls.push(callArgs);
              return Promise.resolve(callArgs[1] === REGISTRY ? chain.registry : chain.text);
            },
          },
        },
      }),
    });
  },
}));

/** A fresh module per test: the module keeps the content resolver it found. */
async function loadModule() {
  vi.resetModules();
  return import("@humanity/shared/avatar/read-profile-record.ts");
}
const load = async () => (await loadModule()).readProfileRecord;

const registryCalls = () => chain.calls.filter((call) => call[1] === REGISTRY);
const textCalls = () => chain.calls.filter((call) => call[1] !== REGISTRY);
const callDataOf = (call: unknown[] | undefined) => toHex(call?.[5] as Uint8Array);

describe("readProfileRecord", () => {
  beforeEach(() => {
    chain.network = "previewnet";
    chain.registry = ok(GET_RESULT);
    chain.text = ok(abiString(""));
    chain.calls = [];
    chain.clients = [];
  });

  it("reads the profile text of the name's node from the content resolver", async () => {
    chain.text = ok(abiString("cmVjb3Jk"));
    const readProfileRecord = await load();
    expect(await readProfileRecord("dave.01")).toBe("cmVjb3Jk");

    expect(chain.calls).toHaveLength(2);
    const [registryCall, textCall] = chain.calls;
    // origin, contract, value, gas limit, storage deposit limit, call data, block.
    expect(registryCall?.slice(0, 5)).toEqual([QUERY_FALLBACK_ORIGIN, REGISTRY, 0n, undefined, undefined]);
    expect(callDataOf(registryCall)).toBe(GET_CALL);
    expect(registryCall?.[6]).toEqual({ at: "best" });
    expect(textCall?.slice(0, 5)).toEqual([QUERY_FALLBACK_ORIGIN, RESOLVER, 0n, undefined, undefined]);
    expect(callDataOf(textCall)).toBe(`${TEXT_SELECTOR}${NODE_DAVE_01.slice(2)}${PROFILE_KEY_TAIL}`);
    expect(textCall?.[6]).toEqual({ at: "best" });
  });

  it("uses the Asset Hub client of the selected network", async () => {
    const readProfileRecord = await load();
    await readProfileRecord("dave");
    const { assetHub } = NETWORKS.previewnet;
    expect(chain.clients).toEqual([[assetHub.genesisHash, assetHub.wsUrl, { metadataSlot: "per-genesis" }]]);
  });

  it("hashes a name under the TLD of the network, with the parts of a lite name as levels", async () => {
    const readProfileRecord = await load();
    await readProfileRecord("dave.01");
    await readProfileRecord("dave");
    const testnet = dotNsTld("testnet");
    expect(namehash("dave.01.testnet", testnet)).toBe(NODE_DAVE_01);
    expect(namehash("dave.testnet", testnet)).toBe(NODE_DAVE);
    expect(textCalls().map((call) => callDataOf(call).slice(0, 74))).toEqual([
      `${TEXT_SELECTOR}${NODE_DAVE_01.slice(2)}`,
      `${TEXT_SELECTOR}${NODE_DAVE.slice(2)}`,
    ]);

    chain.network = "paseo-next-v2";
    await (await load())("dave.01");
    expect(callDataOf(textCalls().at(-1)).slice(10, 74)).toBe(namehash("dave.01.paseo", dotNsTld("paseo")).slice(2));
  });

  it("reads a name without a record as null", async () => {
    const readProfileRecord = await load();
    expect(await readProfileRecord("dave")).toBeNull();
    chain.text = ok(new Uint8Array(0));
    expect(await readProfileRecord("dave")).toBeNull();
  });

  it("reads a text that takes more than one word, and trims it", async () => {
    const readProfileRecord = await load();
    chain.text = ok(abiString("A".repeat(40)));
    expect(await readProfileRecord("dave")).toBe("A".repeat(40));
    chain.text = ok(abiString("  cmVjb3Jk\n"));
    expect(await readProfileRecord("dave")).toBe("cmVjb3Jk");
    chain.text = ok(abiString(" \n"));
    expect(await readProfileRecord("dave")).toBeNull();
  });

  it("looks the content resolver up once", async () => {
    const readProfileRecord = await load();
    await readProfileRecord("dave");
    await readProfileRecord("dave.01");
    expect(registryCalls()).toHaveLength(1);
    expect(textCalls()).toHaveLength(2);
  });

  it("returns null when the network has no content resolver", async () => {
    for (const answer of [`0x${"00".repeat(32)}`, new Uint8Array(0)]) {
      chain.registry = ok(answer);
      chain.calls = [];
      const readProfileRecord = await load();
      expect(await readProfileRecord("dave")).toBeNull();
      expect(textCalls()).toHaveLength(0);
    }
  });

  it("rejects on a failed read and looks the content resolver up again afterwards", async () => {
    chain.registry = failed;
    const readProfileRecord = await load();
    await expect(readProfileRecord("dave")).rejects.toThrow("The read of the dotNS content resolver failed.");

    chain.registry = ok(GET_RESULT);
    chain.text = failed;
    await expect(readProfileRecord("dave")).rejects.toThrow("The read of the profile record failed.");
    expect(registryCalls()).toHaveLength(2);
  });

  it("rejects when a call reverts", async () => {
    chain.text = ok(abiString("cmVjb3Jk"), 1);
    const readProfileRecord = await load();
    await expect(readProfileRecord("dave")).rejects.toThrow("The read of the profile record failed.");
  });

  it("rejects when the chain client rejects", async () => {
    chain.text = Promise.reject(new Error("connection closed"));
    const readProfileRecord = await load();
    await expect(readProfileRecord("dave")).rejects.toThrow("connection closed");
  });

  it("rejects a call result of another shape", async () => {
    const readProfileRecord = await load();
    for (const result of [{ result: { success: true, value: null } }, { result: null }]) {
      chain.text = result;
      await expect(readProfileRecord("dave")).rejects.toThrow();
    }
  });

  it("keeps the chain's failure as the cause of the rejection", async () => {
    chain.text = failed;
    const readProfileRecord = await load();
    await expect(readProfileRecord("dave")).rejects.toMatchObject({ cause: { type: "Module" } });
  });

  it("rejects return data that is not the ABI encoding of the answer", async () => {
    chain.registry = ok(GET_RESULT.slice(0, -2));
    await expect((await load())("dave")).rejects.toThrow();

    chain.registry = ok(GET_RESULT);
    const readProfileRecord = await load();
    const text = abiString("cmVjb3Jk");
    const offsetPastEnd = text.slice();
    offsetPastEnd[31] = 0x60;
    const lengthPastEnd = text.slice();
    lengthPastEnd[63] = 0x21;
    for (const data of [text.slice(0, 40), offsetPastEnd, lengthPastEnd]) {
      chain.text = ok(data);
      await expect(readProfileRecord("dave")).rejects.toThrow();
    }
  });
});

describe("readAvatarDigest", () => {
  beforeEach(() => {
    chain.network = "previewnet";
    chain.registry = ok(GET_RESULT);
    chain.calls = [];
    chain.clients = [];
  });

  it("returns the digest of the avatar in the record", async () => {
    chain.text = ok(abiString(AVATAR_RECORD));
    expect(await (await loadModule()).readAvatarDigest("dave.01")).toBe(AVATAR_DIGEST);
  });

  it("returns null without a record, and for a record without an avatar", async () => {
    const { readAvatarDigest } = await loadModule();
    chain.text = ok(abiString(""));
    expect(await readAvatarDigest("dave")).toBeNull();
    chain.text = ok(abiString("not a profile record"));
    expect(await readAvatarDigest("dave")).toBeNull();
  });
});
