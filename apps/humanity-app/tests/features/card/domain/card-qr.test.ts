// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import { describe, expect, it } from "vitest";

import { cardQrPayload, qrInkFor } from "@features/card/domain/card-qr.ts";
import { PLASTIC, RANK_DESIGNS } from "@humanity/shared/card-looks/designs.ts";

describe("cardQrPayload", () => {
  it("is the bare owner account, the one both scanners turn into a chat", () => {
    expect(cardQrPayload({ ownerAccount: "15oF4uVJwmo4TdGW7VfQxNLavjCXviqxT9S1MgbjMNHr6Sp5" })).toBe(
      "15oF4uVJwmo4TdGW7VfQxNLavjCXviqxT9S1MgbjMNHr6Sp5",
    );
    expect(cardQrPayload({ ownerAccount: "  5Alice " })).toBe("5Alice");
  });

  it("draws no code for an unregistered name", () => {
    expect(cardQrPayload({ ownerAccount: null })).toBeNull();
    expect(cardQrPayload({ ownerAccount: "" })).toBeNull();
  });
});

describe("qrInkFor", () => {
  it("prints dark on every material but the black ones", () => {
    expect(qrInkFor(PLASTIC.body.tint, PLASTIC.body.tint2)).toBe("#101114");
    expect(qrInkFor(RANK_DESIGNS.fresh.body.tint, RANK_DESIGNS.fresh.body.tint2)).toBe("#101114");
    expect(qrInkFor(RANK_DESIGNS.strong.body.tint, RANK_DESIGNS.strong.body.tint2)).toBe("#F4F4F5");
    expect(qrInkFor(RANK_DESIGNS.veteran.body.tint, RANK_DESIGNS.veteran.body.tint2)).toBe("#F4F4F5");
  });

  it("keeps every material's code at 3:1 or better against both ends of its gradient", () => {
    const luminance = (hex: string) => {
      const n = parseInt(hex.slice(1), 16);
      const [r, g, b] = [16, 8, 0].map((shift) => {
        const x = ((n >> shift) & 255) / 255;
        return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
      }) as [number, number, number];
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const contrast = (a: string, b: string) => {
      const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
      return (hi + 0.05) / (lo + 0.05);
    };
    for (const { body } of [PLASTIC, ...Object.values(RANK_DESIGNS)]) {
      const [b1, b2] = [body.tint, body.tint2];
      const ink = qrInkFor(b1, b2);
      expect(Math.min(contrast(ink, b1), contrast(ink, b2)), `${b1}/${b2}`).toBeGreaterThanOrEqual(2.95);
    }
  });

  it("treats an unknown colour as mid grey", () => {
    expect(qrInkFor("silver", "not a colour")).toBe("#101114");
  });
});
