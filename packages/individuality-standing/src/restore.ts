// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Whether a suspended Membership is restored now, as data the product acts
 * on. The restore is `Score.register(None)` (./chain/restore-tx.ts), which
 * Humanity sends by itself; the chat points to Humanity.
 *
 * The SDK's `readyToRegister` is false for a Suspended participant, so the
 * guard is here. It is sent as soon as all of these hold (the owner's call of
 * 22 Dec: regaining the Membership outranks the sign-up):
 *  - the score suspended them (`Suspended(id)`), and the pallet's guard
 *    passes: qualified, or score >= the threshold in force
 *    (`playerStanding`'s `restore: "ready"`);
 *  - they still hold a seat in `Game.Players`. A restore needs no seat, but
 *    one sent for an archived account makes a recognised member nobody sees
 *    play, on the removal clock all the same (and a parked suspended member
 *    reads "play" in any case: ./standing.ts, `parked`);
 *  - no sign-up of any surface is on its way (the game registration record
 *    of @individuality/shared-records, read by the product). The restore
 *    rides the same one-at-a-time fee-free allowance as a sign-up, and a
 *    sign-up refused for it is not retried. The wait is the seconds of that
 *    sign-up, never its window: the product marks the restore on its way
 *    (`HUMANITY_RESTORE_KEY`) for the chat worker to hold its own sign-up.
 *
 * The in-game report needs no guard here: Jollity's app sends it again every
 * 1.5 s while the report window is open (apps/jollity-app/lib/report-outbox.ts,
 * `REPORT_RETRY_MS`), so a restore that spent the allowance first delays it
 * by a few blocks and never starves it. The order of the account's
 * transactions is in ../AGENTS.md.
 *
 * RE-CHECK ON AN SDK OR RUNTIME BUMP: the guard
 * `reached_personhood || score >= PersonhoodThreshold` and the `Suspended(id)`
 * arm, individuality-community at 9a964d1a3d, pallets/score/src/lib.rs
 * 963-1007. If the SDK grows a readiness check for the resume arm, use it.
 */
import type { PlayerStanding } from "./standing"

export type RestoreReadiness =
  | { restore: "send" }
  /** Ready on the chain, but not to be sent yet: a sign-up is on its way, or the records that say so are unread. */
  | { restore: "wait"; on: "sign-up" | "sign-up-unread" }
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
 * `signUpOnItsWay`: whether a sign-up of any surface is on its way for the
 * account (a live game registration record in `registering` or `sent`);
 * null while the records are unread, which sends nothing.
 */
export function restoreReadiness(standing: PlayerStanding, signUpOnItsWay: boolean | null): RestoreReadiness {
  if (standing.stage !== "suspended") return { restore: "no", why: "not-suspended" }
  if (standing.cause !== "missed-games") return { restore: "no", why: "administrative" }
  if (standing.restore === null) return { restore: "no", why: "rules-unread" }
  if (standing.restore === "play") return { restore: "no", why: "needs-games" }
  if (standing.seat === "unread") return { restore: "no", why: "seat-unread" }
  if (standing.seat !== "playing" && standing.seat !== "sitting-out") return { restore: "no", why: "no-seat" }
  if (signUpOnItsWay === null) return { restore: "wait", on: "sign-up-unread" }
  if (signUpOnItsWay) return { restore: "wait", on: "sign-up" }
  return { restore: "send" }
}

/**
 * Whether a suspended member's restore is on its way: every guard but a
 * sign-up's holds, so it is sent as soon as none is on its way. The one rule
 * each surface says "Restoring" by.
 */
export function restoring(standing: PlayerStanding): boolean {
  return restoreReadiness(standing, false).restore !== "no"
}
