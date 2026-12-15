// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it } from "vitest"
import { artifactPageEndpoint, nextRotation, rotationFromPages, type RotationMarker } from "./rotation-sequence.mts"

describe("nextRotation", () => {
  it("starts at A and alternates from the newest retained same-network play marker", () => {
    expect(nextRotation([], 20, "previewnet")).toEqual({ half: "A", runNumber: 20 })
    expect(nextRotation([{ name: "e2e-rotation-play-previewnet-10-A", workflow_run: { id: 10 } }], 20, "previewnet")).toEqual({ half: "B", runNumber: 20 })
    expect(nextRotation([
      { name: "e2e-rotation-play-previewnet-10-A", workflow_run: { id: 10 } },
      { name: "e2e-rotation-play-previewnet-13-B", workflow_run: { id: 13 } },
    ], 20, "previewnet")).toEqual({ half: "A", runNumber: 20 })
  })

  it("keeps a rerun on its own recorded half and ignores other networks", () => {
    const markers = [
      { name: "e2e-rotation-play-previewnet-10-A", workflow_run: { id: 10 } },
      { name: "e2e-rotation-play-paseo-next-v2-19-B", workflow_run: { id: 19 } },
      { name: "e2e-rotation-play-previewnet-20-B", workflow_run: { id: 20 } },
    ]
    expect(nextRotation(markers, 20, "previewnet")).toEqual({ half: "B", runNumber: 20 })
  })

  it("does not drift when older markers expire", () => {
    const newest = { name: "e2e-rotation-play-previewnet-90-B", workflow_run: { id: 90 } }
    expect(nextRotation([newest], 100, "previewnet")).toEqual(nextRotation([
      { name: "e2e-rotation-play-previewnet-1-A", workflow_run: { id: 1 } }, newest,
    ], 100, "previewnet"))
  })

  it("the workflow defaults to rotate and records play decisions, not dispatches", () => {
    const workflow = readFileSync(resolve(__dirname, "../../.github/workflows/e2e-live.yml"), "utf8")
    expect(workflow).toMatch(/bots:[\s\S]*?default: "rotate"/)
    expect(workflow).not.toContain("gh api --paginate --slurp")
    expect(workflow).toContain("run: npx tsx scripts/e2e-live/rotation-sequence.mts")
    expect(workflow).toContain("e2e-rotation-play-${{ inputs.network || 'previewnet' }}-${{ github.run_id }}-${{ steps.rotation.outputs.rotation_half }}")
    expect(workflow).toContain("steps.final.outputs.decision == 'play' && inputs.bots == 'rotate'")
  })
})

const marker = (network: string, run: number, half: "A" | "B"): RotationMarker => ({ name: `e2e-rotation-play-${network}-${run}-${half}`, workflow_run: { id: run } })
const filler: RotationMarker = { name: "e2e-live-1-gather", workflow_run: { id: 1 } }
const quiet = { pageSize: 2, waitsMs: [0, 0, 0], sleep: async () => {}, log: () => {} }

function pagedReader(pages: RotationMarker[][], failures: Record<number, number> = {}) {
  const asked: number[] = []
  const left = { ...failures }
  const readPage = (page: number): RotationMarker[] => {
    asked.push(page)
    if ((left[page] ?? 0) > 0) {
      left[page] -= 1
      throw new Error("unexpected end of JSON input")
    }
    return pages[page - 1] ?? []
  }
  return { asked, readPage }
}

describe("rotationFromPages", () => {
  it("stops at the first page holding a same-network marker at or below the current run", async () => {
    // Given
    const pages = [[marker("previewnet", 10, "A"), filler], [filler, filler], [filler]]
    const reader = pagedReader(pages)

    // When
    const result = await rotationFromPages(reader.readPage, 20, "previewnet", quiet)

    // Then
    expect(result).toEqual({ half: "B", runNumber: 20, pagesRead: 1, markerFound: true })
    expect(reader.asked).toEqual([1])
    expect({ half: result.half, runNumber: result.runNumber }).toEqual(nextRotation(pages.flat(), 20, "previewnet"))
  })

  it("reads past a page of other artifacts and decides on the newest marker", async () => {
    // Given
    const pages = [[filler, filler], [marker("previewnet", 13, "B"), filler], [marker("previewnet", 10, "A"), filler], [filler]]
    const reader = pagedReader(pages)

    // When
    const result = await rotationFromPages(reader.readPage, 20, "previewnet", quiet)

    // Then
    expect(result).toEqual({ half: "A", runNumber: 20, pagesRead: 2, markerFound: true })
    expect(reader.asked).toEqual([1, 2])
    expect({ half: result.half, runNumber: result.runNumber }).toEqual(nextRotation(pages.flat(), 20, "previewnet"))
  })

  it("does not stop on a marker of another network", async () => {
    // Given
    const pages = [[marker("paseo-next-v2", 19, "B"), filler], [marker("previewnet", 10, "A"), filler], [filler]]
    const reader = pagedReader(pages)

    // When
    const result = await rotationFromPages(reader.readPage, 20, "previewnet", quiet)

    // Then
    expect(result).toEqual({ half: "B", runNumber: 20, pagesRead: 2, markerFound: true })
    expect(reader.asked).toEqual([1, 2])
    expect({ half: result.half, runNumber: result.runNumber }).toEqual(nextRotation(pages.flat(), 20, "previewnet"))
  })

  it("keeps a rerun on its own recorded half when the marker of a newer run comes first", async () => {
    // Given
    const pages = [[marker("previewnet", 30, "A"), filler], [marker("previewnet", 20, "B"), filler], [filler]]
    const reader = pagedReader(pages)

    // When
    const result = await rotationFromPages(reader.readPage, 20, "previewnet", quiet)

    // Then
    expect(result).toEqual({ half: "B", runNumber: 20, pagesRead: 2, markerFound: true })
    expect(reader.asked).toEqual([1, 2])
    expect({ half: result.half, runNumber: result.runNumber }).toEqual(nextRotation(pages.flat(), 20, "previewnet"))
  })

  it("starts at A after reading every page when no marker exists", async () => {
    // Given
    const pages = [[filler, filler], [filler, filler], [filler]]
    const reader = pagedReader(pages)

    // When
    const result = await rotationFromPages(reader.readPage, 20, "previewnet", quiet)

    // Then
    expect(result).toEqual({ half: "A", runNumber: 20, pagesRead: 3, markerFound: false })
    expect(reader.asked).toEqual([1, 2, 3])
    expect({ half: result.half, runNumber: result.runNumber }).toEqual(nextRotation(pages.flat(), 20, "previewnet"))
  })

  it("retries a page GitHub dropped and answers as a clean read does", async () => {
    // Given
    const pages = [[filler, filler], [marker("previewnet", 13, "B"), filler], [marker("previewnet", 10, "A"), filler], [filler]]
    const reader = pagedReader(pages, { 2: 1 })
    const lines: string[] = []

    // When
    const result = await rotationFromPages(reader.readPage, 20, "previewnet", { ...quiet, log: (line: string) => lines.push(line) })

    // Then
    expect(result).toEqual({ half: "A", runNumber: 20, pagesRead: 2, markerFound: true })
    expect(reader.asked).toEqual([1, 2, 2])
    expect(lines.filter((line) => line.includes("artifact page 2 failed (attempt 1 of 4), retrying in"))).toHaveLength(1)
    expect({ half: result.half, runNumber: result.runNumber }).toEqual(nextRotation(pages.flat(), 20, "previewnet"))
  })

  it("fails loudly after four failed attempts at one page", async () => {
    // Given
    const reader = pagedReader([[marker("previewnet", 10, "A"), filler]], { 1: Number.POSITIVE_INFINITY })
    const slept: number[] = []

    // When
    const result = rotationFromPages(reader.readPage, 20, "previewnet", { pageSize: 2, sleep: async (ms: number) => { slept.push(ms) }, log: () => {} })

    // Then
    await expect(result).rejects.toThrow("artifact page 1 failed after 4 attempts: unexpected end of JSON input")
    expect(reader.asked).toEqual([1, 1, 1, 1])
    expect(slept).toEqual([5_000, 15_000, 30_000])
  })

  it("warns with the last line of a failed gh call", async () => {
    // Given
    let calls = 0
    const readPage = (): RotationMarker[] => {
      calls += 1
      if (calls === 1) throw new Error("Command failed: gh api x\nunexpected end of JSON input\n")
      return [marker("previewnet", 10, "A"), filler]
    }
    const lines: string[] = []

    // When
    await rotationFromPages(readPage, 20, "previewnet", { ...quiet, log: (line: string) => lines.push(line) })

    // Then
    expect(lines).toHaveLength(1)
    expect(lines[0]).toMatch(/retrying in 0s: unexpected end of JSON input$/)
  })

  it("rejects a current run id that is not a positive whole number before reading any page", async () => {
    // Given
    const reader = pagedReader([[marker("previewnet", 10, "A"), filler]])

    // When
    const result = rotationFromPages(reader.readPage, Number.NaN, "previewnet", quiet)

    // Then
    await expect(result).rejects.toThrow("current GitHub run id must be a positive whole number")
    expect(reader.asked).toEqual([])
  })

  it("reads on past a full page of 100 artifacts", async () => {
    // Given
    const pages = [Array.from({ length: 100 }, () => filler), [marker("previewnet", 10, "A")]]
    const reader = pagedReader(pages)

    // When
    const result = await rotationFromPages(reader.readPage, 20, "previewnet", { waitsMs: [], sleep: async () => {}, log: () => {} })

    // Then
    expect(result).toEqual({ half: "B", runNumber: 20, pagesRead: 2, markerFound: true })
    expect(reader.asked).toEqual([1, 2])
  })

  it("stops on a page of 99 artifacts as the last page", async () => {
    // Given
    const pages = [Array.from({ length: 99 }, () => filler), [marker("previewnet", 10, "A")]]
    const reader = pagedReader(pages)

    // When
    const result = await rotationFromPages(reader.readPage, 20, "previewnet", { waitsMs: [], sleep: async () => {}, log: () => {} })

    // Then
    expect(result).toEqual({ half: "A", runNumber: 20, pagesRead: 1, markerFound: false })
    expect(reader.asked).toEqual([1])
  })

  it("asks GitHub for full pages of the artifacts of the repository", () => {
    expect(artifactPageEndpoint("o/r", 3)).toBe("repos/o/r/actions/artifacts?per_page=100&page=3")
  })
})
