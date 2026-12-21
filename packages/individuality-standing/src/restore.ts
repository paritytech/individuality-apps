// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Whether a suspended Membership is restored now, as data the product acts
 * on. The restore is `Score.register(None)` (./chain/restore-tx.ts), which
 * Humanity sends by itself; the chat points to Humanity.
 *
 * The SDK's `readyToRegister` is false for a Suspended participant, so the
 * guard is here. It is sent only when all of these hold:
 *  - the score suspended them (`Suspended(id)`), and the pallet's guard
 *    passes: qualified, or score >= the threshold in force
 *    (`playerStanding`'s `restore: "ready"`);
 *  - they still hold a seat in `Game.Players`. A restore needs no seat, but
 *    one sent for an archived account makes a recognised member nobody sees
 *    play, on the removal clock all the same;
 *  - no game's sign-up window is open. The restore rides the same fee-free
 *    allowance as the chat worker's sign-up, and must not spend it first.
 *
 * RE-CHECK ON AN SDK OR RUNTIME BUMP: the guard
 * `reached_personhood || score >= PersonhoodThreshold` and the `Suspended(id)`
 * arm, individuality-community at 9a964d1a3d, pallets/score/src/lib.rs
 * 963-1007. If the SDK grows a readiness check for the resume arm, use it.
 */
import type { GameRead } from "./next-game"
import type { PlayerStanding } from "./standing"

export type RestoreReadiness =
  | { restore: "send" }
  /** Ready on the chain, but not to be sent yet. */
  | { restore: "wait"; on: "sign-up-window" | "game-unread" }
  | {
      restore: "no"
      why:
        | "not-suspended"
        /** Suspended by another road than the score: `Score.register(None)` does not undo it. */
        | "administrative"
        /** The score is under the threshold: it takes games first. */
        | "needs-games"
        | "rules-unread"
        /** Archived, or with no seat: they sign up for a game first. */
        | "no-seat"
        | "seat-unread"
    }

/**
 * `game` null is a read that has not answered. `nowSeconds` is the chain's
 * time, the timestamp of the block the standing and the game were read at,
 * never a device clock: a clock running fast would read an open sign-up
 * window as shut and send the restore into it.
 */
export function restoreReadiness(standing: PlayerStanding, game: GameRead | null | undefined, nowSeconds: number): RestoreReadiness {
  if (standing.stage !== "suspended") return { restore: "no", why: "not-suspended" }
  if (standing.cause !== "missed-games") return { restore: "no", why: "administrative" }
  if (standing.restore === null) return { restore: "no", why: "rules-unread" }
  if (standing.restore === "play") return { restore: "no", why: "needs-games" }
  if (standing.seat === "unread") return { restore: "no", why: "seat-unread" }
  if (standing.seat !== "playing" && standing.seat !== "sitting-out") return { restore: "no", why: "no-seat" }
  if (game == null) return { restore: "wait", on: "game-unread" }
  if (game.kind === "game" && game.phase === "registration" && game.registrationEndsAt > nowSeconds) {
    return { restore: "wait", on: "sign-up-window" }
  }
  return { restore: "send" }
}

/**
 * Whether a suspended member's restore is on its way: every guard but the
 * game's holds, so it is sent as soon as no sign-up window is open. The one
 * rule each surface says "Restoring" by.
 */
export function restoring(standing: PlayerStanding): boolean {
  return restoreReadiness(standing, null, 0).restore !== "no"
}
