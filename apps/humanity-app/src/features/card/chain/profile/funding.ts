// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Put PGAS into the identity account before it writes.
 *
 * The write's fee and the record's storage deposit are paid in PGAS by the
 * signer, the identity account `peopl.<tld>/0` (owner.ts). That is this
 * product's own account 0, so the host's `SmartContractAllowance` for index 0
 * lands exactly where it is spent. A first publish costs one approval; later
 * publishes cost none while the balance lasts.
 *
 * `Allocated` only means the host submitted the claim, so the balance is
 * polled until it lands. Bulletin rides along in the same review, so the
 * avatar upload asks for nothing more.
 */
import { requestResourceAllocation } from "@humanity/shared/chain/host-api.ts";

import type { AssetHubApi } from "@humanity/shared/chain/asset-hub-client.ts";
import type { ProfileOwner } from "./owner.ts";
import { profileChain } from "./runtime.ts";

/** Ask for an allowance when the identity account holds less than this. */
const PGAS_FLOOR = 10_000_000_000n;
/** `Pgas.PgasAssetId` on Paseo Asset Hub Next, if the constant cannot be read. */
const FALLBACK_PGAS_ASSET_ID = 2_000_000_000;
/** The identity account's derivation index under `peopl.<tld>`. */
const IDENTITY_INDEX = 0;
const LANDED_TIMEOUT_MS = 90_000;
const POLL_MS = 3_000;

/** The PGAS reads, typed loosely: the pallet is not in every network's descriptor. */
interface PgasApi {
  readonly constants: { readonly Pgas: { readonly PgasAssetId: () => Promise<number | bigint> } };
  readonly query: {
    readonly Assets: {
      readonly Account: {
        getValue(id: number, who: string, opts?: { at?: "best" | "finalized" }): Promise<{ balance: bigint } | undefined>;
      };
    };
  };
}

export async function ensureIdentityFunded(owner: ProfileOwner): Promise<void> {
  const { assetHub } = await profileChain();
  const api = pgasApi(assetHub);
  const assetId = await pgasAssetId(api);
  const balance = () => pgasBalance(api, assetId, owner.address);

  if ((await balance()) >= PGAS_FLOOR) return;

  const outcome = await requestResourceAllocation([
    { tag: "SmartContractAllowance", value: { tag: "Index", value: IDENTITY_INDEX } },
    { tag: "BulletinAllowance" },
  ]);
  if (!outcome.ok) throw new Error(`The allowance request failed: ${outcome.error.message}`);
  if (outcome.value[0] === "Rejected") throw new Error("The allowance was declined; approve it to publish your photo.");

  const deadline = Date.now() + LANDED_TIMEOUT_MS;
  let held = await balance();
  while (held < PGAS_FLOOR && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
    held = await balance();
  }
  if (held < PGAS_FLOOR) {
    throw new Error(
      `After the allowance ("${String(outcome.value[0])}"), the identity account holds ${held} PGAS units; it needs ${PGAS_FLOOR}.`,
    );
  }
}

function pgasApi(api: AssetHubApi): PgasApi {
  return api as unknown as PgasApi;
}

async function pgasAssetId(api: PgasApi): Promise<number> {
  try {
    return Number(await api.constants.Pgas.PgasAssetId());
  } catch {
    return FALLBACK_PGAS_ASSET_ID;
  }
}

async function pgasBalance(api: PgasApi, assetId: number, who: string): Promise<bigint> {
  // At the best block: a grant shows the block it lands in.
  const account = await api.query.Assets.Account.getValue(assetId, who, { at: "best" });
  return BigInt(account?.balance ?? 0);
}
