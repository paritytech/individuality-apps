// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import { describe, expect, it } from "vitest";

import { NAME_ROOM } from "@humanity/shared/card-looks/card-layout.ts";
import { fitFlatName, flatNameWidth } from "@humanity/shared/pocket/flat-name.ts";

describe("fitFlatName", () => {
  it("leaves a name that fits the materials card's room as it is", () => {
    for (const name of ["alice.01", "maximilian-alexander.01", "5Grwva…GKutQY"]) expect(fitFlatName(name)).toBe(name);
  });

  it("cuts a longer name short with three dots, within the room", () => {
    for (const name of [
      "wolfeschlegelsteinhausen.9999",
      "WWWWWWWWWWWWWWWWWWWW.42",
      "5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY",
    ]) {
      const fitted = fitFlatName(name);
      expect(fitted.endsWith("..."), name).toBe(true);
      expect(name.startsWith(fitted.slice(0, -3)), name).toBe(true);
      expect(flatNameWidth(fitted), name).toBeLessThanOrEqual(NAME_ROOM);
    }
  });

  it("weighs wide letters wider than narrow ones", () => {
    expect(fitFlatName("W".repeat(40)).length).toBeLessThan(fitFlatName("i".repeat(80)).length);
    expect(flatNameWidth("WWWW")).toBeGreaterThan(flatNameWidth("iiii") * 3);
  });

  it("drops a dot left at the cut, so the name does not end in four", () => {
    const fitted = fitFlatName(`${"a".repeat(30)}.${"b".repeat(30)}`, flatNameWidth(`${"a".repeat(30)}....`));
    expect(fitted).toBe(`${"a".repeat(30)}...`);
  });

  it("counts a character outside ASCII at least as wide as a wide Latin letter's share", () => {
    expect(flatNameWidth("é")).toBeGreaterThan(flatNameWidth("e"));
    expect(flatNameWidth("名")).toBeGreaterThanOrEqual(16);
  });
});
