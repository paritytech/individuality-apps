// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import { beforeEach, describe, expect, it, vi } from "vitest"

const disk = vi.hoisted(() => ({ value: null as string | null, readFails: false, writeFails: false, writes: 0 }))
vi.mock("./host/storage", () => ({
  tryReadStoredString: async () => (disk.readFails ? { ok: false } : { ok: true, value: disk.value }),
  writeStoredString: async (_: string, value: string) => {
    await new Promise((resolve) => setTimeout(resolve, 1))
    if (disk.writeFails) throw new Error("storage gone")
    disk.writes += 1
    disk.value = value
  },
}))
import { leaveCheckpoint, readCheckpoint, resetCheckpointForTest, saveCheckpoint } from "./checkpoint-store"

beforeEach(() => {
  Object.assign(disk, { value: null, readFails: false, writeFails: false, writes: 0 })
  resetCheckpointForTest()
})
const reopened = async () => {
  await readCheckpoint()
  resetCheckpointForTest()
  return readCheckpoint()
}

describe("the checkpoint over a closed app", () => {
  it("comes back at the furthest step, whatever order the writes were asked in", async () => {
    void saveCheckpoint(7, "draw", 100)
    void saveCheckpoint(7, "collectables")
    void saveCheckpoint(7, "draw")
    expect(await reopened()).toMatchObject({ game: 7, step: "collectables", gameAt: 100 })
  })
  it("closing the book and then leaving is done, not left", async () => {
    void saveCheckpoint(7, "collectables")
    void saveCheckpoint(7, "done")
    void leaveCheckpoint(7)
    const back = await reopened()
    expect(back).toMatchObject({ step: "done" })
    expect(back).not.toHaveProperty("left")
  })
  it("leaves the record's own game when the page never knew it", async () => {
    void saveCheckpoint(7, "collectables")
    void leaveCheckpoint(undefined)
    expect(await reopened()).toMatchObject({ game: 7, left: true })
  })
  it("writes nothing for no game or no change", async () => {
    await saveCheckpoint(undefined, "draw")
    await saveCheckpoint(-1, "draw")
    await leaveCheckpoint(7)
    expect(disk.writes).toBe(0)
    await saveCheckpoint(7, "draw")
    await saveCheckpoint(7, "draw")
    expect(disk.writes).toBe(1)
  })
  it("a failed read is asked again, and a failed write stops nothing", async () => {
    disk.value = JSON.stringify({ game: 7, step: "draw", at: Math.floor(Date.now() / 1000) })
    disk.readFails = true
    expect(await readCheckpoint()).toBeNull()
    disk.readFails = false
    expect(await readCheckpoint()).toMatchObject({ game: 7 })
    disk.writeFails = true
    await saveCheckpoint(7, "collectables")
    expect(await readCheckpoint()).toMatchObject({ step: "collectables" })
    disk.writeFails = false
    await saveCheckpoint(7, "done")
    expect(await reopened()).toMatchObject({ step: "done" })
  })
})
