// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import { filter, firstValueFrom, fromEvent, mergeMap, takeUntil } from "rxjs";
import type { PersonhoodProver } from "@parity/product-sdk-individuality";
import type { PeopleClient } from "@humanity/shared/chain/client.ts";
import { describeError } from "@humanity/shared/chain/error-detail.ts";
import { hostErrorName } from "@humanity/shared/chain/host-api.ts";
import { ringIdentifier, type PersonKey, type ReadOptions } from "@humanity/shared/chain/ring-membership.ts";
import { readDeclaredRingKey } from "@humanity/shared/identity/personhood-ring-key.ts";
import { loggerFor } from "@humanity/shared/logging/logger.ts";
import { untilSubmissionStops } from "./game-account-submission.ts";

const logger = loggerFor("card", "weekly-ticket");

/** The SDK selects the ticket type at best. The host can prove a full ticket
 * only once its finalized root includes the player's slot. Share the wait
 * across all draws on this sign-up and leave lite seat proofs alone. */
export function weeklyTicketProver(
  prover: PersonhoodProver | undefined, people: PeopleClient, signal: AbortSignal,
  stopAt: number, onWaiting: (waiting: boolean) => void,
): PersonhoodProver | undefined {
  if (!prover) return undefined;
  let ready: Promise<void> | undefined;
  return {
    holds: (ring) => prover.holds(ring),
    async prove(ring, context, message) {
      signal.throwIfAborted();
      if (ring.key === "full") {
        if (!ready) {
          try {
            return await prover.prove(ring, context, message);
          } catch (error) {
            signal.throwIfAborted();
            // The host resolves membership at finality. Only a missing member
            // can benefit from waiting for a rebuilt ring after promotion.
            if (hostErrorName(error) !== "NotMember" || Date.now() >= stopAt) throw error;
            ready ??= waitForCoverage(people, signal, stopAt, onWaiting);
          }
        }
        await ready;
      }
      signal.throwIfAborted();
      return prover.prove(ring, context, message);
    },
  };
}

/** A later slot can make the ring stale even when this slot is covered. */
async function rootCoversKey(api: PeopleClient["api"], key: PersonKey, options: ReadOptions): Promise<boolean> {
  const collection = ringIdentifier("people");
  const { Members, RingKeysStatus, Root } = api.query.Members;
  const position = await Members.getValue(collection, key, options);
  if (position?.type !== "Included") return false;
  const { ring_index, ring_position } = position.value;
  const [status, root] = await Promise.all([
    RingKeysStatus.getValue(collection, ring_index, options),
    Root.getValue(collection, ring_index, options),
  ]);
  return root != null && status.included > ring_position;
}

async function waitForCoverage(
  { api, client, network }: PeopleClient, parent: AbortSignal, stopAt: number,
  onWaiting: (waiting: boolean) => void,
): Promise<void> {
  const start = Date.now();
  // The initial host proof has already used part of this sign-up’s budget.
  if (start >= stopAt) return;
  const cutoff = new AbortController();
  const signal = AbortSignal.any([parent, cutoff.signal]);
  const timedOut = () => cutoff.abort(new Error("Ticket preparation timed out"));
  const timer = setTimeout(timedOut, stopAt - start);
  const checkTime = () => {
    if (Date.now() >= stopAt) timedOut();
    signal.throwIfAborted();
  };
  let outcome = "unavailable";
  let readError: string | undefined;
  onWaiting(true);
  try {
    const key = await untilSubmissionStops(signal, () => readDeclaredRingKey(network, "people"));
    checkTime();
    if (key.kind !== "found") return; // A host may prove without disclosing its key.
    const covered = await firstValueFrom(client.finalizedBlock$.pipe(
      mergeMap(({ hash }) => rootCoversKey(api, key.key, { at: hash, signal }), 2),
      filter((covered) => covered),
      takeUntil(fromEvent(signal, "abort")),
    ), { defaultValue: null });
    checkTime();
    if (!covered) return;
    outcome = "covered";
  } catch (error) {
    parent.throwIfAborted();
    // Coverage is a hint for when to retry. Only the host decides if it can prove.
    if (cutoff.signal.aborted) outcome = "cutoff";
    else readError = describeError(error);
  } finally {
    clearTimeout(timer);
    cutoff.abort();
    onWaiting(false);
    logger.info("weekly ticket preparation {outcome} after {waitMs}ms", {
      outcome: parent.aborted ? "cancelled" : outcome, waitMs: Date.now() - start, readError,
    });
  }
}
