// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/** A released weekly signature can still land after its tab or watcher goes
 * away. Keep its nonce and signed era until a finalized block rules that out.
 * All marker reads and writes run under the same game-account Web Lock. */
import type { TxPayloadV1 } from "@polkadot-api/tx-creator";
import type { PeopleClient } from "@humanity/shared/chain/client.ts";
import { withTimeout } from "@humanity/shared/utils/with-timeout.ts";

// Match the host submitter’s 256-block era and pin its checkpoint explicitly.
const MORTALITY_PERIOD = 256;
const POLL_MS = 2_000;
const SETTLEMENT_TIMEOUT_MS = 120_000;
const READ_TIMEOUT_MS = 10_000;

export function pendingWeeklySubmission(
  { client, api, network }: Pick<PeopleClient, "client" | "api" | "network">, account: string,
) {
  const key = `humanity.weekly-submission.${network.peopleChain.genesisHash}.${account}`;
  return {
    async signingOptions(payload: TxPayloadV1, signal: AbortSignal) {
      // PAPI hands the SDK signer an empty extension list. An extension already
      // supplied would take precedence over the options whose values we store.
      if (payload.extensions.some(({ id }) => id === "CheckNonce" || id === "CheckMortality")) {
        throw new Error("Weekly signing options already supplied");
      }
      const { bestBlockHash: hash, bestBlockHeight: number } = payload.context;
      const nonce = await api.apis.AccountNonceApi.account_nonce(account, { at: hash, signal });
      return { nonce, mortality: { mortal: true as const, period: MORTALITY_PERIOD, at: { hash, number } } };
    },
    remember(nonce: number, startBlock: number) {
      localStorage.setItem(key, JSON.stringify({ nonce, expiresAt: startBlock + MORTALITY_PERIOD }));
    },
    clear() { localStorage.removeItem(key); },
    async wait(signal?: AbortSignal) {
      const raw = localStorage.getItem(key);
      if (raw === null) return;
      const receipt = JSON.parse(raw) as { nonce: number; expiresAt: number };
      if (!Number.isSafeInteger(receipt?.nonce) || receipt.nonce < 0 ||
          !Number.isSafeInteger(receipt.expiresAt) || receipt.expiresAt <= 0) {
        throw new Error("Could not read the pending weekly submission");
      }
      const timeout = AbortSignal.timeout(SETTLEMENT_TIMEOUT_MS);
      const stop = signal ? AbortSignal.any([timeout, signal]) : timeout;
      for (;;) {
        stop.throwIfAborted();
        const block = await withTimeout(client.getFinalizedBlock(), READ_TIMEOUT_MS, "Weekly settlement read timed out");
        if (block.number >= receipt.expiresAt ||
            await api.apis.AccountNonceApi.account_nonce(account, { at: block.hash, signal: stop }) > receipt.nonce) {
          stop.throwIfAborted();
          localStorage.removeItem(key);
          return;
        }
        await new Promise<void>((resolve) => setTimeout(resolve, POLL_MS));
      }
    },
  };
}

export type PendingWeeklySubmission = ReturnType<typeof pendingWeeklySubmission>;
