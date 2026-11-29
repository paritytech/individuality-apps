// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/** Issue 35: host storage that never answers a read must not hold the late
 *  upload (or its boot report) forever. */
import { afterEach, beforeEach, expect, it, vi } from "vitest"

vi.mock("../host/storage", () => ({
  readStoredString: () => new Promise(() => {}),
  tryReadStoredString: () => new Promise(() => {}),
  writeStoredString: async () => {},
}))
vi.mock("../debug/telemetry", () => ({
  buildLogsExport: vi.fn(async () => ({ json: "{}", count: 0, filename: "x.json" })),
  stopPersistingLog: vi.fn(),
  releasePersistedLogBefore: vi.fn(async () => {}),
}))

import { uploadLateGameLog } from "./game-log"

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

it("settles the late upload when the host-storage reads never answer", async () => {
  let settled = false
  void uploadLateGameLog().then(
    () => (settled = true),
    () => (settled = true),
  )
  await vi.advanceTimersByTimeAsync(10_000)
  expect(settled).toBe(true)
})
