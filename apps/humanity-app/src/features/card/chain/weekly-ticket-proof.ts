// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import { EMPTY, catchError, filter, firstValueFrom, from, fromEvent, mergeMap, takeUntil } from "rxjs";
import type { PersonhoodProver } from "@parity/product-sdk-individuality";
import type { PeopleClient } from "@humanity/shared/chain/client.ts";
import { describeError } from "@humanity/shared/chain/error-detail.ts";
import { readRingStandingForKey } from "@humanity/shared/chain/ring-membership.ts";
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
        ready ??= waitForCoverage(people, signal, stopAt, onWaiting);
        await ready;
      }
      signal.throwIfAborted();
      return prover.prove(ring, context, message);
    },
  };
}

async function waitForCoverage(
  { api, client, network }: PeopleClient, parent: AbortSignal, stopAt: number,
  onWaiting: (waiting: boolean) => void,
): Promise<void> {
  const start = Date.now();
  // Already in the signing margin: let the SDK make its usual single proof attempt.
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
      mergeMap(({ hash }) => from(readRingStandingForKey(api, key.key, "people", { at: hash, signal })).pipe(
        // A block unpinned during the read is checked again at the next finalization.
        catchError((error: unknown) => {
          readError = describeError(error);
          return EMPTY;
        }),
      ), 2),
      filter(({ position, ring }) => position.kind === "included" && ring !== null &&
        ring.rootRevision !== null && ring.includedKeys > position.ringPosition),
      takeUntil(fromEvent(signal, "abort")),
    ), { defaultValue: null });
    checkTime();
    if (!covered) return;
    outcome = "covered";
  } catch (error) {
    parent.throwIfAborted();
    if (cutoff.signal.aborted) {
      outcome = "cutoff";
      throw error; // The SDK omits this ticket and continues with the seat.
    }
    logger.warning("could not check the draw key: {detail}", { detail: describeError(error) });
  } finally {
    clearTimeout(timer);
    cutoff.abort();
    onWaiting(false);
    logger.info("weekly ticket preparation {outcome} after {waitMs}ms", {
      outcome: parent.aborted ? "cancelled" : outcome, waitMs: Date.now() - start, readError,
    });
  }
}
