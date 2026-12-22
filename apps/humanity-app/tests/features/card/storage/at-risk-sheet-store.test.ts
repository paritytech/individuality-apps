// @vitest-environment jsdom
// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  answerAtRiskSheet,
  readAtRiskSheetAnswered,
  resetAtRiskSheetStoreForTests,
} from "@features/card/storage/at-risk-sheet-store.ts";

beforeEach(() => {
  resetAtRiskSheetStoreForTests();
  window.localStorage.clear();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("at-risk-sheet-store", () => {
  it("remembers the one game whose sheet was answered", () => {
    expect(readAtRiskSheetAnswered()).toBeNull();
    answerAtRiskSheet(42);
    resetAtRiskSheetStoreForTests();
    expect(readAtRiskSheetAnswered()).toBe(42);
    answerAtRiskSheet(43);
    expect(readAtRiskSheetAnswered()).toBe(43);
  });

  it("stays quiet when storage is blocked", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    expect(readAtRiskSheetAnswered()).toBeNull();
    expect(() => answerAtRiskSheet(1)).not.toThrow();
    expect(readAtRiskSheetAnswered()).toBe(1);
  });
});
