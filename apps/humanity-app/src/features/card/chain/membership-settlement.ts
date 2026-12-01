// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/** Check the promotion receipt under the game-account lock. An unknown
 * broadcast may still land, so only finalized recognition clears it. */
import type { PolkadotClient } from "polkadot-api";
import type { PeopleApi } from "@humanity/shared/chain/client.ts";
import { individualityChain, readRegistrationEligibility } from "@humanity/shared/chain/individuality.ts";
import { nextAttemptAt } from "../domain/personhood-registration.ts";
import { readPersonhoodRegistration } from "../storage/personhood-registration-store.ts";

export async function membershipPromotionSettled(
  client: PolkadotClient, api: PeopleApi, owner: string, account: string, signal: AbortSignal,
): Promise<boolean> {
  const record = readPersonhoodRegistration(owner);
  if (record === undefined) return false;
  if (!record || record.candidate !== account || record.status === "stopped") return true;
  if (record.status === "sending" && Date.now() < nextAttemptAt(record)) return false;
  // A failed broadcast-receipt update can leave only the pre-submit marker.
  if (record.status === "sent" && record.confirmed) return true;
  const state = await readRegistrationEligibility(individualityChain(client, api), {
    registrant: { tag: "Account", accountAddress: account }, signal,
  });
  if (!state.ok) throw state.error;
  const recognition = state.value.participant?.recognition;
  return recognition === "Recognized" || recognition === "ExternallyRecognized";
}
