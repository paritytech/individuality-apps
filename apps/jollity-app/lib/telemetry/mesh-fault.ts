// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * THE MESH FAULTS' REGISTRY: what the live E2E fault personas call through
 * `window.__jollityHarness` (lib/telemetry/harness.ts) reaches the open
 * room's mesh (lib/webrtc/mesh-e2e.ts) here. Only a development or previewnet
 * build (NEXT_PUBLIC_E2E_HARNESS) loads either side, and the mesh registers
 * only on a test-tagged page.
 */
export interface ForcedLaneRenegotiationResult {
  requestId: string
  round: number | null
  generation: number
  requestedPeers: string[]
  rejectedPeers: Array<{ peerId: string; reason: string }>
  duplicate: boolean
}

export interface ForcedStatementGenerationsResult {
  requestId: string
  peerId: string | null
  replacements: number
  rejectedReason: string | null
  duplicate: boolean
}

export interface ForcedPeerRebuildResult {
  requestId: string
  peerId: string | null
  rebuilt: boolean
  rejectedReason: string | null
  duplicate: boolean
}

type ForceLaneRenegotiation = (requestId: string, expectedPeers: number) => Promise<ForcedLaneRenegotiationResult>
type ForceStatementGenerations = (requestId: string, peerId: string) => Promise<ForcedStatementGenerationsResult>
type ForcePeerRebuild = (requestId: string, peerId: string) => Promise<ForcedPeerRebuildResult>

let current: ForceLaneRenegotiation | null = null
let currentStatementGenerations: ForceStatementGenerations | null = null
let currentPeerRebuild: ForcePeerRebuild | null = null

export function registerLaneRenegotiationFault(force: ForceLaneRenegotiation): () => void {
  current = force
  return () => {
    if (current === force) current = null
  }
}

export async function forceLaneRenegotiationOnce(requestId: string, expectedPeers: number): Promise<ForcedLaneRenegotiationResult | null> {
  return current?.(requestId, expectedPeers) ?? null
}

export function registerStatementGenerationFault(force: ForceStatementGenerations): () => void {
  currentStatementGenerations = force
  return () => {
    if (currentStatementGenerations === force) currentStatementGenerations = null
  }
}

export async function forceStatementGenerationsOnce(requestId: string, peerId: string): Promise<ForcedStatementGenerationsResult | null> {
  return currentStatementGenerations?.(requestId, peerId) ?? null
}

export function registerPeerRebuildFault(force: ForcePeerRebuild): () => void {
  currentPeerRebuild = force
  return () => {
    if (currentPeerRebuild === force) currentPeerRebuild = null
  }
}

export async function forcePeerRebuildOnce(requestId: string, peerId: string): Promise<ForcedPeerRebuildResult | null> {
  return currentPeerRebuild?.(requestId, peerId) ?? null
}
