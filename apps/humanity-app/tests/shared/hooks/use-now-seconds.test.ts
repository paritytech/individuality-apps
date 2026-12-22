// @vitest-environment jsdom
// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/** The home's wall clock: a page the host put away comes back with its
 *  timers held, so the clock is read again the moment the page is shown. */
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useNowSeconds } from "@shared/hooks/use-now-seconds.ts";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
  vi.setSystemTime(new Date("2026-12-24T19:00:10Z"));
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("useNowSeconds", () => {
  it("reads the clock again as the page is shown, without waiting for its next tick", () => {
    const hook = renderHook(() => useNowSeconds());
    const before = hook.result.current;
    // the host held the page for ten minutes: no timer ran
    vi.setSystemTime(new Date("2026-12-24T19:10:20Z"));
    expect(hook.result.current).toBe(before);
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    expect(hook.result.current).toBe(before + 610);
  });
});
