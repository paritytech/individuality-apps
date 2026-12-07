// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import { describe, expect, it } from "vitest";

import { profileNameOf } from "@humanity/shared/avatar/profile-name.ts";
import { parseHumanityUserId } from "@humanity/shared/identity/humanity-user-id.ts";

/** The profile name of the identity that the host's primary username `reported` parses to. */
const nameOf = (reported: string) => profileNameOf(parseHumanityUserId(reported));

describe("profileNameOf", () => {
  it("returns a lite name and a full name", () => {
    expect(nameOf("dave.01")).toBe("dave.01");
    expect(nameOf("dave")).toBe("dave");
    expect(nameOf("dave.01.testnet")).toBe("dave.01");
  });

  it("returns null without an identity", () => {
    expect(profileNameOf(null)).toBeNull();
  });

  it("returns null for a name that dotNS cannot contain", () => {
    for (const reported of ["Your card", "0x12ab...cdef", "-dave", "dave.x1", "a.b.01"]) {
      expect(nameOf(reported)).toBeNull();
    }
  });
});
