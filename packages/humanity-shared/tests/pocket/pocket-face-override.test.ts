// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import { beforeEach, describe, expect, it } from "vitest";

import {
  POCKET_FACE_OVERRIDE_KEY,
  readPocketFaceOverride,
  writePocketFaceOverride,
} from "@humanity/shared/pocket/pocket-face-override.ts";
import { getLocalKvStore, resetLocalKvStore } from "@humanity/shared/storage/local-kv.ts";

describe("pocket face override", () => {
  beforeEach(() => {
    resetLocalKvStore();
  });

  it("round-trips a simulated standing through product storage", async () => {
    await writePocketFaceOverride({ stage: "candidate", score: 4, threshold: 10 });

    expect(await readPocketFaceOverride()).toEqual({ stage: "candidate", score: 4, threshold: 10 });
  });

  it("clears the slot when the panel goes back to chain", async () => {
    await writePocketFaceOverride({ stage: "suspended", restoring: false, tenureGames: null });
    await writePocketFaceOverride(null);

    expect(await readPocketFaceOverride()).toBeNull();
    expect(await (await getLocalKvStore()).get(POCKET_FACE_OVERRIDE_KEY)).toBeNull();
  });

  it("keeps a tenure that is a count of games and reads anything else as not known", async () => {
    const store = await getLocalKvStore();
    await store.setJSON(POCKET_FACE_OVERRIDE_KEY, { stage: "suspended", restoring: false, tenureGames: 52 });
    expect(await readPocketFaceOverride()).toEqual({ stage: "suspended", restoring: false, tenureGames: 52 });
    await store.setJSON(POCKET_FACE_OVERRIDE_KEY, { stage: "member", mark: null, tenureGames: 0 });
    expect(await readPocketFaceOverride()).toEqual({ stage: "member", mark: null, tenureGames: 0 });

    for (const tenureGames of ["52", -1, null]) {
      await store.setJSON(POCKET_FACE_OVERRIDE_KEY, { stage: "member", mark: null, tenureGames });
      expect(await readPocketFaceOverride()).toEqual({ stage: "member", mark: null, tenureGames: null });
    }
  });

  it("reads a face stored with less than it carries as one that draws less", async () => {
    const store = await getLocalKvStore();
    await store.setJSON(POCKET_FACE_OVERRIDE_KEY, { stage: "member", mark: "at-risk" });
    expect(await readPocketFaceOverride()).toEqual({ stage: "member", mark: "at-risk", tenureGames: null });
    // a mark this build does not know is none, and a restore that is not said to be on its way is not
    await store.setJSON(POCKET_FACE_OVERRIDE_KEY, { stage: "member", mark: "gold", tenureGames: 3 });
    expect(await readPocketFaceOverride()).toEqual({ stage: "member", mark: null, tenureGames: 3 });
    await store.setJSON(POCKET_FACE_OVERRIDE_KEY, { stage: "suspended", tenureGames: 3 });
    expect(await readPocketFaceOverride()).toEqual({ stage: "suspended", restoring: false, tenureGames: 3 });
    await store.setJSON(POCKET_FACE_OVERRIDE_KEY, { stage: "candidate" });
    expect(await readPocketFaceOverride()).toEqual({ stage: "candidate", score: 0, threshold: 0 });
  });

  it("reads a value that is not a face state as no override", async () => {
    const store = await getLocalKvStore();
    await store.setJSON(POCKET_FACE_OVERRIDE_KEY, { stage: "gold-member" });
    expect(await readPocketFaceOverride()).toBeNull();
    // the shape of the builds before the standing
    await store.setJSON(POCKET_FACE_OVERRIDE_KEY, { kind: "member", weeks: 3, tenureGames: 3 });
    expect(await readPocketFaceOverride()).toBeNull();

    await store.set(POCKET_FACE_OVERRIDE_KEY, "not json");
    expect(await readPocketFaceOverride()).toBeNull();
  });
});
