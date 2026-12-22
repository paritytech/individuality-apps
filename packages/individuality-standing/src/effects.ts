// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * What the player's choice does where they stand: the automatic sign-up and
 * the reminders of @individuality/shared-records' `participationEffects`,
 * with the one rule only the standing knows.
 *
 * A removed Membership takes no part (the owner's call of 22 Dec): on chain a
 * removed account could come back only under a new ring key, and a product
 * has the host's one people key per account, so in practice never. So no
 * automatic sign-up and no reminder for it, whatever the choice says. The
 * player may still sign up by hand where a surface offers it; the chat keeps
 * its message on the consequences.
 *
 * An unread standing is no evidence either way: the choice's own effects
 * stand.
 */
import { participationEffects, type Participation, type ParticipationEffects } from "@individuality/shared-records"
import type { PlayerStanding } from "./standing"

export function standingEffects(standing: PlayerStanding | undefined, choice: Participation): ParticipationEffects {
  const effects = participationEffects(choice)
  if (standing?.stage !== "removed") return effects
  // a held reminder stays held until the choice is read: nothing is cancelled on a guess
  return { autoSignUp: false, reminders: effects.reminders === "hold" ? "hold" : "none" }
}
