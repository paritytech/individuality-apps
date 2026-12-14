// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/** A picked photo, cut to a centred circle on a transparent square and
 *  scaled down to what an avatar needs: bytes small enough to publish, and
 *  the same image as a data URL for the card and device storage.
 *
 *  The circle is in the image because the Pocket card draws the published
 *  avatar as it is: the host's card vocabulary cannot clip an image, so a
 *  square photo would sit square on the card. WebP keeps the transparency at
 *  a photo's size; a WebView that cannot encode it answers with PNG. */

const EDGE = 256;
const QUALITY = 0.9;

export interface ProfilePhoto {
  /** What is published as the avatar. */
  bytes: Uint8Array;
  /** The same image, for `<img src>` and device storage. */
  dataUrl: string;
}

export async function profilePhoto(file: Blob): Promise<ProfilePhoto> {
  const bitmap = await createImageBitmap(file);
  try {
    const side = Math.min(bitmap.width, bitmap.height);
    const canvas = document.createElement("canvas");
    canvas.width = EDGE;
    canvas.height = EDGE;
    const context = canvas.getContext("2d");
    if (context == null) throw new Error("no 2d canvas context");
    context.beginPath();
    context.arc(EDGE / 2, EDGE / 2, EDGE / 2, 0, Math.PI * 2);
    context.clip();
    context.drawImage(
      bitmap,
      (bitmap.width - side) / 2,
      (bitmap.height - side) / 2,
      side,
      side,
      0,
      0,
      EDGE,
      EDGE,
    );
    // An encoder the WebView lacks is answered with PNG, which also keeps the transparency.
    const blob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (made) => (made == null ? reject(new Error("the photo could not be encoded")) : resolve(made)),
        "image/webp",
        QUALITY,
      );
    });
    const bytes = new Uint8Array(await blob.arrayBuffer());
    return { bytes, dataUrl: await imageDataUrl(bytes, blob.type) };
  } finally {
    bitmap.close();
  }
}

/** Image bytes as a data URL, for an avatar read back from the chain. */
export function imageDataUrl(bytes: Uint8Array, mimeType: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error("the photo could not be read"));
    reader.readAsDataURL(new Blob([bytes as BlobPart], { type: mimeType }));
  });
}
