// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Contract coverage: how far each entry of a product's reliability contract
 * is Reached by the machine tests, Exercised by the latest bot run and Seen in
 * production Sentry. A subpath of its own, because only the coverage CLI, the
 * crew site and their tests need it.
 */
export { buildCoverage } from "./build"
export { renderCoverageMarkdown } from "./render"
export type { CellState, CellValue, CoverageFile, CoverageInput, CoverageRow, MachineEndingsInput, SeenBucket, SeenEntry, SeenEvidence } from "./types"
