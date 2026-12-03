// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * The avatar that a `profile` text record points at, read by the reader rules
 * of the truapi RFC "Core-resolved public profiles".
 *
 * The record is the standard base64 of a SCALE `ProfileRecord`: a `Vec` of
 * entries, each as length-prefixed bytes that start with the entry's variant
 * index. This reader uses only the `Avatar` entry, index 0, and skips every
 * other entry. An `Avatar` entry is the image's Bulletin CID as its 32-byte
 * blake2b-256 digest, followed by the index of the image format.
 */
import { Bytes, Hex, Struct, u8, Vector } from "@polkadot-api/substrate-bindings";

/** The dotNS text record key a public profile is stored under. */
export const PROFILE_TEXT_RECORD_KEY = "profile";

/** A reader rejects avatar bytes over this size, so a larger image is not worth keeping on Bulletin. */
export const AVATAR_MAX_BYTES = 2 * 1024 * 1024;

/** A reader rejects a larger record. */
const RECORD_MAX_BYTES = 16 * 1024;
/** The longest base64 text whose bytes fit {@link RECORD_MAX_BYTES}. */
const RECORD_TEXT_MAX_LENGTH = 4 * Math.ceil(RECORD_MAX_BYTES / 3);
const AVATAR_ENTRY_INDEX = 0;
/** PNG, JPEG, WebP and GIF, by index. A later index is a format this reader does not know. */
const KNOWN_FORMATS = 4;

const recordCodec = Vector(Bytes());
const avatarCodec = Struct({ cid: Hex(32), format: u8 });

/**
 * The blake2b-256 digest of the avatar in `recordText`, which is the Bulletin
 * content hash of the image. It is the digest of the first `Avatar` entry that
 * is exactly one digest and a known format. Null when the text is not a
 * profile record or the record has no such entry.
 */
export function avatarDigestOf(recordText: string): `0x${string}` | null {
  const text = recordText.trim();
  if (text.length > RECORD_TEXT_MAX_LENGTH) return null;
  const bytes = decodeBase64(text);
  if (bytes == null || bytes.length > RECORD_MAX_BYTES) return null;
  const entries = decodeExact(recordCodec, bytes);
  if (entries == null) return null;
  for (const entry of entries) {
    if (entry[0] !== AVATAR_ENTRY_INDEX) continue;
    const avatar = decodeExact(avatarCodec, entry.subarray(1));
    if (avatar != null && avatar.format < KNOWN_FORMATS) return avatar.cid as `0x${string}`;
  }
  return null;
}

/**
 * Decodes `bytes` as exactly one value of `codec`. Null on a decode failure,
 * and when the value does not encode back to `bytes`: the decoders accept
 * trailing bytes, a field that ends early and a length that is not in its
 * shortest form. The codec reads from the start of the underlying buffer, so
 * a view at an offset is decoded from a copy.
 */
function decodeExact<T>(
  codec: { dec: (bytes: Uint8Array) => T; enc: (value: T) => Uint8Array },
  bytes: Uint8Array,
): T | null {
  try {
    const value = codec.dec(bytes.slice());
    const encoded = codec.enc(value);
    const same = encoded.length === bytes.length && encoded.every((byte, index) => byte === bytes[index]);
    return same ? value : null;
  } catch {
    return null;
  }
}

/**
 * The bytes of standard base64 with padding. Null for any other text, which
 * includes a text that is not the canonical encoding of its bytes: `atob`
 * accepts text without padding or with unused bits set.
 */
function decodeBase64(text: string): Uint8Array | null {
  let binary: string;
  try {
    binary = atob(text);
  } catch {
    return null;
  }
  if (btoa(binary) !== text) return null;
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}
