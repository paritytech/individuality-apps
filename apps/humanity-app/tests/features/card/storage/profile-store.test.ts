// @vitest-environment jsdom
// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  EMPTY_PROFILE,
  profileIsSet,
  readProfile,
  resetProfileStoreForTests,
  writeProfile,
} from "@features/card/storage/profile-store.ts";

const ALICE = "5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY";
const BOB = "5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty";

beforeEach(() => {
  resetProfileStoreForTests();
  window.localStorage.clear();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("profile-store", () => {
  it("keeps one profile per account across visits", () => {
    expect(readProfile(ALICE)).toEqual(EMPTY_PROFILE);
    writeProfile(ALICE, { displayName: "Ada", photoUrl: "data:image/jpeg;base64,AA", avatarCid: "bafkavatar" });
    resetProfileStoreForTests();
    expect(readProfile(ALICE)).toEqual({
      displayName: "Ada",
      photoUrl: "data:image/jpeg;base64,AA",
      avatarCid: "bafkavatar",
    });
    expect(readProfile(BOB)).toEqual(EMPTY_PROFILE);
  });

  it("counts a photo or a name as set", () => {
    expect(profileIsSet(EMPTY_PROFILE)).toBe(false);
    expect(profileIsSet({ ...EMPTY_PROFILE, displayName: "Ada" })).toBe(true);
    expect(profileIsSet({ ...EMPTY_PROFILE, photoUrl: "data:image/jpeg;base64,AA" })).toBe(true);
  });

  it("stays quiet when storage is blocked", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    expect(readProfile(ALICE)).toEqual(EMPTY_PROFILE);
    expect(() => writeProfile(ALICE, { ...EMPTY_PROFILE, displayName: "Ada" })).not.toThrow();
    expect(readProfile(ALICE).displayName).toBe("Ada");
  });
});
