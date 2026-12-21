// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * The SDK's seat path for the game account (`readGameSeat`, through
 * `signUpFlowChain` of `@individuality/sign-up/chain`): which sign-up route
 * is open to it, or why none is.
 *
 * The home asks it for a player whose seat is out of the games
 * (`Game.ArchivedPlayers`): an account that is not an active player is seated
 * again only through the lite invite or its alias, so a path that is neither
 * free nor returning means this account cannot take a seat again, and the
 * home says so instead of offering a sign-up that leads nowhere
 * (`ChainStanding.seatPath`, `comeBack` of `@individuality/standing`).
 *
 * It needs what only this product can reach: the host's lite key for the
 * person. Null when it cannot be read (no host accounts, no capabilities, a
 * failed read), which the standing takes as unread and claims nothing from.
 */
import { paseo_individuality } from "@parity/product-sdk-descriptors/paseo-individuality";
import { signUpFlowChain } from "@individuality/sign-up/chain";
import type { ChainStanding } from "@individuality/standing";

import { getPeopleClient } from "@humanity/shared/chain/client.ts";
import { describeError } from "@humanity/shared/chain/error-detail.ts";
import { getAccountsProvider } from "@humanity/shared/chain/host-api.ts";
import { hostGameRegistrationCapabilities } from "@humanity/shared/chain/individuality.ts";
import { GAME_ACCOUNT_INDEX } from "@humanity/shared/identity/game-account.ts";
import { loggerFor } from "@humanity/shared/logging/logger.ts";

const logger = loggerFor("card", "seat-path");

export type SeatPathRead = NonNullable<ChainStanding["seatPath"]>;

export async function readSeatPath(seatAccount: string): Promise<SeatPathRead | null> {
  try {
    const accounts = await getAccountsProvider();
    if (accounts == null) return null;
    const { client, network } = await getPeopleClient();
    const tld = network.dotnsSuffix;
    const capabilities = await hostGameRegistrationCapabilities({ tld, accounts, accountIndex: GAME_ACCOUNT_INDEX });
    if (!capabilities.ok || capabilities.value.account.address !== seatAccount) return null;
    const chain = signUpFlowChain({ client, api: client.getTypedApi(paseo_individuality) }, { tld });
    const litePerson = await chain.holdsLiteKey(capabilities.value);
    return (await chain.seat(seatAccount, { litePerson })).path;
  } catch (error: unknown) {
    logger.warning("the seat path could not be read: {detail}", { detail: describeError(error) });
    return null;
  }
}
