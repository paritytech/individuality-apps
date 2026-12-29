// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Check a picked file before it is published, so the person hears about a bad
 * image at the picker rather than halfway through a publish.
 *
 * The format and the 2 MiB bound are the SDK's: `profileAvatar` reads the
 * format from the image header, as every host does, and refuses bytes that
 * are no PNG, JPEG, WebP or GIF image (`InvalidEntry`) or too large
 * (`TooLarge`). What it leaves to the product is the size in pixels: hosts
 * read it from the header too and refuse an image over 4096 pixels on a side,
 * showing a placeholder instead. That is checked here, by decoding the image.
 */
import { profileAvatar, type ProfileAvatarFormat } from "@parity/product-sdk/profile";

/** The largest side, in pixels, that hosts show. Not exported by the SDK. */
const MAX_SIDE_PX = 4096;

export type ImageCheck =
  | { readonly ok: true; readonly bytes: Uint8Array; readonly format: ProfileAvatarFormat }
  | { readonly ok: false; readonly message: string };

export async function readImage(file: File): Promise<ImageCheck> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const avatar = profileAvatar(bytes);
  if (!avatar.ok) {
    return {
      ok: false,
      message: avatar.error.reason === "InvalidEntry" ? "That file is not a PNG, JPEG, WebP or GIF image." : avatar.error.message,
    };
  }

  let side: { width: number; height: number };
  try {
    const bitmap = await createImageBitmap(new Blob([bytes as BlobPart]));
    side = { width: bitmap.width, height: bitmap.height };
    bitmap.close();
  } catch {
    return { ok: false, message: "That image could not be decoded." };
  }
  if (side.width > MAX_SIDE_PX || side.height > MAX_SIDE_PX) {
    return {
      ok: false,
      message: `That image is ${side.width}×${side.height}; hosts show avatars up to ${MAX_SIDE_PX} pixels on a side.`,
    };
  }
  return { ok: true, bytes, format: avatar.value.format };
}
