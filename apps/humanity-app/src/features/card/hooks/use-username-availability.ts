// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Whether a full name is free for this lite identity to claim, read live from
 * the People Chain as the person types. A name is taken when
 * `Resources.UsernameOwnerOf` has an owner for it, or when its reservation
 * queue is fronted by another account. A host reserves the bare name for a
 * lite person at registration, and the runtime lets the identity at the
 * front of that queue claim it via `register_person(Reservation)`; an own
 * entry further back fails with `NotReservationHolder`. These are the same
 * reads the claim's preflight makes, so what the form says and what the
 * chain accepts agree. The read is debounced so a keystroke never fires a
 * query, and a read the person has typed past is abandoned.
 *
 * The runtime never drops an expired entry by itself, so an own reservation
 * can sit behind entries that lapsed long ago. When every entry it waits
 * behind could be removed (`domain/expired-reservations.ts`), the hook removes
 * them in the background (`chain/clear-expired-reservations.ts`) and reads
 * the name again. The person never sees it: the line keeps saying `checking`
 * meanwhile, and whatever the queue then says. It starts by itself once per
 * name and lite identity, and one that stops short is tried again in the
 * background a few times. It is never read as `taken`, because the name is
 * still the person's to claim: only when every attempt failed does the line
 * fall back to the plain `error`, whose retry runs the cleanup again. The
 * cleanup settles at the best block and this read is finalized, so after a
 * cleanup the name is read every few seconds, still as `checking`, until
 * finality shows the queue it left.
 */
import { useCallback, useEffect, useReducer, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Binary } from "polkadot-api";

import { clearExpiredReservations } from "@features/card/chain/clear-expired-reservations.ts";
import { expiredEntriesAhead } from "@features/card/domain/expired-reservations.ts";
import { runBoundedChainRead } from "@humanity/shared/chain/bounded-read.ts";
import { getPeopleClient } from "@humanity/shared/chain/client.ts";

/** Full person labels are lowercase ASCII letters only, 6–32 of them —
 *  the same bound the Individuality runtime enforces. */
export const FULL_USERNAME = /^[a-z]{6,32}$/;

export type UsernameAvailability =
  | { status: "idle" }
  | { status: "invalid" }
  | { status: "checking"; name: string }
  | { status: "available"; name: string }
  | { status: "taken"; name: string }
  | { status: "error"; name: string; retry: () => void };

const DEBOUNCE_MS = 400;
/** How often the name is read again while finality catches up with a cleanup. */
const AFTER_CLEANUP_POLL_MS = 3_000;
/** Background attempts at a cleanup before the line admits it failed. */
const CLEANUP_ATTEMPTS = 3;
/** Pause before the next background attempt, times the attempts so far. */
const CLEANUP_BACKOFF_MS = 4_000;

/** The query key for one name's answer, so a rejected claim can drop it. */
export const usernameAvailabilityKey = (name?: string) =>
  name == null ? ["chain", "username-availability"] : ["chain", "username-availability", name];

interface AvailabilityRead {
  readonly taken: boolean;
  /** Taken only by entries ahead of this lite identity's own that have all expired. */
  readonly clearable: boolean;
}

async function readAvailability(
  name: string,
  liteAddress: string,
  signal: AbortSignal,
): Promise<AvailabilityRead> {
  const { api } = await getPeopleClient();
  signal.throwIfAborted();
  const key = Binary.fromText(name);
  const owner = await api.query.Resources.UsernameOwnerOf.getValue(key, { signal });
  if (owner != null) return { taken: true, clearable: false };
  const queue = await api.query.Resources.UsernameReservationQueue.getValue(key, { signal });
  const holder = queue?.[0]?.account;
  if (holder == null || holder === liteAddress) return { taken: false, clearable: false };
  const position = queue!.findIndex((entry) => entry.account === liteAddress);
  if (position === -1) return { taken: true, clearable: false };
  const [duration, now] = await Promise.all([
    api.query.Resources.UsernameReservationDuration.getValue({ signal }),
    api.query.Timestamp.Now.getValue({ signal }),
  ]);
  const expired = expiredEntriesAhead(queue!, liteAddress, now / 1000n, duration);
  return { taken: true, clearable: expired.length === position };
}

/** Where the cleanup of each name and lite identity pair stands, this session. */
const cleanups = new Map<string, "running" | "failed" | "done">();
const cleanupPair = (name: string, liteAddress: string) => `${name}\u0000${liteAddress}`;

export function resetReservationCleanupsForTests(): void {
  cleanups.clear();
}

/**
 * Start the cleanup of `name`'s expired entries ahead of `liteAddress` when
 * `clearable`, by itself once per pair, and read the name again when it
 * settles. `retry` starts it again after one that stopped short.
 */
function useExpiredReservationCleanup(
  name: string,
  liteAddress: string,
  clearable: boolean,
): { phase: "running" | "failed" | "done" | undefined; retry: () => void } {
  const queryClient = useQueryClient();
  const [, rerender] = useReducer((count: number) => count + 1, 0);
  const pair = cleanupPair(name, liteAddress);
  const start = useCallback(() => {
    if (cleanups.get(pair) === "running") return;
    cleanups.set(pair, "running");
    rerender();
    const attempt = (made: number): void => {
      void clearExpiredReservations(name, liteAddress)
        .then(
          (outcome) => outcome.status !== "failed",
          () => false,
        )
        .then((ok) => {
          if (!ok && made < CLEANUP_ATTEMPTS) {
            setTimeout(() => attempt(made + 1), CLEANUP_BACKOFF_MS * made);
            return;
          }
          cleanups.set(pair, ok ? "done" : "failed");
          rerender();
          void queryClient.invalidateQueries({ queryKey: usernameAvailabilityKey(name) });
        });
    };
    attempt(1);
  }, [pair, name, liteAddress, queryClient]);
  useEffect(() => {
    if (clearable && !cleanups.has(pair)) start();
  }, [clearable, pair, start]);
  return { phase: cleanups.get(pair), retry: start };
}

/** Debounce a value: the last one typed, once typing pauses. */
function useSettled<T>(value: T, ms: number): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), ms);
    return () => clearTimeout(timer);
  }, [value, ms]);
  return settled;
}

/** `liteAddress` is the SS58 lite account claiming the name; its own
 *  front-of-queue reservation counts as available. */
export function useUsernameAvailability(
  name: string,
  enabled = true,
  liteAddress: string,
): UsernameAvailability {
  const settled = useSettled(name, DEBOUNCE_MS);
  const valid = FULL_USERNAME.test(name);
  const query = useQuery<AvailabilityRead>({
    queryKey: [...usernameAvailabilityKey(settled), liteAddress],
    enabled: enabled && FULL_USERNAME.test(settled),
    retry: false,
    staleTime: 15_000,
    refetchInterval: (current) =>
      current.state.data?.clearable === true && cleanups.get(cleanupPair(settled, liteAddress)) === "done"
        ? AFTER_CLEANUP_POLL_MS
        : false,
    queryFn: ({ signal }) =>
      runBoundedChainRead(signal, (childSignal) =>
        readAvailability(settled, liteAddress, childSignal),
      ),
  });
  const clearable = enabled && query.data?.clearable === true;
  const cleanup = useExpiredReservationCleanup(settled, liteAddress, clearable);

  if (name === "") return { status: "idle" };
  if (!valid) return { status: "invalid" };
  if (!enabled) return { status: "idle" };
  if (
    settled !== name ||
    query.isPending ||
    cleanup.phase === "running" ||
    (clearable && cleanup.phase === "done")
  ) {
    return { status: "checking", name };
  }
  if (query.error != null) {
    return { status: "error", name, retry: () => void query.refetch() };
  }
  if (clearable && cleanup.phase === "failed") {
    return { status: "error", name, retry: cleanup.retry };
  }
  return query.data?.taken === true ? { status: "taken", name } : { status: "available", name };
}
