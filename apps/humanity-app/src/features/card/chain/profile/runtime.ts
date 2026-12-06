// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/** Asset Hub for the profile record: the DotNS contracts (the `profile`
 *  record is a content-resolver text record, so every read and write is a
 *  pallet-revive contract call) and PGAS, which pays for the write. */
import { createContractRuntimeFromClient, type ContractRuntime } from "@parity/product-sdk/contracts";
import { paseo_asset_hub } from "@parity/product-sdk-descriptors/paseo-asset-hub";

import { getAssetHubClient, type AssetHubApi } from "@humanity/shared/chain/asset-hub-client.ts";

export interface ProfileChain {
  readonly assetHub: AssetHubApi;
  /** For every profile read and prepare. */
  readonly runtime: ContractRuntime;
}

let connecting: Promise<ProfileChain> | null = null;

export function profileChain(): Promise<ProfileChain> {
  connecting ??= getAssetHubClient()
    .then(({ client, api }) => ({
      assetHub: api,
      runtime: createContractRuntimeFromClient(client, paseo_asset_hub),
    }))
    .catch((error: unknown) => {
      connecting = null;
      throw error;
    });
  return connecting;
}
