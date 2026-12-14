// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Who the profile belongs to, and the account that writes it.
 *
 * The writer is the identity account, `peopl.<tld>/0`: it holds the person's
 * usernames (RFC-0028). Humanity runs as `peopl.<tld>`, so it is this
 * product's own account 0 and the host hands over its signer. Nothing is
 * checked here: `prepareSetProfile` refuses an account the registry does not
 * authorise as `Unauthorised`, before anything is signed.
 */
import { ss58Encode } from "@parity/product-sdk/address";
import { stripSuffix } from "@parity/product-sdk/identity";

import { getAccountsProvider, type ProductAccountSigner } from "@humanity/shared/chain/host-api.ts";
import { resolveNetwork } from "@humanity/shared/chain/networks.ts";
import { envConfig } from "@humanity/shared/config/env.ts";
import { personhoodProductId } from "@humanity/shared/identity/product-domain.ts";

export interface ProfileOwner {
  /** The DotNS label without its TLD, `alice` or `alice.01`. */
  readonly label: string;
  /** SS58 of the identity account: the origin `prepareSetProfile` dry-runs as. */
  readonly address: string;
  /** Signs on pipeline 1, so Asset Hub takes the fee in PGAS. */
  readonly signer: ProductAccountSigner;
}

/** The profile's DotNS label for a username the card wears. */
export function profileLabel(username: string): string {
  const network = resolveNetwork(envConfig.chain.network);
  return stripSuffix(username.trim().toLowerCase(), `.${network.dotnsSuffix}`);
}

export async function resolveProfileOwner(username: string): Promise<ProfileOwner> {
  const provider = await getAccountsProvider();
  if (provider == null) throw new Error("Humanity is not running inside a host.");
  const domain = personhoodProductId(resolveNetwork(envConfig.chain.network));
  const account = await provider.getProductAccount(domain, 0).match(
    (value) => value,
    () => null,
  );
  if (account == null) throw new Error(`The host did not hand over ${domain}/0, the identity account.`);
  return {
    label: profileLabel(username),
    address: ss58Encode(account.publicKey, 42),
    signer: provider.getProductAccountSigner(account, { txExtVersion: 1 }),
  };
}
