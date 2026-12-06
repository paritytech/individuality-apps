// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/** The photo and display name for an account, and whether the editor
 *  is open over the home. The display name is this device's (it is also handed to the worker, which prints it on the Pocket card); the
 *  photo is the person's public avatar, published under their DotNS name and
 *  read back from there, with the last one seen kept on the device so the
 *  card never waits for the chain. */
import { useCallback, useEffect, useState } from "react";

import { loggerFor } from "@humanity/shared/logging/logger.ts";
import { writePocketProfile } from "@humanity/shared/pocket/pocket-profile.ts";
import { profileLabel, resolveProfileOwner } from "@features/card/chain/profile/owner.ts";
import { PUBLISH_STEP_LABELS, publishAvatar } from "@features/card/chain/profile/publish.ts";
import { readAvatar } from "@features/card/chain/profile/read.ts";
import { imageDataUrl } from "@features/card/domain/profile-photo.ts";
import {
  EMPTY_PROFILE,
  readProfile,
  writeProfile,
  type StoredProfile,
} from "@features/card/storage/profile-store.ts";

const logger = loggerFor("card", "use-profile");

/** What the editor hands back: what it edits, and the bytes of a photo
 *  picked in this visit. */
export interface ProfileSave extends Omit<StoredProfile, "avatarCid"> {
  photoBytes?: Uint8Array;
}

export interface ProfileSession {
  profile: StoredProfile;
  editing: boolean;
  /** What a save in flight is doing, or null. */
  busy: string | null;
  /** Why the last save did not go through, or null. */
  error: string | null;
  open: () => void;
  cancel: () => void;
  save: (next: ProfileSave) => void;
}

export interface UseProfileOptions {
  /** The username whose public avatar this is. Without one nothing is read
   *  from or published to the chain. */
  username?: string;
  /** False keeps everything in memory and off the chain, for fixture screens. */
  live?: boolean;
}

export function useProfile(
  accountAddress: string,
  { username, live = true }: UseProfileOptions = {},
): ProfileSession {
  const [held, setHeld] = useState(() => ({
    accountAddress,
    profile: live ? readProfile(accountAddress) : EMPTY_PROFILE,
  }));
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Another account's profile is never shown, even for one render.
  const profile =
    held.accountAddress === accountAddress
      ? held.profile
      : live
        ? readProfile(accountAddress)
        : EMPTY_PROFILE;

  const keep = useCallback(
    (next: StoredProfile) => {
      if (live) {
        writeProfile(accountAddress, next);
        // The Pocket card is drawn by the worker, which shares only host
        // storage with the app: this is how the name and photo reach it.
        void writePocketProfile({ displayName: next.displayName, avatarCid: next.avatarCid });
      }
      setHeld({ accountAddress, profile: next });
    },
    [accountAddress, live],
  );

  // A profile saved before the card could draw one, or on a build that did
  // not hand it over, reaches the worker on the next visit.
  const handOver = live ? JSON.stringify({ displayName: profile.displayName, avatarCid: profile.avatarCid }) : null;
  useEffect(() => {
    if (handOver != null) void writePocketProfile(JSON.parse(handOver) as { displayName: string; avatarCid: string | null });
  }, [handOver]);

  // The published avatar is the truth for the photo: adopt it when it
  // differs from what the device kept, and drop a kept photo the name no
  // longer carries. A chain that cannot be asked changes nothing.
  const published = live && username != null;
  useEffect(() => {
    if (!published) return;
    const abort = new AbortController();
    void (async () => {
      const read = await readAvatar(profileLabel(username), abort.signal);
      if (abort.signal.aborted || read.kind === "stale") return;
      const current = readProfile(accountAddress);
      if (read.kind === "none") {
        if (current.photoUrl != null || current.avatarCid != null) keep({ ...current, photoUrl: null, avatarCid: null });
        return;
      }
      if (read.image == null) {
        if (read.cid !== current.avatarCid) keep({ ...current, avatarCid: read.cid });
        return;
      }
      const photoUrl = await imageDataUrl(read.image.bytes, read.image.mimeType);
      if (abort.signal.aborted) return;
      if (photoUrl !== current.photoUrl || read.cid !== current.avatarCid) keep({ ...current, photoUrl, avatarCid: read.cid });
    })().catch((cause: unknown) => {
      logger.warning("could not read the published avatar: {cause}", { cause });
    });
    return () => abort.abort();
  }, [accountAddress, keep, published, username]);

  const save = useCallback(
    ({ photoBytes, ...edited }: ProfileSave) => {
      const next: StoredProfile = { ...edited, avatarCid: profile.avatarCid };
      const photoChanged = next.photoUrl !== profile.photoUrl;
      if (!published || !photoChanged) {
        keep(photoChanged ? { ...next, avatarCid: null } : next);
        setEditing(false);
        return;
      }
      if (next.photoUrl != null && photoBytes == null) {
        setError("Pick the photo again.");
        return;
      }
      setError(null);
      setBusy(PUBLISH_STEP_LABELS.read);
      void (async () => {
        const owner = await resolveProfileOwner(username);
        return publishAvatar({
          owner,
          image: next.photoUrl == null ? null : (photoBytes ?? null),
          onStep: (step) => setBusy(PUBLISH_STEP_LABELS[step]),
        });
      })()
        .then(
          (outcome) => {
            if (outcome.ok) {
              keep({ ...next, avatarCid: outcome.cid });
              setEditing(false);
              return;
            }
            logger.warning("the avatar was not published at {step}: {message}", outcome);
            setError(outcome.message);
          },
          (cause: unknown) => {
            logger.warning("the avatar could not be published: {cause}", { cause });
            setError(cause instanceof Error ? cause.message : String(cause));
          },
        )
        .finally(() => setBusy(null));
    },
    [keep, profile.avatarCid, profile.photoUrl, published, username],
  );
  const open = useCallback(() => {
    setError(null);
    setEditing(true);
  }, []);
  const cancel = useCallback(() => setEditing(false), []);
  return { profile, editing, busy, error, open, cancel, save };
}
