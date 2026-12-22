// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import { describe, expect, it, vi } from "vitest"
import type { JSONStorage } from "./game-registration-store"
import { MAX_CLOCK_SKEW_MS } from "./game-registration"
import {
  HUMANITY_RESTORE_KEY,
  RESTORE_SENDING_TTL_MS,
  RESTORE_SENT_TTL_MS,
  liveRestoreMark,
  parseRestoreMarks,
  restoreMarkStore,
} from "./restore-mark"

const NOW = 1_800_000_000_000
const PREVIEW = { genesis: "0xAb01", account: "5Fgame" }
const PASEO = { genesis: "0xcd02", account: "5Fgame" }

function fakeStorage(initial?: unknown): JSONStorage & { values: Map<string, unknown> } {
  const values = new Map<string, unknown>(initial === undefined ? [] : [[HUMANITY_RESTORE_KEY, initial]])
  return {
    values,
    readJSON: vi.fn(async (key: string) => values.get(key) ?? null),
    writeJSON: vi.fn(async (key: string, value: unknown) => void values.set(key, value)),
  }
}

describe("the restore mark", () => {
  it("is read for one network and one account", () => {
    const stored = { "0xab01": { account: "5Fgame", phase: "sending", at: NOW } }
    expect(liveRestoreMark(stored, PREVIEW, NOW)).toEqual({ account: "5Fgame", phase: "sending", at: NOW })
    expect(liveRestoreMark(stored, PASEO, NOW)).toBeNull()
    expect(liveRestoreMark(stored, { ...PREVIEW, account: "5Fother" }, NOW)).toBeNull()
  })

  it("is read on any network for a reader that cannot name its own, which holds rather than signs", () => {
    const stored = { "0xcd02": { account: "5Fgame", phase: "sent", at: NOW } }
    expect(liveRestoreMark(stored, { account: "5Fgame" }, NOW)).not.toBeNull()
    expect(liveRestoreMark(stored, { account: "5Fother" }, NOW)).toBeNull()
  })

  it("counts each phase for its lifetime only, so a Humanity stopped mid-send never holds the sign-ups for long", () => {
    const sending = { "0xab01": { account: "5Fgame", phase: "sending", at: NOW } }
    const sent = { "0xab01": { account: "5Fgame", phase: "sent", at: NOW } }
    expect(liveRestoreMark(sending, PREVIEW, NOW + RESTORE_SENDING_TTL_MS)).not.toBeNull()
    expect(liveRestoreMark(sending, PREVIEW, NOW + RESTORE_SENDING_TTL_MS + 1)).toBeNull()
    expect(liveRestoreMark(sent, PREVIEW, NOW + RESTORE_SENT_TTL_MS)).not.toBeNull()
    expect(liveRestoreMark(sent, PREVIEW, NOW + RESTORE_SENT_TTL_MS + 1)).toBeNull()
    // the sending phase covers a signer prompt and the watch to the block
    expect(RESTORE_SENDING_TTL_MS).toBeGreaterThan(RESTORE_SENT_TTL_MS)
  })

  it("does not count a mark from too far ahead of the reader's clock", () => {
    const stored = { "0xab01": { account: "5Fgame", phase: "sending", at: NOW + MAX_CLOCK_SKEW_MS + 1 } }
    expect(liveRestoreMark(stored, PREVIEW, NOW)).toBeNull()
  })

  it("reads nothing from what is not a mark, and leaves out an entry that does not parse", () => {
    for (const stored of [null, undefined, "sending", 3, [], true]) expect(parseRestoreMarks(stored)).toEqual({})
    expect(
      parseRestoreMarks({
        "0xAB01": { account: "5Fgame", phase: "sent", at: NOW },
        preview: { account: "5Fgame", phase: "sent", at: NOW },
        "0x02": { account: "", phase: "sent", at: NOW },
        "0x03": { account: "5Fgame", phase: "landed", at: NOW },
        "0x04": { account: "5Fgame", phase: "sent", at: Number.NaN },
      }),
    ).toEqual({ "0xab01": { account: "5Fgame", phase: "sent", at: NOW } })
  })
})

describe("the restore mark store", () => {
  it("marks, moves the phase on and clears one network, leaving the others", async () => {
    const storage = fakeStorage({ "0xcd02": { account: "5Fgame", phase: "sent", at: NOW } })
    const store = restoreMarkStore(async () => storage)
    await store.mark(PREVIEW, "sending", NOW)
    expect(await store.read(PREVIEW, NOW)).toEqual({ account: "5Fgame", phase: "sending", at: NOW })
    await store.mark(PREVIEW, "sent", NOW + 5_000)
    expect(await store.read(PREVIEW, NOW + 5_000)).toEqual({ account: "5Fgame", phase: "sent", at: NOW + 5_000 })
    await store.clear(PREVIEW)
    expect(await store.read(PREVIEW, NOW)).toBeNull()
    expect(await store.read(PASEO, NOW)).not.toBeNull()
  })

  it("reads none and writes nothing without storage, or with a reader only", async () => {
    expect(await restoreMarkStore(async () => null).read(PREVIEW, NOW)).toBeNull()
    const reader: JSONStorage = { readJSON: vi.fn(async () => null) }
    await restoreMarkStore(async () => reader).mark(PREVIEW, "sending", NOW)
    expect(reader.readJSON).not.toHaveBeenCalled()
  })
})
