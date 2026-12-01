// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

// Rotation advances only after a run actually decides to play. A tiny public
// artifact records that decision and half. This avoids PR boots, skipped runs,
// another network, and expired historical artifacts changing the schedule.
// GitHub lists artifacts by id, highest first. Its docs do not promise that
// order. The first page holding a marker at or below this run decides.
import { execFileSync } from "node:child_process"
import { appendFileSync } from "node:fs"
import { setTimeout as delay } from "node:timers/promises"
import { pathToFileURL } from "node:url"

export interface RotationMarker {
  name: string
  workflow_run?: { id?: number }
}

const ARTIFACT_PAGE_SIZE = 100

export const artifactPageEndpoint = (repository: string, page: number): string => `repos/${repository}/actions/artifacts?per_page=${ARTIFACT_PAGE_SIZE}&page=${page}`

function runsOf(markers: readonly RotationMarker[], network: string): { runId: number; half: "A" | "B" }[] {
  const prefix = `e2e-rotation-play-${network}-`
  return markers.flatMap((marker) => {
    if (!marker.name.startsWith(prefix)) return []
    const match = marker.name.slice(prefix.length).match(/^(\d+)-(A|B)$/)
    if (!match) return []
    const runId = Number(match[1])
    if (!Number.isInteger(runId) || marker.workflow_run?.id !== runId) return []
    return [{ runId, half: match[2] as "A" | "B" }]
  })
}

function assertRotationInputs(currentRunId: number, network: string): void {
  if (!Number.isInteger(currentRunId) || currentRunId < 1) throw new Error(`current GitHub run id must be a positive whole number (got ${String(currentRunId)})`)
  if (!network) throw new Error("rotation network is required")
}

export function nextRotation(markers: readonly RotationMarker[], currentRunId: number, network: string): { half: "A" | "B"; runNumber: number } {
  assertRotationInputs(currentRunId, network)
  const parsed = runsOf(markers, network)
  const own = parsed.find((marker) => marker.runId === currentRunId)
  if (own) return { half: own.half, runNumber: currentRunId }
  const latest = parsed.filter((marker) => marker.runId < currentRunId).sort((a, b) => b.runId - a.runId)[0]
  return { half: latest?.half === "A" ? "B" : "A", runNumber: currentRunId }
}

export interface PagedRotation { half: "A" | "B"; runNumber: number; pagesRead: number; markerFound: boolean }

export async function rotationFromPages(
  readPage: (page: number) => RotationMarker[],
  currentRunId: number,
  network: string,
  options: { pageSize?: number; waitsMs?: readonly number[]; sleep?: (ms: number) => Promise<void>; log?: (line: string) => void } = {},
): Promise<PagedRotation> {
  const { pageSize = ARTIFACT_PAGE_SIZE, waitsMs = [5_000, 15_000, 30_000], sleep = delay, log = console.log } = options
  assertRotationInputs(currentRunId, network)
  const attempts = waitsMs.length + 1
  for (let page = 1; ; page += 1) {
    let pageMarkers: RotationMarker[] | undefined
    for (let attempt = 1; pageMarkers === undefined; attempt += 1) {
      try {
        pageMarkers = readPage(page)
      } catch (error) {
        const message = (error instanceof Error ? error.message : String(error)).trim().split("\n").at(-1) ?? ""
        if (attempt >= attempts) throw new Error(`artifact page ${page} failed after ${attempts} attempts: ${message}`)
        const wait = waitsMs[attempt - 1]
        log(`::warning::artifact page ${page} failed (attempt ${attempt} of ${attempts}), retrying in ${wait / 1000}s: ${message}`)
        await sleep(wait)
      }
    }
    const markerFound = runsOf(pageMarkers, network).some((marker) => marker.runId <= currentRunId)
    if (markerFound || pageMarkers.length < pageSize) return { ...nextRotation(pageMarkers, currentRunId, network), pagesRead: page, markerFound }
  }
}

async function main(): Promise<void> {
  const repository = process.env.GITHUB_REPOSITORY
  if (!repository) throw new Error("GITHUB_REPOSITORY is required")
  const network = process.env.E2E_NETWORK ?? "previewnet"
  const readPage = (page: number): RotationMarker[] => (JSON.parse(execFileSync("gh", ["api", artifactPageEndpoint(repository, page)], { encoding: "utf8", maxBuffer: 32 * 1024 * 1024 })) as { artifacts?: RotationMarker[] }).artifacts ?? []
  const rotation = await rotationFromPages(readPage, Number(process.env.GITHUB_RUN_ID), network)
  const source = rotation.markerFound ? `${network} marker on artifact page ${rotation.pagesRead}` : `no ${network} marker in ${rotation.pagesRead} artifact pages`
  console.log(`rotation half ${rotation.half} for run ${rotation.runNumber} (${source})`)
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `rotation_run=${rotation.runNumber}\nrotation_half=${rotation.half}\n`)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(`rotation sequence failed: ${error instanceof Error ? error.message : String(error)}`)
    process.exit(1)
  })
}
