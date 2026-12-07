// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import type { TypedApi } from "polkadot-api";
import type { paseo_bulletin } from "@parity/product-sdk-descriptors/paseo-bulletin";

import { envConfig } from "@humanity/shared/config/env.ts";
import { getOrCreateClient } from "./connection.ts";
import { resolveNetwork } from "./networks.ts";

/**
 * The Bulletin API as the SDK's paseo-next-v2 descriptors type it. Previewnet
 * runs the same `TransactionStorage` pallet.
 *
 * The descriptor is imported as a type only, which keeps its runtime half out
 * of the worker's one file. {@link getBulletinApi} returns the client's
 * untyped API under these generated types. The untyped API decodes with the
 * chain's own metadata and skips the descriptor's compatibility check, so a
 * caller checks the values it reads.
 */
export type BulletinApi = TypedApi<typeof paseo_bulletin>;

/** Whether the selected network has a Bulletin chain. `local` has none. */
export function hasBulletin(): boolean {
  return resolveNetwork(envConfig.chain.network).bulletin != null;
}

/**
 * The Bulletin API of the selected network. Its client is cached per genesis
 * like the other clients, through the host bridge when inside a host. Rejects
 * when the network has no Bulletin chain.
 */
export async function getBulletinApi(): Promise<BulletinApi> {
  const { bulletin } = resolveNetwork(envConfig.chain.network);
  if (bulletin == null) throw new Error("The selected network has no Bulletin chain.");
  const client = await getOrCreateClient(bulletin.genesisHash, bulletin.wsUrl, { metadataSlot: "per-genesis" });
  return client.getUnsafeApi() as unknown as BulletinApi;
}
