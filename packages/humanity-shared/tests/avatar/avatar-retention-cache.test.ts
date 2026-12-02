// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import { beforeEach, describe, expect, it } from "vitest";

import {
  AVATAR_RETENTION_KEY,
  readAvatarRetention,
  writeAvatarRetention,
  type AvatarRetentionRecord,
} from "@humanity/shared/avatar/avatar-retention-cache.ts";
import { getLocalKvStore, resetLocalKvStore } from "@humanity/shared/storage/local-kv.ts";

const DIGEST = `0x${"ab".repeat(32)}` as const;

const record: AvatarRetentionRecord = {
  name: "dave",
  digest: DIGEST,
  state: "retained",
  retainedThroughBlock: 202_600,
  checkedAtMs: 1_000,
  nextCheckAtMs: 9_000,
};

describe("avatar retention cache", () => {
  beforeEach(() => {
    resetLocalKvStore();
  });

  it("reads nothing before the first write", async () => {
    expect(await readAvatarRetention()).toBeNull();
  });

  it("round-trips a record", async () => {
    await writeAvatarRetention(record);
    expect(await readAvatarRetention()).toEqual(record);
  });

  it("round-trips a record with no avatar", async () => {
    const none: AvatarRetentionRecord = { ...record, digest: null, state: "none", retainedThroughBlock: null };
    await writeAvatarRetention(none);
    expect(await readAvatarRetention()).toEqual(none);
  });

  it("reads a malformed value as no record", async () => {
    const store = await getLocalKvStore();
    const stored = { version: 1, ...record };
    const malformed: unknown[] = [
      { ...stored, version: 2 },
      { ...stored, name: ["dave"] },
      { ...stored, name: "" },
      { ...stored, digest: "0xab" },
      { ...stored, digest: undefined },
      { ...stored, state: "fresh" },
      { ...stored, retainedThroughBlock: "202600" },
      { ...stored, checkedAtMs: -1 },
      { ...stored, nextCheckAtMs: 1.5 },
      "not a record",
      null,
    ];
    for (const value of malformed) {
      await store.setJSON(AVATAR_RETENTION_KEY, value);
      expect(await readAvatarRetention()).toBeNull();
    }
    await store.set(AVATAR_RETENTION_KEY, "not json");
    expect(await readAvatarRetention()).toBeNull();
  });
});
