// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import { Bytes, Hex, Struct, u8, Vector } from "@polkadot-api/substrate-bindings";
import { fromHex } from "polkadot-api/utils";
import { describe, expect, it } from "vitest";

import { avatarDigestOf } from "@humanity/shared/avatar/profile-avatar.ts";

/**
 * The digest and the encoded records below are fixed vectors of the record
 * format: the bytes that a publisher writes and a host reads.
 */
const DIGEST = "0x0bd1bb57e3f9ea801956a770fe1068f950383547aca45e1d3d354d57d014cb0c";
/** A record with one avatar entry, up to its format: PNG, JPEG, WebP and GIF end in A, B, C and D. */
const AVATAR_RECORD = "BIgAC9G7V+P56oAZVqdw/hBo+VA4NUespF4dPTVNV9AUyww";
/** An entry of a kind this reader does not know, then a PNG avatar. */
const UNKNOWN_THEN_AVATAR_HEX = "080807aa88000bd1bb57e3f9ea801956a770fe1068f950383547aca45e1d3d354d57d014cb0c00";
/** One avatar entry with a byte after the format. */
const EXTENDED_AVATAR_HEX = "048c000bd1bb57e3f9ea801956a770fe1068f950383547aca45e1d3d354d57d014cb0c00aa";
const OTHER_DIGEST = `0x${"cd".repeat(32)}`;

const AVATAR = 0;
const PNG = 0;
const JPEG = 1;

const recordCodec = Vector(Bytes());
const avatarCodec = Struct({ cid: Hex(32), format: u8 });
const base64 = (bytes: Uint8Array) => btoa(Array.from(bytes, (byte) => String.fromCharCode(byte)).join(""));

const entry = (index: number, payload: Uint8Array) => Uint8Array.from([index, ...payload]);
const avatar = (digest: string, format = PNG) => entry(AVATAR, avatarCodec.enc({ cid: digest, format }));
const record = (...entries: Uint8Array[]) => base64(recordCodec.enc(entries));

describe("avatarDigestOf", () => {
  it("reads the digest of an avatar in each format", () => {
    for (const [format, last] of ["A", "B", "C", "D"].entries()) {
      expect(avatarDigestOf(`${AVATAR_RECORD}${last}`)).toBe(DIGEST);
      expect(record(avatar(DIGEST, format))).toBe(`${AVATAR_RECORD}${last}`);
    }
  });

  it("skips entries of other kinds, wherever the avatar is", () => {
    expect(avatarDigestOf(base64(fromHex(UNKNOWN_THEN_AVATAR_HEX)))).toBe(DIGEST);
    expect(avatarDigestOf(record(avatar(DIGEST), entry(9, Uint8Array.from([1, 2, 3]))))).toBe(DIGEST);
  });

  it("uses the first avatar entry it understands", () => {
    expect(avatarDigestOf(record(avatar(DIGEST), avatar(OTHER_DIGEST)))).toBe(DIGEST);
    expect(avatarDigestOf(record(avatar(OTHER_DIGEST, 9), avatar(DIGEST, JPEG)))).toBe(DIGEST);
  });

  it("reads an avatar entry that is not one digest and a known format as no avatar", () => {
    expect(avatarDigestOf(base64(fromHex(EXTENDED_AVATAR_HEX)))).toBeNull();
    expect(avatarDigestOf(record(avatar(DIGEST, 4)))).toBeNull();
    for (const length of [0, 31, 32]) {
      expect(avatarDigestOf(record(entry(AVATAR, new Uint8Array(length))))).toBeNull();
    }
  });

  it("reads a record without an avatar as none", () => {
    expect(avatarDigestOf("AA==")).toBeNull();
    expect(avatarDigestOf(record(new Uint8Array(0)))).toBeNull();
    expect(avatarDigestOf(record(entry(1, Uint8Array.from([1, 2, 3]))))).toBeNull();
  });

  it("rejects text that is not exactly one record", () => {
    const wire = recordCodec.enc([avatar(DIGEST)]);
    expect(avatarDigestOf(base64(Uint8Array.from([...wire, 0])))).toBeNull();
    expect(avatarDigestOf(base64(wire.subarray(0, wire.length - 1)))).toBeNull();
    expect(avatarDigestOf("")).toBeNull();
    expect(avatarDigestOf("not base64!")).toBeNull();
  });

  it("rejects a length that is not in its shortest form", () => {
    const one = avatar(DIGEST);
    // The count of entries, 1, in the two-byte form.
    expect(avatarDigestOf(base64(Uint8Array.from([0x05, 0x00, one.length << 2, ...one])))).toBeNull();
    // The length of the entry in the two-byte form.
    expect(avatarDigestOf(base64(Uint8Array.from([0x04, (one.length << 2) | 1, 0x00, ...one])))).toBeNull();
  });

  it("rejects base64 that is not the canonical encoding of its bytes", () => {
    const text = `${AVATAR_RECORD}A`;
    // 40 bytes, so the text ends in padding.
    const padded = record(avatar(DIGEST), entry(9, Uint8Array.from([1, 2])));
    expect(padded.endsWith("==")).toBe(true);
    expect(avatarDigestOf(padded)).toBe(DIGEST);
    expect(avatarDigestOf(padded.replace(/=+$/, ""))).toBeNull();
    expect(avatarDigestOf(text.replace("+", "-").replace("/", "_"))).toBeNull();
    expect(avatarDigestOf(`${text.slice(0, 20)} ${text.slice(20)}`)).toBeNull();
  });

  it("rejects a record over 16 KiB, and reads one of exactly 16 KiB", () => {
    const one = avatar(DIGEST);
    // Two entries: 1 byte for the count, 1 for the avatar's length, 2 for the filler's.
    const fillerLength = 16 * 1024 - 4 - one.length;
    const exact = recordCodec.enc([one, new Uint8Array(fillerLength).fill(9)]);
    expect(exact.length).toBe(16 * 1024);
    expect(avatarDigestOf(base64(exact))).toBe(DIGEST);

    const over = recordCodec.enc([one, new Uint8Array(fillerLength + 1).fill(9)]);
    expect(over.length).toBe(16 * 1024 + 1);
    expect(avatarDigestOf(base64(over))).toBeNull();
    // Text that is too long is not decoded: this one is not base64.
    expect(avatarDigestOf("!".repeat(4 * Math.ceil((16 * 1024) / 3) + 1))).toBeNull();
  });

  it("ignores whitespace around the record text", () => {
    expect(avatarDigestOf(`  ${AVATAR_RECORD}A\n`)).toBe(DIGEST);
  });
});
