// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/** The photo and display name editor: a form, and a screen of its own
 *  around it, laid out like the username claim. The username is not a
 *  field here: it is the chain's, and claiming it is the username claim's
 *  job. */

import { useEffect, useId, useRef, useState, type FormEvent } from "react";

import type { HumanityCardState } from "@humanity/shared/card/humanity-card-state.ts";
import { Icon } from "@shared/components/icons.tsx";
import { Ambient, Screen } from "@shared/components/chrome.tsx";
import { MemberCard } from "./MemberCard.tsx";
import { profilePhoto } from "@features/card/domain/profile-photo.ts";
import { useDebugStore } from "@features/debug/debug-store.ts";
import { loggerFor } from "@humanity/shared/logging/logger.ts";

const logger = loggerFor("card", "profile-screen");

export interface ProfileDraft {
  displayName: string;
  photoUrl: string | null;
  /** The bytes behind a photo picked in this visit, which is what gets
   *  published; absent for a photo that was already there. */
  photoBytes?: Uint8Array;
}

export interface ProfileFormProps {
  /** The username the card wears, shown read-only so the person knows which
   *  line they are not editing. */
  username: string;
  initial: ProfileDraft;
  onSave: (draft: ProfileDraft) => void;
  onCancel: () => void;
  /** What a save in flight is doing, as one line; the form is inert meanwhile. */
  busy?: string | null;
  /** Why the last save did not go through. */
  error?: string | null;
  /** Every keystroke and photo pick, so a card above can preview the draft. */
  onDraft?: (draft: ProfileDraft) => void;
}

const NAME_MAX = 40;

/** The avatar with its picker: a native file input behind the disc, so the
 *  camera / library choice is the OS's own sheet. */
function PhotoPicker({
  photoUrl,
  disabled,
  onPick,
}: {
  photoUrl: string | null;
  disabled: boolean;
  onPick: (photo: { dataUrl: string; bytes: Uint8Array } | null) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const onFile = (file: File | undefined) => {
    if (file == null) return;
    void profilePhoto(file).then(onPick, (error: unknown) => {
      logger.warning("could not read the picked photo: {error}", { error });
    });
  };
  return (
    <div className="profile-photo">
      <button
        type="button"
        className={photoUrl == null ? "profile-photo-disc is-empty" : "profile-photo-disc"}
        onClick={() => input.current?.click()}
        disabled={disabled}
        aria-label={photoUrl == null ? "Add a photo" : "Change photo"}
      >
        {photoUrl == null ? <span aria-hidden="true">+</span> : <img src={photoUrl} alt="" />}
        <span className="profile-photo-badge" aria-hidden="true"><Icon name="pen" size={14} /></span>
      </button>
      <input
        ref={input}
        type="file"
        accept="image/*"
        className="sr-only"
        onChange={(event) => onFile(event.target.files?.[0])}
      />
      <div className="profile-photo-actions">
        <button type="button" className="profile-link" disabled={disabled} onClick={() => input.current?.click()}>
          {photoUrl == null ? "Add a photo" : "Change photo"}
        </button>
        {photoUrl != null && (
          <button type="button" className="profile-link is-quiet" disabled={disabled} onClick={() => onPick(null)}>
            Remove
          </button>
        )}
      </div>
    </div>
  );
}

export function ProfileForm({ username, initial, onSave, onCancel, busy = null, error = null, onDraft }: ProfileFormProps) {
  const [name, setName] = useState(initial.displayName);
  const [photo, setPhoto] = useState<{ url: string | null; bytes?: Uint8Array }>({ url: initial.photoUrl });
  const photoUrl = photo.url;
  const saving = busy != null;
  useEffect(() => {
    onDraft?.({ displayName: name, photoUrl });
  }, [name, photoUrl, onDraft]);
  const fieldId = useId();
  const trimmed = name.trim();
  const changed =
    trimmed !== initial.displayName.trim() || photoUrl !== initial.photoUrl;
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (changed && !saving) onSave({ displayName: trimmed, photoUrl, photoBytes: photo.bytes });
  };
  return (
    <form className="card-block block-stack name-form profile-form" onSubmit={submit}>
      <PhotoPicker
        photoUrl={photoUrl}
        disabled={saving}
        onPick={(picked) => setPhoto(picked == null ? { url: null } : { url: picked.dataUrl, bytes: picked.bytes })}
      />
      <div className="name-field">
        <label className="card-label" htmlFor={fieldId}>Display name</label>
        <input
          id={fieldId}
          className="name-input"
          value={name}
          maxLength={NAME_MAX}
          placeholder={username}
          autoComplete="name"
          disabled={saving}
          onChange={(event) => setName(event.target.value)}
        />
        <p className="block-note">Your username stays {username}.</p>
      </div>
      {(busy ?? error) != null && (
        <p className={busy == null ? "block-note profile-status is-error" : "block-note profile-status"} role="status">
          {busy ?? error}
        </p>
      )}
      <div className="profile-actions">
        <button type="button" className="cta-pill is-quiet" onClick={onCancel} disabled={saving}>
          Cancel
        </button>
        <button type="submit" className={changed ? "cta-pill is-armed" : "cta-pill"} disabled={!changed || saving}>
          {saving ? "Saving" : "Save"}
        </button>
      </div>
    </form>
  );
}

export interface ProfileScreenProps extends ProfileFormProps {
  card: { state: HumanityCardState; accountAddress: string };
}

/** The editor as a screen of its own, the card on top so the result is seen
 *  where it lands. */
export function ProfileScreen({ card, username, initial, onSave, onCancel, busy, error }: ProfileScreenProps) {
  const [draft, setDraft] = useState(initial);
  // In Pocket the host draws the card above the app, as on the home.
  const cardHidden = useDebugStore((state) => state.cardHidden);
  return (
    <Screen>
      <div className="name-screen" data-testid="profile-screen">
        <Ambient color="rgba(195,200,207,0.12)" />
        <main className="body-col username-claim-col">
          {!cardHidden && <div className="card-wrap">
            <MemberCard
              state={card.state}
              accountAddress={card.accountAddress}
              displayName={draft.displayName.trim() === "" ? username : draft.displayName}
              handle={username}
              photoUrl={draft.photoUrl}
            />
          </div>}
          <h1 className="sr-only">Photo and name</h1>
          <ProfileForm
            username={username}
            initial={initial}
            busy={busy}
            error={error}
            onDraft={setDraft}
            onSave={onSave}
            onCancel={onCancel}
          />
        </main>
      </div>
    </Screen>
  );
}
