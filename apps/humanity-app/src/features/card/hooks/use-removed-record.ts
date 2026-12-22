// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Keeps the shared removed record (`removedStore` of
 * `@individuality/shared-records`) in step with the card: Humanity's word,
 * in its own host storage, that the player's Membership on this network has
 * ended, which Jollity's chat reads through a storage grant.
 *
 * Humanity holds the person's key and sees it suspended in the Membership
 * ring; the chat worker holds no key, and to it a removed account reads as a
 * new player. So:
 *
 * - a card whose standing is `removed` writes the record, scoped by the
 *   People chain's genesis hash and naming the game account;
 * - a card whose own key the Membership ring was asked about, and does not
 *   hold suspended, clears it: that is the only ground Humanity ever wrote it
 *   on, so the record is wrong for this chain (a network that started over
 *   under the same genesis);
 * - so does a card whose score row carries a recognition again
 *   (`rowClearsRemoved`, the record's own rule), which a removed account
 *   cannot have;
 * - anything else (the ring never asked) leaves it as it is.
 *
 * Only a live card of the connected identity decides: never a debug
 * scenario, a fixture, or a snapshot restored from storage. One write per
 * change of verdict for the life of the page, however many readers of the
 * card are mounted.
 */
import { useEffect } from "react";
import { removedStore, rowClearsRemoved } from "@individuality/shared-records";

import type { ResolvedHumanityCard } from "@humanity/shared/card/humanity-card-data.ts";
import { describeError } from "@humanity/shared/chain/error-detail.ts";
import { getHostLocalStorage } from "@humanity/shared/chain/host-api.ts";
import { resolveNetwork } from "@humanity/shared/chain/networks.ts";
import { envConfig } from "@humanity/shared/config/env.ts";
import { loggerFor } from "@humanity/shared/logging/logger.ts";

const logger = loggerFor("card", "removed-record");

const store = removedStore(async () => (await getHostLocalStorage()) ?? null);

export type RemovedVerdict = "removed" | "clear" | "keep";

/** What `card` says the record should be. */
export function removedVerdict(card: Pick<ResolvedHumanityCard, "state" | "participant" | "snapshot">): RemovedVerdict {
  if (card.state.stage === "removed") return "removed";
  // a card restored from storage may carry no snapshot: it says nothing of the ring
  const ring = (card.snapshot as ResolvedHumanityCard["snapshot"] | undefined)?.chain.ring ?? null;
  if (ring !== null && ring !== "suspended") return "clear";
  return rowClearsRemoved(card.participant?.recognition) ? "clear" : "keep";
}

/** The last verdict written, as `account:verdict`. */
let settled: string | null = null;
/** The verdict the newest card read calls for, which a retry checks before it writes. */
let wanted: string | null = null;

/** How long after a write the storage refused the next one is tried. */
const RETRY_MS = 30_000;

/**
 * Writes what `verdict` calls for, once per change. A write the storage
 * refused is tried again after a while, unless a card read has called for
 * something else since.
 */
function settle(account: string, verdict: Exclude<RemovedVerdict, "keep">): void {
  const key = `${account}:${verdict}`;
  wanted = key;
  if (settled === key) return;
  settled = key;
  const genesis = resolveNetwork(envConfig.chain.network).peopleChain.genesisHash;
  const write = verdict === "removed" ? store.markRemoved({ genesis, account }, Date.now()) : store.clear({ genesis });
  write.then(
    () => {
      if (verdict === "removed") logger.info("recorded the Membership of {account} as removed", { account });
    },
    (error: unknown) => {
      if (settled === key) settled = null;
      logger.warning("the removed record could not be written: {detail}", { detail: describeError(error) });
      setTimeout(() => {
        if (wanted === key) settle(account, verdict);
      }, RETRY_MS);
    },
  );
}

export function useRemovedRecord(card: ResolvedHumanityCard | undefined): void {
  const account = card?.playerIdentities?.accountAddress ?? null;
  const verdict = card == null ? "keep" : removedVerdict(card);
  useEffect(() => {
    if (account == null) return;
    if (verdict === "keep") wanted = null;
    else settle(account, verdict);
  }, [account, verdict]);
}

export function resetRemovedRecordForTests(): void {
  settled = null;
  wanted = null;
}
