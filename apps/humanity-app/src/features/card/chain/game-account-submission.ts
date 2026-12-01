// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/** Membership and weekly renewal both sign as the game account. PAPI reads
 * its nonce when submission starts. Queue the next submission until the
 * first transaction watcher settles. */
export async function withGameAccountSubmission<T>(
  account: string,
  submit: () => Promise<T>,
  signal?: AbortSignal,
): Promise<T> {
  let acquired = false;
  try {
    // Hosts without Web Locks only support manual weekly registration.
    if (!navigator.locks) return submit();
    return await navigator.locks.request(`humanity.game-account-submit.${account}`, { signal }, () => {
      acquired = true;
      return submit();
    });
  } catch (error) {
    // An embedded host can expose Web Locks but deny access. Membership
    // still works there. A failure inside submit must never replay a call.
    if (!acquired && !signal && error instanceof DOMException && error.name === "SecurityError") return submit();
    throw error;
  }
}
