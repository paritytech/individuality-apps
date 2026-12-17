// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/** The sheet on the last day of a grace window: the game is today, and it
 *  is the one that keeps the membership. It lays over the home (`Sheet`),
 *  says the time and the stakes in a line each, and offers the game or a way
 *  past. It never traps: the scrim, Escape and the second button all put it
 *  away.
 *
 *  Registration closes before the game starts, so while it is still open the
 *  sheet says when; "Today at 18:00" alone would read as time to spare. */
import { Icon } from "@shared/components/icons.tsx";
import type { CautionAction } from "@features/card/domain/caution-deadline.ts";
import { Sheet } from "./Sheet.tsx";

export interface CautionSheetProps {
  /** The game's clock time today, e.g. "18:00". */
  time: string;
  /** What the person can still do about today's game, in the weekly
   *  block's terms: register, keep the registration they have, or play. */
  action: CautionAction;
  /** Time left to register, e.g. "2 hrs", while registration is open. */
  closesIn?: string | null;
  onGo: () => void;
  onLater: () => void;
}

export function CautionSheet({ time, action, closesIn = null, onGo, onLater }: CautionSheetProps) {
  return (
    <Sheet
      title={`Today at ${time}`}
      sub="Last game to keep your membership."
      icon={<Icon name="alarm" size={30} />}
      onDismiss={onLater}
    >
      {action === "registration-open" && closesIn != null && (
        <p className="sheet-note">Registration closes in {closesIn}</p>
      )}
      {action === "confirmed" ? (
        <button
          type="button"
          className="cta-confirmed"
          onClick={onGo}
          aria-label="Registered, open the game"
        >
          <Icon name="check" size={17} />
          Registered
        </button>
      ) : (
        <button type="button" className="cta-pill" onClick={onGo}>
          {action === "play-now" ? "Play now" : "Register"}
        </button>
      )}
      <button type="button" className="cta-ghost" onClick={onLater}>
        Not this week
      </button>
    </Sheet>
  );
}
