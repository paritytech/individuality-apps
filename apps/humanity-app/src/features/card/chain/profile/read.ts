// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Read a person's avatar: the record from DotNS, the bytes from the host.
 *
 * The three answers are kept apart on purpose:
 *   - `found`: show it (`image` may still be null: a placeholder, not an error);
 *   - `none`: the name has no avatar a reader accepts, so clear what is cached;
 *   - `stale`: the chain could not be asked, so keep what is cached.
 */
import { getProfile, loadAvatar, type LoadedAvatar } from "@parity/product-sdk/profile";

import { getPreimageManager } from "@humanity/shared/chain/host-api.ts";
import { profileChain } from "./runtime.ts";

export type AvatarRead =
  | { readonly kind: "none" }
  | { readonly kind: "stale"; readonly message: string }
  | { readonly kind: "found"; readonly cid: string; readonly image: LoadedAvatar | null };

export async function readAvatar(label: string, signal?: AbortSignal): Promise<AvatarRead> {
  const { runtime } = await profileChain();
  // No `origin` on reads: a read dry-runs as its origin, and an account that
  // pallet-revive has never mapped cannot dry-run.
  const result = await getProfile(label, { runtime });
  if (!result.ok) return { kind: "stale", message: result.error.message };
  if (result.value.tag === "NoProfile") return { kind: "none" };

  const { avatar } = result.value.profile;
  if (avatar == null) return { kind: "none" };

  // Through the host, keyed by the digest inside the CID, never a gateway.
  const manager = await getPreimageManager();
  const loaded = manager ? await loadAvatar(avatar, manager, { signal }) : null;
  const image = loaded?.ok && loaded.value.tag === "Loaded" ? loaded.value.avatar : null;
  return { kind: "found", cid: avatar.cid, image };
}
