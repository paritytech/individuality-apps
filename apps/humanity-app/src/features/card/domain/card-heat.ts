// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/** Pure heat-score math for the humanity card's candidate journey: the rank
 *  a score earns, which lights the home. The card itself shows a candidate's
 *  progress as the shared card looks draw it (`card-looks/designs.ts`).
 *  No React. */

export interface HeatRank {
  key: "spark" | "ignition" | "flame" | "fire" | "blaze";
  label: string;
  /** The home's ambient light for the rank. */
  ambient: string;
}

const HEAT_RANKS: readonly HeatRank[] = [
  { key: "spark", label: "Spark", ambient: "rgba(255,216,77,0.13)" },
  { key: "ignition", label: "Ignition", ambient: "rgba(245,158,11,0.13)" },
  { key: "flame", label: "Flame", ambient: "rgba(249,115,22,0.13)" },
  { key: "fire", label: "Fire", ambient: "rgba(229,72,77,0.14)" },
  { key: "blaze", label: "Blaze", ambient: "rgba(140,35,50,0.17)" },
];

/** Heat rank a candidate's score earns, Spark through Blaze by the share of
 *  the threshold covered; null before the first point. */
export function heatRankForScore(score: number, threshold: number): HeatRank | null {
  if (!Number.isFinite(score) || !Number.isFinite(threshold) || threshold <= 0 || score <= 0) {
    return null;
  }
  const share = Math.min(1, score / threshold);
  const index = Math.min(HEAT_RANKS.length, Math.max(1, Math.ceil(share * HEAT_RANKS.length)));
  return HEAT_RANKS[index - 1] ?? null;
}
