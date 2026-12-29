// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/** The sheet for a member at risk who sits the game out (a skip or an
 *  opt-out): missing this game suspends their Membership, and they chose to
 *  miss it. It lays over the home (`Sheet`) once per game, says the stakes,
 *  and offers the one thing that changes them: taking part again, which
 *  undoes the skip or the opt-out through the same record the block's own
 *  button writes, and signs nothing. It never traps: the scrim, Escape and
 *  the second button all put it away.
 *
 *  A member at risk who takes part gets no sheet: the block's edge and the
 *  line under it say it. */
import { Icon } from "@shared/components/icons.tsx";
import { atRiskGameNote } from "@features/card/domain/card-journey-hints.ts";
import { Sheet } from "./Sheet.tsx";

export const AT_RISK_SHEET_TITLE = "Missing this game suspends your Membership";
export const TAKE_PART_AGAIN = "Take part again";
export const NOT_NOW = "Not now";

export interface AtRiskSheetProps {
  /** The game is today: the line under the title says so. */
  today: boolean;
  /** True while the choice is being saved. */
  acting?: boolean;
  /** Take part again: undo the skip or the opt-out. */
  onTakePart: () => void;
  onLater: () => void;
}

export function AtRiskSheet({ today, acting = false, onTakePart, onLater }: AtRiskSheetProps) {
  return (
    <Sheet
      title={AT_RISK_SHEET_TITLE}
      sub={atRiskGameNote(today)}
      icon={<Icon name="alarm" size={30} />}
      onDismiss={onLater}
    >
      <button type="button" className="cta-pill" disabled={acting} onClick={onTakePart}>
        {TAKE_PART_AGAIN}
      </button>
      <button type="button" className="cta-ghost" onClick={onLater}>
        {NOT_NOW}
      </button>
    </Sheet>
  );
}
