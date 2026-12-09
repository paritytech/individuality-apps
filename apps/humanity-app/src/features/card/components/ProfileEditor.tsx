// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/** The home's photo and name: what the home screen needs to draw the
 *  profile and offer the entry, and the editor laid over it while open. */
import type { ReactNode } from "react";

import type { HumanityCardState } from "@humanity/shared/card/humanity-card-state.ts";
import { mayEditProfile } from "@features/card/domain/card-journey-hints.ts";
import { useProfile } from "@features/card/hooks/use-profile.ts";
import { profileIsSet } from "@features/card/storage/profile-store.ts";
import type { MemberHomeScreenProps } from "./MemberHomeScreen.tsx";
import { ProfileScreen } from "./ProfileScreen.tsx";

export interface HomeProfile {
  /** Spread onto `MemberHomeScreen`. */
  home: Pick<MemberHomeScreenProps, "displayName" | "handle" | "photoUrl" | "profileEntry">;
  /** The editor over the home, or null while closed. */
  editor: ReactNode;
}

export function useHomeProfile(
  card: { state: HumanityCardState; accountAddress: string },
  /** The name the card wears today; without one there is nothing to edit. */
  username: string | undefined,
  options?: { live?: boolean },
): HomeProfile {
  const { profile, editing, busy, error, open, cancel, save } = useProfile(card.accountAddress, {
    username,
    live: options?.live,
  });
  if (username == null || !mayEditProfile(card.state)) {
    return { home: { displayName: username }, editor: null };
  }
  return {
    home: {
      displayName: profile.displayName === "" ? username : profile.displayName,
      handle: username,
      photoUrl: profile.photoUrl,
      profileEntry: { set: profileIsSet(profile), onOpen: open },
    },
    editor: editing ? (
      <div className="profile-overlay">
        <ProfileScreen card={card} username={username} initial={profile} busy={busy} error={error} onSave={save} onCancel={cancel} />
      </div>
    ) : null,
  };
}
