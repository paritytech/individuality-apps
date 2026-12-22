// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * The app's card state in the terms the Pocket face draws.
 *
 * `HumanityCardState` carries the whole standing (the seat, the choice, the
 * streak); the face carries what a card says of it (`CardStanding`).
 */
import { restoring } from "@individuality/standing";

import type { MemberMark, TenureGames } from "@humanity/shared/card-looks/look.ts";
import type { PocketFace, PocketFaceState } from "@humanity/shared/pocket/humanity-face.ts";
import { tenureGamesOf } from "@humanity/shared/pocket/pocket-face-override.ts";
import type { HumanityCardState } from "@humanity/shared/card/humanity-card-state.ts";
import type { ResolvedHumanityCard } from "@humanity/shared/card/humanity-card-data.ts";

/**
 * The Pocket face of a card read: its name and where it stands. The one
 * place either side turns a card into a face, so the face the worker draws
 * from its own read and the one the app hands it (`pocket-face-hint.ts`)
 * cannot disagree on what the same card says.
 */
export function pocketFaceOf(card: Pick<ResolvedHumanityCard, "primaryUsername" | "state">): PocketFace {
  return { name: card.primaryUsername, state: toPocketFaceState(card.state) };
}

/**
 * What a card says of a member beside the rank, the seat first: one who is
 * out of the games records no miss, so the card says they are not playing
 * (or can be removed) rather than at risk.
 */
function markOf(state: Extract<HumanityCardState, { stage: "member" | "finishing" }>): MemberMark | null {
  if (state.seat === "removable") return "removable";
  if (state.seat === "out") return "out";
  // a key still waiting on the ring after a restore is at risk as a member is
  return state.atRisk === true ? "at-risk" : null;
}

/**
 * `restoring` shows a suspended member whose restore is on its way
 * (`restoring` of `@individuality/standing`, the one rule every surface says
 * it by): ready, and still seated among the players, so the app sends it by
 * itself. One who is ready but out of the games reads Suspended: nothing is
 * sent for them until they sign up.
 */
export function toPocketFaceState(state: HumanityCardState): PocketFaceState {
  switch (state.stage) {
    case "new":
      return { stage: "new" };
    case "candidate":
      return { stage: "candidate", score: state.progress?.score ?? 0, threshold: state.progress?.threshold ?? 0 };
    // The wait on the ring is not the player's to act on: the card is a member's already.
    case "finishing":
    case "member":
      return { stage: "member", tenureGames: tenureOf(state), mark: markOf(state) };
    case "suspended":
      return {
        stage: "suspended",
        tenureGames: tenureOf(state),
        restoring: restoring(state),
      };
    case "removed":
      return { stage: "removed", tenureGames: null };
  }
}

/**
 * A state's tenure, or null (not known) when it carries none: a card the app
 * restored from a cache or snapshot reaches here typed as a state with one,
 * so the value is checked rather than trusted. The one place a card state's
 * tenure is made safe for a face.
 */
function tenureOf(state: { tenureGames: TenureGames }): TenureGames {
  return tenureGamesOf(state.tenureGames);
}
