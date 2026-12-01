// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import type { CommonSignerTxCreator } from "@polkadot-api/signers-common";
import type { TxChainDefinition } from "@polkadot-api/tx-creator";

const SUBMISSION_TIMEOUT_MS = 120_000;

/** One transaction for this account, including its last checks and the host's
 * answer. Discard late answers even when a host call ignores cancellation. */
export async function withGameAccountSubmission<T>(
  account: string, submit: (signal: AbortSignal, deadline: number) => Promise<T>, parent?: AbortSignal,
  deadlineFrom: "request" | "acquisition" = "request",
): Promise<T> {
  const controller = new AbortController();
  const signal = parent ? AbortSignal.any([parent, controller.signal]) : controller.signal;
  const timeout = () => controller.abort(new Error("Account submission timed out"));
  // Bound the queue even when a different tab holds the lock indefinitely.
  let deadline = Date.now() + SUBMISSION_TIMEOUT_MS;
  let timer = setTimeout(timeout, SUBMISSION_TIMEOUT_MS);
  try {
    signal.throwIfAborted();
    return await navigator.locks.request("humanity.game-account-submit." + account, { signal }, async () => {
      signal.throwIfAborted();
      if (deadlineFrom === "acquisition") {
        clearTimeout(timer);
        deadline = Date.now() + SUBMISSION_TIMEOUT_MS;
        timer = setTimeout(timeout, SUBMISSION_TIMEOUT_MS);
      }
      try {
        return await untilSubmissionStops(signal, () => submit(signal, deadline));
      } finally {
        controller.abort();
      }
    });
  } finally {
    clearTimeout(timer);
  }
}

/** Stop waiting when this attempt ends. A host operation already in flight
 * can still finish, so callers must check the signal before their next write. */
export async function untilSubmissionStops<T>(signal: AbortSignal, run: () => Promise<T>): Promise<T> {
  signal.throwIfAborted();
  const stopped = Promise.withResolvers<never>();
  const abort = () => stopped.reject(signal.reason);
  signal.addEventListener("abort", abort, { once: true });
  try {
    return await Promise.race([run(), stopped.promise]);
  } finally {
    signal.removeEventListener("abort", abort);
  }
}

/** Only a real, still-authorized signature may leave the account lock. The
 * host signer resolves nonce and mortality from the chain as usual. */
export function guardedAccountSigner(
  signer: CommonSignerTxCreator, signal: AbortSignal,
  before?: () => void | Promise<void>, after?: () => Promise<void>,
): CommonSignerTxCreator {
  return Object.assign(async <Chain extends TxChainDefinition>(...args: Parameters<typeof signer<Chain>>) => {
    signal.throwIfAborted();
    if (!args[3]) await before?.();
    signal.throwIfAborted();
    const result = await signer<Chain>(...args);
    signal.throwIfAborted();
    if (!args[3]) await after?.();
    signal.throwIfAborted();
    return result;
  }, { publicKey: signer.publicKey, signBytes: signer.signBytes.bind(signer) });
}
