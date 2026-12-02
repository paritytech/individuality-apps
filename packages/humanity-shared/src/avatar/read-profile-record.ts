// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Reads the `profile` text record of a dotNS name on Asset Hub, and the avatar
 * that the record points at.
 *
 * The read is two contract calls: the protocol registry returns the content
 * resolver, and the content resolver returns the text record of a node. A
 * text record is on the content resolver whatever resolver the name points
 * at. The node is the name hash of the username under the network's TLD, with
 * the parts of a lite name such as `alice.01` as levels.
 *
 * The SDK supplies the registry address, the name hash, the origin of a read
 * and the contract client, which encodes a call, runs it as a dry run through
 * the runtime's `ReviveApi.call` and decodes the answer. The contract client
 * reads through the chain client's untyped API, so the worker's one file
 * contains no runtime half of the Asset Hub descriptor.
 */
import {
  createContract,
  createContractRuntime,
  QUERY_FALLBACK_ORIGIN,
  type AbiEntry,
  type QueryResult,
  type ReviveTypedApi,
} from "@parity/product-sdk/contracts";
import { DOTNS_ADDRESSES, dotNsTld, namehash } from "@parity/product-sdk/identity";
import { toHex } from "polkadot-api/utils";

import { CHAIN_READ_TIMEOUT_MS } from "@humanity/shared/chain/bounded-read.ts";
import { getOrCreateClient } from "@humanity/shared/chain/connection.ts";
import { resolveNetwork } from "@humanity/shared/chain/networks.ts";
import { envConfig } from "@humanity/shared/config/env.ts";
import { withTimeout } from "@humanity/shared/utils/with-timeout.ts";

import { avatarDigestOf, PROFILE_TEXT_RECORD_KEY } from "./profile-avatar.ts";

/** The name the protocol registry keeps the content resolver under. */
const CONTENT_RESOLVER_NAME = "contentResolver";
const ZERO_ADDRESS = /^0x0{40}$/;

const PROTOCOL_REGISTRY_ABI: AbiEntry[] = [
  {
    type: "function",
    name: "get",
    inputs: [{ name: "key", type: "bytes32" }],
    outputs: [{ name: "addr", type: "address" }],
    stateMutability: "view",
  },
];

const CONTENT_RESOLVER_ABI: AbiEntry[] = [
  {
    type: "function",
    name: "text",
    inputs: [
      { name: "node", type: "bytes32" },
      { name: "key", type: "string" },
    ],
    outputs: [{ name: "value", type: "string" }],
    stateMutability: "view",
  },
];

/** A read needs an origin and does not depend on which one. */
const READ = { defaultOrigin: QUERY_FALLBACK_ORIGIN } as const;

/** The content resolver's address, kept once a lookup finds it. */
let contentResolver: `0x${string}` | undefined;

/**
 * The blake2b-256 digest of the avatar in the `profile` record of `name`. Null
 * when the name has no record, or the record has no avatar. Rejects when a
 * chain read fails or times out.
 */
export async function readAvatarDigest(name: string): Promise<`0x${string}` | null> {
  const record = await readProfileRecord(name);
  return record == null ? null : avatarDigestOf(record);
}

/**
 * The `profile` text record of `name` on the selected network. `name` is the
 * dotNS name without the network suffix, such as `alice` or `alice.01`. Null
 * when the name has no record or the network has no content resolver. Rejects
 * when a chain read fails or times out.
 */
export async function readProfileRecord(name: string): Promise<string | null> {
  const network = resolveNetwork(envConfig.chain.network);
  // The same client the typed Asset Hub reads use: the cache is per genesis.
  const client = await getOrCreateClient(network.assetHub.genesisHash, network.assetHub.wsUrl, {
    metadataSlot: "per-genesis",
  });
  const runtime = createContractRuntime(client.getUnsafeApi() as unknown as ReviveTypedApi);

  if (contentResolver === undefined) {
    const registry = createContract(runtime, DOTNS_ADDRESSES.protocolRegistry, PROTOCOL_REGISTRY_ABI, READ);
    const address = await answerOf(
      registry["get"]?.query(bytes32Of(CONTENT_RESOLVER_NAME)),
      "the dotNS content resolver",
    );
    if (typeof address !== "string" || ZERO_ADDRESS.test(address)) return null;
    contentResolver = address as `0x${string}`;
  }

  const node = namehash(`${name}.${network.dotnsSuffix}`, dotNsTld(network.dotnsSuffix));
  const resolver = createContract(runtime, contentResolver, CONTENT_RESOLVER_ABI, READ);
  // The name stays out of the failure text: a log line with it can leave the device.
  const text = await answerOf(resolver["text"]?.query(node, PROFILE_TEXT_RECORD_KEY), "the profile record");
  const trimmed = typeof text === "string" ? text.trim() : "";
  return trimmed === "" ? null : trimmed;
}

/** A name as a registry key: Solidity's `bytes32("name")`, the UTF-8 bytes followed by zeros. */
function bytes32Of(name: string): `0x${string}` {
  const word = new Uint8Array(32);
  word.set(new TextEncoder().encode(name));
  return toHex(word) as `0x${string}`;
}

/**
 * The decoded answer of one read-only call. Rejects when the call fails,
 * reverts or times out. The chain's failure is the cause of the rejection.
 */
async function answerOf(query: Promise<QueryResult<unknown>> | undefined, what: string): Promise<unknown> {
  if (query === undefined) throw new Error(`The read of ${what} failed.`);
  const result = await withTimeout(query, CHAIN_READ_TIMEOUT_MS, `Timed out reading ${what}.`);
  if (!result.success) throw new Error(`The read of ${what} failed.`, { cause: result.value });
  return result.value;
}
