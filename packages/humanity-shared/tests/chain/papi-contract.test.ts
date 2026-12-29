// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * What the transaction watcher matches in papi by shape or by text, checked
 * against the installed packages, so a papi bump that changes it fails here
 * instead of silently turning a pool rejection back into "unknown".
 */
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

import { describe, expect, it } from "vitest";

import { InvalidTxError } from "polkadot-api";

import {
  BROADCAST_CAPACITY_MESSAGE,
  TransactionPoolRejection,
} from "@humanity/shared/chain/transaction-submission.ts";

describe("papi contract for pool rejections", () => {
  it("still raises the broadcast-capacity error with the text the watcher matches", () => {
    // Resolved the way polkadot-api itself resolves it: a transitive dependency.
    const fromPapi = createRequire(createRequire(import.meta.url).resolve("polkadot-api"));
    const entry = fromPapi.resolve("@polkadot-api/substrate-client");
    const source = readFileSync(join(dirname(entry), "transaction", "transaction.js"), "utf8");
    expect(source).toContain(JSON.stringify(BROADCAST_CAPACITY_MESSAGE));
  });

  it("still hangs the decoded validity error off InvalidTxError.error", () => {
    const error = new InvalidTxError({ type: "Invalid", value: { type: "Stale" } });
    expect((error as { error?: unknown }).error).toEqual({ type: "Invalid", value: { type: "Stale" } });
    expect(new TransactionPoolRejection("copy", error)).toMatchObject({ reason: "Invalid.Stale", retryable: true });
  });
});
