// @vitest-environment jsdom
// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/** The membership receipt survives releases: a record an older build wrote
 *  still reads, a malformed optional hint is dropped rather than the whole
 *  receipt, and every change wakes whoever waits on it, in this tab or another. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  clearPersonhoodRegistration,
  readPersonhoodRegistration,
  subscribePersonhoodRegistration,
  writePersonhoodRegistration,
} from "@features/card/storage/personhood-registration-store.ts";

const OWNER = "5Owner";
const CANDIDATE = "5Candidate";

/** The storage key, found by writing once: it carries the network scope. */
function storageKey(): string {
  writePersonhoodRegistration(OWNER, { status: "sending", candidate: CANDIDATE, at: 1 });
  return window.localStorage.key(0)!;
}

function storeRaw(record: object): void {
  window.localStorage.setItem(storageKey(), JSON.stringify({ version: 1, record }));
}

beforeEach(() => window.localStorage.clear());
afterEach(() => vi.restoreAllMocks());

describe("personhood registration store", () => {
  it.each([
    ["sending", { status: "sending", candidate: CANDIDATE, at: 10, nonce: 4 }],
    ["sent", { status: "sent", candidate: CANDIDATE, at: 10, txHash: "0xab", nonce: 4 }],
    ["stopped", { status: "stopped", candidate: CANDIDATE, at: 10, kind: "failed", attempts: 2, nonce: 4 }],
  ])("reads a %s record written by 0.25.0 unchanged", (_status, record) => {
    storeRaw(record);
    expect(readPersonhoodRegistration(OWNER)).toEqual(record);
  });

  it("keeps the retry hints on a failed stop", () => {
    const record = { status: "stopped", candidate: CANDIDATE, at: 10, kind: "failed", attempts: 1, notIncluded: true, retrySoon: true };
    storeRaw(record);
    expect(readPersonhoodRegistration(OWNER)).toEqual(record);
  });

  it.each([
    ["a non-true notIncluded", { kind: "failed", notIncluded: "yes", retrySoon: true }],
    ["notIncluded on a refusal", { kind: "refused", notIncluded: true, retrySoon: true }],
    ["retrySoon without notIncluded", { kind: "failed", retrySoon: true }],
    ["a non-true retrySoon", { kind: "failed", notIncluded: true, retrySoon: 1 }],
  ] as [string, { kind: string; notIncluded?: unknown; retrySoon?: unknown }][])("drops %s and keeps the receipt", (_label, hints) => {
    storeRaw({ status: "stopped", candidate: CANDIDATE, at: 10, attempts: 3, nonce: 4, ...hints });
    const read = readPersonhoodRegistration(OWNER);
    expect(read).toMatchObject({ status: "stopped", candidate: CANDIDATE, at: 10, attempts: 3, nonce: 4, kind: hints.kind });
    if (hints.notIncluded === true && hints.kind === "failed") expect(read).toMatchObject({ notIncluded: true });
    else expect(read).not.toHaveProperty("notIncluded");
    expect(read).not.toHaveProperty("retrySoon");
  });

  it("still refuses a receipt whose required fields are wrong", () => {
    storeRaw({ status: "sent", candidate: CANDIDATE, at: 10 });
    expect(readPersonhoodRegistration(OWNER)).toBeUndefined();
    window.localStorage.setItem(storageKey(), "{not json");
    expect(readPersonhoodRegistration(OWNER)).toBeUndefined();
  });

  it("wakes a subscriber on a write and a clear in this tab, and stops after unsubscribing", () => {
    const changed = vi.fn();
    const unsubscribe = subscribePersonhoodRegistration(OWNER, changed);
    writePersonhoodRegistration(OWNER, { status: "sending", candidate: CANDIDATE, at: 1 });
    clearPersonhoodRegistration(OWNER);
    expect(changed).toHaveBeenCalledTimes(2);
    writePersonhoodRegistration("5Other", { status: "sending", candidate: CANDIDATE, at: 1 });
    expect(changed).toHaveBeenCalledTimes(2);
    unsubscribe();
    writePersonhoodRegistration(OWNER, { status: "sending", candidate: CANDIDATE, at: 2 });
    expect(changed).toHaveBeenCalledTimes(2);
  });

  it("wakes a subscriber when another tab changes this owner's receipt or clears storage", () => {
    const key = storageKey();
    const changed = vi.fn();
    const unsubscribe = subscribePersonhoodRegistration(OWNER, changed);
    window.dispatchEvent(new StorageEvent("storage", { key }));
    window.dispatchEvent(new StorageEvent("storage", { key: null }));
    window.dispatchEvent(new StorageEvent("storage", { key: key.replace(OWNER, "5Other") }));
    expect(changed).toHaveBeenCalledTimes(2);
    unsubscribe();
    window.dispatchEvent(new StorageEvent("storage", { key }));
    expect(changed).toHaveBeenCalledTimes(2);
  });
});
