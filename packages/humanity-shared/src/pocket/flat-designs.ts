// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Interim: the flat Pocket card's colours, until the flat card is drawn from
 * the card looks (`card-looks/flat.ts`, to come).
 *
 * The materials card no longer reads these: every look's materials come from
 * `card-looks/designs.ts` (see `card-looks/README.md`). The flat card
 * (`humanity-face.ts`) still draws the earlier three designs, frosted plastic
 * for Devicehood, smoky plastic for a Candidate and emerald glass for a
 * member, with Caution and Suspended in their own greys, and takes them from
 * here. Delete this module with that rewrite.
 */
import type { PocketFaceState } from "@humanity/shared/pocket/humanity-face.ts";

/** An unlit stripe segment, as a share of the stripe's ink, on the flat card. */
export const STRIPE_UNLIT = 0.22;

export interface Design {
  body: { tint: string; tint2: string };
  /** Name and status. */
  ink: string;
  /** The Polkadot mark. */
  mark: { colour: string };
  qr: string;
  stripe: string;
}

/** Devicehood: milky, frosted white plastic, printed. */
const FROSTED_PLASTIC: Design = {
  body: { tint: "#ECEDEF", tint2: "#D3D6DB" },
  ink: "#3A3D44",
  mark: { colour: "#9CA1AA" },
  qr: "#9CA1AA",
  stripe: "#3A3D44",
};

/** Candidate: smoky grey plastic, printed. */
const SMOKY_PLASTIC: Design = {
  body: { tint: "#CDD0D5", tint2: "#A2A7AF" },
  ink: "#24262B",
  mark: { colour: "#5E636C" },
  qr: "#6E737C",
  stripe: "#24262B",
};

/** Member: emerald green. */
const EMERALD_GLASS: Design = {
  body: { tint: "#E2F1E8", tint2: "#9CC9B0" },
  ink: "#10291D",
  mark: { colour: "#C2CBC6" },
  qr: "#55806A",
  stripe: "#10291D",
};

/** The flat design a standing wears, or null for Caution and Suspended, which keep their own greys. */
export function cardDesignOf(state: PocketFaceState): Design | null {
  switch (state.kind) {
    case "not-enrolled":
    case "devicehood":
      return FROSTED_PLASTIC;
    case "candidate":
      return SMOKY_PLASTIC;
    case "membership-ready":
    case "member":
      return EMERALD_GLASS;
    case "caution":
    case "suspended":
      return null;
  }
}
