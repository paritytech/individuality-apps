// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/** Canonical material IDs. The product supplies the artwork and all arguments. */
export const MATERIAL_IDS = {
  paper: "0x9b6a1fb54a64813581ec81b8b9cae059efc8346886d37b34556a72fa84b1cf17",
  raised: "0xc22b27a56f37fdb1c3253611fdb9af441bdb34f5329fe2d990ddefcf79ab349b",
  // Border ink is printed in these two finishes. Glint is reserved for outlined foil.
  glint: "0x20a63ba50350572fa0b5e5ad496497d37952f93fa5eefd1beae5f8d1e4026401",
  print: "0xafe687377aec4871cc703b3e3b2e827f717189b9a6be50d0ce889f6503cfce4c",
  strip: "0x94b87b64d42c0c619d2eaf3558ece2cb61acaed14e12efa3fb7d333b875cf171",
} as const;
