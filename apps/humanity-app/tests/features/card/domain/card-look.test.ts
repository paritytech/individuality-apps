// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/** The app's card reads the Pocket card's look: state to look by the Pocket's
 *  own road, look to layers for the materials, look to CSS for the fallback,
 *  every colour out of `card-looks/designs.ts`. */
import { describe, expect, it } from "vitest";

import {
  CAUTION_TAB,
  PLASTIC,
  PROGRESS_LINE,
  RANK_DESIGNS,
  SUSPENDED_PUNCH,
  candidatePrint,
  type CardDesign,
} from "@humanity/shared/card-looks/designs.ts";
import { cardLayers, type CardArt } from "@humanity/shared/card-looks/layers.ts";
import { lookOf } from "@humanity/shared/card-looks/look.ts";
import { BODY_FIELD, LIGHT_AT_REST, foilAtRest } from "@humanity/shared/card-looks/material-constants.ts";
import { CARD_MATERIALS, type CardMaterialName } from "@humanity/shared/card-looks/materials.ts";
import { TENURE_RANKS } from "@humanity/shared/card-looks/tenure.ts";
import { toPocketFaceState } from "@humanity/shared/pocket/pocket-face-state.ts";
import type { HumanityCardState } from "@humanity/shared/card/humanity-card-state.ts";
import {
  STAGE_LOOKS,
  cardFaceOf,
  cardLookOf,
  cardReaderLabel,
  punchMask,
  rgba,
  SHEEN_SCALE,
} from "@features/card/domain/card-look.ts";
import { qrInkFor } from "@features/card/domain/card-qr.ts";

const member = (tenureGames: number | null, activeWeeks = 3): HumanityCardState => ({
  kind: "member",
  activeWeeks,
  lastAttendedGame: 9,
  attendanceHistory: 0,
  window: 8,
  tenureGames,
});
const caution = (tenureGames: number | null): HumanityCardState => ({
  kind: "caution",
  activeWeeks: 1,
  misses: 1,
  allowedMisses: 1,
  window: 4,
  lastAttendedGame: 9,
  attendanceHistory: 0,
  tenureGames,
});
const suspended = (tenureGames: number | null): HumanityCardState => ({ kind: "suspended", reason: "attendance", tenureGames });
const candidate = (score: number, personhoodThreshold: number): HumanityCardState => ({
  kind: "candidate",
  score,
  personhoodThreshold,
  gamesRemaining: Math.max(0, personhoodThreshold - score),
});

/** Every standing the app shows a card for. */
const STATES: Record<string, HumanityCardState> = {
  "not enrolled": { kind: "not-enrolled" },
  device: { kind: "devicehood", personhoodThreshold: 10 },
  "candidate 0": candidate(0, 10),
  "candidate 4/10": candidate(4, 10),
  "candidate 10/10": candidate(10, 10),
  "membership ready": { ...member(1), kind: "membership-ready" } as HumanityCardState,
  ...Object.fromEntries(TENURE_RANKS.map((rank) => [rank.id, member(rank.fromGames)])),
  caution: caution(26),
  suspended: suspended(52),
};

const ART: CardArt = { art: "0x01", qr: "0x02", overlay: "0x03" };
const NAME_OF = Object.fromEntries(
  (Object.keys(CARD_MATERIALS) as CardMaterialName[]).map((name) => [CARD_MATERIALS[name].id, name]),
);
const float = (bits: unknown) => new Float32Array(new Uint32Array([bits as number]).buffer)[0];

describe("cardLookOf", () => {
  it.each(Object.entries(STATES))("reads %s by the Pocket card's road", (_, state) => {
    expect(cardLookOf(state)).toEqual(lookOf(toPocketFaceState(state)));
  });

  it("ranks a member by tenure, never by the streak", () => {
    expect(cardLookOf(member(1, 52)).rank?.id).toBe("fresh");
    expect(cardLookOf(member(52, 1)).rank?.id).toBe("veteran");
    for (const rank of TENURE_RANKS) {
      expect(cardLookOf(member(rank.fromGames)).rank?.id).toBe(rank.id);
      expect(cardLookOf(caution(rank.fromGames)).rank?.id).toBe(rank.id);
      expect(cardLookOf(suspended(rank.fromGames)).rank?.id).toBe(rank.id);
    }
  });

  it("gives a candidate the share of the threshold as progress", () => {
    expect(cardLookOf(candidate(4, 10)).progress).toBe(0.4);
    expect(cardLookOf(candidate(12, 10)).progress).toBe(1);
    expect(cardLookOf(candidate(3, 0)).progress).toBe(0);
  });
});

describe("the layers the card draws", () => {
  const stack = (state: HumanityCardState) => cardLayers(cardLookOf(state), ART).map((layer) => NAME_OF[layer.material]);

  it("draws each standing's stack", () => {
    expect(stack(STATES["device"]!)).toEqual(["body", "ink", "ink", "ink", "coat"]);
    expect(stack(STATES["not enrolled"]!)).toEqual(["body", "ink", "ink", "ink", "coat"]);
    expect(stack(STATES["candidate 4/10"]!)).toEqual(["body", "ink", "ink", "ink", "ink", "progress", "coat"]);
    for (const rank of TENURE_RANKS) expect(stack(member(rank.fromGames))).toEqual(["body", "ink", "ink", "ink", "coat"]);
    expect(stack(caution(26))).toEqual(["body", "ink", "ink", "ink", "coat", "sticker"]);
    expect(stack(suspended(52))).toEqual(["body", "ink", "ink", "ink", "coat", "ink", "ink", "ink"]);
  });

  it("fills the progress line to the candidate's share", () => {
    const progress = cardLayers(cardLookOf(candidate(4, 10)), ART).find((layer) => NAME_OF[layer.material] === "progress");
    expect(float(progress?.args[1]?.value)).toBeCloseTo(0.4);
  });

  it("raises the wordmark out of a member's metal only", () => {
    const relief = (state: HumanityCardState) => float(cardLayers(cardLookOf(state), ART)[0]?.args[8]?.value);
    expect(relief(STATES["device"]!)).toBe(0);
    expect(relief(candidate(4, 10))).toBe(0);
    expect(relief(member(1))).toBeCloseTo(RANK_DESIGNS.fresh.body.relief);
  });
});

/**
 * The body colours a design gives its CSS card: the material's gradient
 * (`0.2 x + 0.8 y`, 166 degrees), and its sheen at the strength it adds it
 * (0.3 of the amount), its band across 38 degrees; a foil mark as it shows
 * at rest.
 */
const bodyOf = (design: CardDesign) => ({
  "--c-b1": design.body.tint,
  "--c-b2": design.body.tint2,
  "--c-bg": `linear-gradient(166deg, ${design.body.tint} 0%, ${design.body.tint2} 100%)`,
  "--c-sheen": rgba(design.body.sheen[0], 0.3 * design.body.sheen[1]),
  "--c-sheen-angle": "38deg",
  "--c-ink": design.ink,
  "--c-mark": design.mark.foil ? foilAtRest(design.mark.colour) : design.mark.colour,
  "--c-qr": qrInkFor(design.body.tint, design.body.tint2),
});

describe("cardFaceOf, the CSS card", () => {
  it("draws the device card in the plastic, with no wordmark and no line", () => {
    const face = cardFaceOf(cardLookOf({ kind: "devicehood", personhoodThreshold: 10 }));
    expect(face.vars).toMatchObject(bodyOf(PLASTIC));
    expect(face).toMatchObject({ wordmark: "none", progress: null, stipple: false, overlay: "none" });
  });

  it("prints a candidate's wordmark in the ink of their progress, over the plastic", () => {
    for (const [score, share] of [[0, 0], [5, 0.5], [10, 1]] as const) {
      const face = cardFaceOf(cardLookOf(candidate(score, 10)));
      const print = candidatePrint(share);
      expect(face.vars).toMatchObject({
        ...bodyOf(PLASTIC),
        "--c-wordmark": print.colour,
        "--c-wordmark-o": String(print.amount),
        "--c-progress": PROGRESS_LINE.colour,
      });
      expect(face).toMatchObject({ wordmark: "printed", progress: share });
    }
  });

  it.each(TENURE_RANKS.map((rank) => [rank.id, rank.fromGames] as const))(
    "draws the %s member in the rank's metal, the wordmark raised",
    (id, games) => {
      const face = cardFaceOf(cardLookOf(member(games)));
      const design = RANK_DESIGNS[id];
      expect(face.vars).toMatchObject(bodyOf(design));
      expect(face).toMatchObject({ wordmark: "raised", progress: null, stipple: design.stipple > 0, overlay: "none" });
    },
  );

  it("keeps the member's card under Caution's tab and Suspended's punch", () => {
    const strong = cardFaceOf(cardLookOf(caution(26)));
    expect(strong.vars).toMatchObject({
      ...bodyOf(RANK_DESIGNS.strong),
      "--c-tab": CAUTION_TAB.colour,
      "--c-tab-symbol": CAUTION_TAB.symbol,
    });
    expect(strong.overlay).toBe("caution");
    const veteran = cardFaceOf(cardLookOf(suspended(52)));
    expect(veteran.vars).toMatchObject({
      ...bodyOf(RANK_DESIGNS.veteran),
      "--c-rim": rgba(SUSPENDED_PUNCH.rim.colour, SUSPENDED_PUNCH.rim.amount),
      // Black: the upper rim is a faint light edge, where a shade would not show.
      "--c-shade": rgba(SUSPENDED_PUNCH.edge.colour, SUSPENDED_PUNCH.edge.amount),
    });
    expect(veteran.overlay).toBe("suspended");
    expect(cardFaceOf(cardLookOf(suspended(2))).vars).toMatchObject({
      "--c-shade": rgba(SUSPENDED_PUNCH.shade.colour, SUSPENDED_PUNCH.shade.amount),
    });
  });

  it("lays the sheen's band through the material's centre line at rest", () => {
    const vars = cardFaceOf(cardLookOf(member(1))).vars;
    // The gradient is SHEEN_SCALE times the card, so its middle sits at (SHEEN_SCALE / 2 - (SHEEN_SCALE - 1) * position).
    const middle = (position: string) => SHEEN_SCALE / 2 - (SHEEN_SCALE - 1) * (Number.parseFloat(position) / 100);
    const { centre, follow } = BODY_FIELD.sheen;
    expect(middle(vars["--c-sheen-x"]!)).toBeCloseTo(centre.x - LIGHT_AT_REST.x * follow.x, 2);
    expect(middle(vars["--c-sheen-y"]!)).toBeCloseTo(centre.y - LIGHT_AT_REST.y * follow.y, 2);
    // About as wide as the material's band: under a tenth of the gradient's line either side.
    expect(Number.parseFloat(vars["--c-sheen-reach"]!)).toBeGreaterThan(5);
    expect(Number.parseFloat(vars["--c-sheen-reach"]!)).toBeLessThan(12);
  });

  it("names no colour that is not the design's", () => {
    const designs = [PLASTIC, ...Object.values(RANK_DESIGNS)];
    const known = new Set(
      [
        ...designs.flatMap((d) => [
          d.body.tint,
          d.body.tint2,
          d.ink,
          d.mark.foil ? foilAtRest(d.mark.colour) : d.mark.colour,
          qrInkFor(d.body.tint, d.body.tint2),
        ]),
        PROGRESS_LINE.colour,
        CAUTION_TAB.colour,
        CAUTION_TAB.symbol,
      ].map((hex) => hex.toUpperCase()),
    );
    for (const state of Object.values(STATES)) {
      const look = cardLookOf(state);
      const print = look.progress === null ? [] : [candidatePrint(look.progress).colour];
      for (const value of Object.values(cardFaceOf(look).vars)) {
        for (const hex of value.match(/#[0-9a-f]{6}/gi) ?? []) {
          expect(new Set([...known, ...print]), `${state.kind}: ${hex}`).toContain(hex.toUpperCase());
        }
      }
    }
  });
});

describe("punchMask", () => {
  it("takes the hole and the corner out where the punch is, on the far side from behind", () => {
    const { hole } = SUSPENDED_PUNCH;
    expect(punchMask()).toContain(`circle at calc(100% - calc(var(--dp) * ${-hole.x})) calc(var(--dp) * ${hole.y})`);
    expect(punchMask()).toContain("linear-gradient(315deg");
    expect(punchMask("back")).toContain(`circle at calc(var(--dp) * ${-hole.x}) calc(var(--dp) * ${hole.y})`);
    expect(punchMask("back")).toContain("linear-gradient(45deg");
  });
});

describe("cardReaderLabel", () => {
  it("leads a member's words with the rank the card shows", () => {
    expect(cardReaderLabel(member(26))).toBe("Strong Member");
    expect(cardReaderLabel(STATES["membership ready"]!)).toBe("Fresh Member");
    expect(cardReaderLabel(caution(52))).toBe("Veteran Member, at risk");
    expect(cardReaderLabel(suspended(2))).toBe("Returning Member, suspended");
  });

  it("names no rank for a member whose tenure is not known, as the card does not", () => {
    expect(cardReaderLabel(member(null))).toBe("Member");
    expect(cardReaderLabel(caution(null))).toBe("Member, at risk");
    expect(cardReaderLabel(suspended(null))).toBe("Member, suspended");
  });

  it("keeps the state's own words before membership", () => {
    expect(cardReaderLabel(candidate(4, 10))).toBe("Candidate");
    expect(cardReaderLabel({ kind: "devicehood" })).toBe("Person");
    expect(cardReaderLabel({ kind: "not-enrolled" })).toBe("Not ready yet");
  });
});

describe("STAGE_LOOKS", () => {
  it("is each stage's plain card, a member's at the first rank", () => {
    expect(STAGE_LOOKS.device.stage).toBe("device");
    expect(STAGE_LOOKS.candidate.stage).toBe("candidate");
    expect(STAGE_LOOKS.member.rank?.id).toBe(TENURE_RANKS[0]!.id);
  });
});
