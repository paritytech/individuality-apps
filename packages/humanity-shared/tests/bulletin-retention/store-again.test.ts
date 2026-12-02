// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import { Blake2256 } from "@polkadot-api/substrate-bindings";
import { toHex } from "polkadot-api/utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { LOOKUP_TIMEOUT_MS, storeAgain } from "@humanity/shared/bulletin-retention/store-again.ts";
import type { PreimageManager } from "@humanity/shared/chain/host-api.ts";

const BYTES = Uint8Array.from([1, 2, 3, 4, 5]);
const DIGEST = toHex(Blake2256(BYTES)) as `0x${string}`;
const MAX_BYTES = 1024;

/** A fake preimage manager: what its lookup answers, in order, and what its submit does. */
function fakePreimages(options: {
  answers?: (Uint8Array | null)[];
  submit?: (bytes: Uint8Array) => Promise<string>;
  lookupThrows?: boolean;
}) {
  const calls = {
    lookups: [] as string[],
    submitted: [] as Uint8Array[],
    unsubscribed: 0,
    interrupt: undefined as (() => void) | undefined,
  };
  const preimages: PreimageManager = {
    lookup: (key, callback) => {
      calls.lookups.push(key);
      if (options.lookupThrows) throw new Error("no transport");
      for (const answer of options.answers ?? []) callback(answer);
      return {
        unsubscribe: () => {
          calls.unsubscribed += 1;
        },
        onInterrupt: (onInterrupt) => {
          calls.interrupt = onInterrupt;
          return () => undefined;
        },
      };
    },
    submit: (bytes) => {
      calls.submitted.push(bytes);
      return (options.submit ?? (() => Promise.resolve(DIGEST)))(bytes) as ReturnType<PreimageManager["submit"]>;
    },
  };
  return { preimages, calls };
}

describe("storeAgain", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("submits the bytes that the lookup delivers and ends the lookup", async () => {
    const { preimages, calls } = fakePreimages({ answers: [null, BYTES] });
    expect(await storeAgain(DIGEST, preimages, MAX_BYTES)).toEqual({ ok: true });
    expect(calls.lookups).toEqual([DIGEST]);
    expect(calls.submitted).toEqual([BYTES]);
    expect(calls.unsubscribed).toBe(1);
  });

  it("accepts a key that differs from the digest only in letter case", async () => {
    const { preimages } = fakePreimages({ answers: [BYTES], submit: () => Promise.resolve(DIGEST.toUpperCase().replace("0X", "0x")) });
    expect(await storeAgain(DIGEST, preimages, MAX_BYTES)).toEqual({ ok: true });
  });

  it("fails when no bytes arrive in time, without a submit", async () => {
    const { preimages, calls } = fakePreimages({ answers: [null] });
    const outcome = storeAgain(DIGEST, preimages, MAX_BYTES);
    await vi.advanceTimersByTimeAsync(LOOKUP_TIMEOUT_MS);
    expect(await outcome).toEqual({ ok: false, reason: "the host did not deliver the bytes" });
    expect(calls.submitted).toHaveLength(0);
    expect(calls.unsubscribed).toBe(1);
  });

  it("fails when the host interrupts the lookup or the lookup throws", async () => {
    const interrupted = fakePreimages({ answers: [] });
    const outcome = storeAgain(DIGEST, interrupted.preimages, MAX_BYTES);
    interrupted.calls.interrupt?.();
    expect((await outcome).ok).toBe(false);

    const thrown = fakePreimages({ lookupThrows: true });
    expect((await storeAgain(DIGEST, thrown.preimages, MAX_BYTES)).ok).toBe(false);
    expect(thrown.calls.submitted).toHaveLength(0);
  });

  it("does not submit bytes that do not match the content hash", async () => {
    const { preimages, calls } = fakePreimages({ answers: [Uint8Array.from([9, 9, 9])] });
    const outcome = await storeAgain(DIGEST, preimages, MAX_BYTES);
    expect(outcome).toEqual({ ok: false, reason: "the bytes the host delivered do not match the content hash" });
    expect(calls.submitted).toHaveLength(0);
  });

  it("submits a blob of the size limit, and not a larger one", async () => {
    const atLimit = new Uint8Array(MAX_BYTES);
    const fits = fakePreimages({ answers: [atLimit], submit: (bytes) => Promise.resolve(toHex(Blake2256(bytes))) });
    expect(await storeAgain(toHex(Blake2256(atLimit)) as `0x${string}`, fits.preimages, MAX_BYTES)).toEqual({ ok: true });

    const large = new Uint8Array(MAX_BYTES + 1);
    const { preimages, calls } = fakePreimages({ answers: [large] });
    const outcome = await storeAgain(toHex(Blake2256(large)) as `0x${string}`, preimages, MAX_BYTES);
    expect(outcome).toEqual({ ok: false, reason: `the blob is ${MAX_BYTES + 1} bytes, over the limit` });
    expect(calls.submitted).toHaveLength(0);
  });

  it("reports why the host did not store the blob", async () => {
    const { preimages } = fakePreimages({ answers: [BYTES], submit: () => Promise.reject(new Error("Rejected")) });
    expect(await storeAgain(DIGEST, preimages, MAX_BYTES)).toEqual({
      ok: false,
      reason: "the host did not store the blob: Rejected",
    });
  });

  it("fails when the host stores the bytes under another key", async () => {
    const { preimages } = fakePreimages({ answers: [BYTES], submit: () => Promise.resolve(`0x${"00".repeat(32)}`) });
    expect(await storeAgain(DIGEST, preimages, MAX_BYTES)).toEqual({
      ok: false,
      reason: "the host stored the blob under a key that is not its content hash",
    });
  });
});
