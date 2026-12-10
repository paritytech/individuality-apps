// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import type { CommonSignerTxCreator } from "@polkadot-api/signers-common";
import type { TxChainDefinition, TxPayloadV1 } from "@polkadot-api/tx-creator";

export const SIGNING_MARGIN_MS = 30_000;
const SUBMISSION_TIMEOUT_MS = 120_000;

interface SubmissionDeadline {
  submissionEndsAt: number;
  check(): void;
  closeAt(time: number): void;
}

export function gameAccountLockName(account: string): string {
  return "humanity.game-account-submit." + account;
}

/** Bound the wait for the account, the work under its lock and unanswered host calls. */
export async function withGameAccountSubmission<T>(
  account: string, submit: (signal: AbortSignal, deadline: SubmissionDeadline) => Promise<T>, parent?: AbortSignal,
  weekly?: { closesAt: number },
): Promise<T> {
  const controller = new AbortController();
  const signal = parent ? AbortSignal.any([parent, controller.signal]) : controller.signal;
  const timeout = () => controller.abort(new Error("Account submission timed out"));
  let closesAt = weekly?.closesAt ?? Infinity;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = {
    submissionEndsAt: Date.now() + SUBMISSION_TIMEOUT_MS,
    check() {
      if (Date.now() >= Math.min(closesAt, deadline.submissionEndsAt)) timeout();
      signal.throwIfAborted();
    },
    closeAt(time: number) {
      if (time < closesAt) {
        closesAt = time;
        armTimer();
      }
      deadline.check();
    },
  };
  function armTimer() {
    clearTimeout(timer);
    timer = setTimeout(timeout, Math.max(0, Math.min(closesAt, deadline.submissionEndsAt) - Date.now()));
  }
  armTimer();
  try {
    deadline.check();
    return await navigator.locks.request(gameAccountLockName(account), { signal }, async () => {
      deadline.check();
      if (weekly) {
        deadline.submissionEndsAt = Date.now() + SUBMISSION_TIMEOUT_MS;
        armTimer();
      }
      try {
        const result = await untilSubmissionStops(signal, () => submit(signal, deadline));
        deadline.check();
        return result;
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
  before?: (payload: TxPayloadV1) => void | Promise<void>, after?: () => Promise<void>,
  check = () => signal.throwIfAborted(),
): CommonSignerTxCreator {
  return Object.assign(async <Chain extends TxChainDefinition>(...args: Parameters<typeof signer<Chain>>) => {
    check();
    if (!args[3]) await before?.(args[0]);
    check();
    const result = await signer<Chain>(...args);
    check();
    if (!args[3]) await after?.();
    check();
    return result;
  }, { publicKey: signer.publicKey, signBytes: signer.signBytes.bind(signer) });
}
