// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/** The one thing the home offers a person new to the games (stage new): a
 *  short word on Membership, and Learn more, which opens the Jollity chat,
 *  where the game is explained and Join the weekly game is the one tap
 *  (the owner's call of 22 Dec). Nothing here signs anyone up. */
import { navigateTo } from "@humanity/shared/chain/host-api.ts";
import { jollityChatUrl } from "@humanity/shared/chain/jollity-chat.ts";
import { resolveNetwork } from "@humanity/shared/chain/networks.ts";
import { envConfig } from "@humanity/shared/config/env.ts";
import { loggerFor } from "@humanity/shared/logging/logger.ts";

const logger = loggerFor("card", "become-member");

/** What Membership brings, in the words the Daily Dollar and the name already use. */
export const MEMBERSHIP = "Membership";
export const MEMBERSHIP_LINE = "Members get a name without numbers and a daily chance to win a dollar.";
export const LEARN_MORE = "Learn more";
/** Said when the host would not open the chat: where to find it by hand. */
export const OPEN_THE_CHAT = "Open the Polkadot chat in the Chats tab to learn more.";

/**
 * Opens the Jollity chat, resolving whether the host took the link. A host
 * that refuses resolves an error rather than throwing, so every outcome is
 * logged with the link: whether iOS opens it is not known yet.
 */
export async function openJollityChat(url = jollityChatUrl(resolveNetwork(envConfig.chain.network))): Promise<boolean> {
  try {
    const result = await navigateTo(url);
    if (result.ok) {
      logger.info("opened the Jollity chat at {url}", { url });
      return true;
    }
    logger.error("host refused to open the Jollity chat at {url}: {reason}", { url, reason: JSON.stringify(result.error) });
    return false;
  } catch (error) {
    logger.error("opening the Jollity chat at {url} threw: {error}", { url, error: error instanceof Error ? error.message : String(error) });
    return false;
  }
}
