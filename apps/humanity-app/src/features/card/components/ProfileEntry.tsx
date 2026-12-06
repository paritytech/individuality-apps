// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/** Where the home offers the photo and display name, right under the card.
 *  Before anything is set it is a thing to do: a block in the daily
 *  dollar's look with a halo. Once set it is a plain line, quieter than
 *  every block, because the card already shows the result. */

import { Icon } from "@shared/components/icons.tsx";

export interface ProfileEntryProps {
  /** Whether the person has saved a photo or a display name. */
  set: boolean;
  onOpen: () => void;
}

export function ProfileEntry({ set, onOpen }: ProfileEntryProps) {
  if (set) {
    return (
      <button type="button" className="profile-line" onClick={onOpen} data-testid="profile-entry">
        <span className="profile-line-text">Edit photo and name</span>
        <Icon name="chevron-right" size={18} className="route-arrow" />
      </button>
    );
  }
  return (
    <button
      type="button"
      className="route-card is-dollar is-setup"
      onClick={onOpen}
      data-testid="profile-entry"
      data-setup=""
    >
      <span className="route-tile is-dollar"><Icon name="user" size={18} /></span>
      <div className="route-text">
        <div className="route-title">Add a photo and name</div>
        <div className="route-sub">How you appear on your card</div>
      </div>
      <Icon name="chevron-right" size={18} className="route-arrow" />
    </button>
  );
}
