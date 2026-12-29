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
import { cardStateTag, type HumanityCardState } from "@humanity/shared/card/humanity-card-state.ts";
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

import { read, state, stateOf } from "../../../support/card-states.ts";

const member = (tenureGames: number | null, activeWeeks = 3): HumanityCardState =>
  state.member({ tenureGames, row: { streak: { tag: "Attended", count: activeWeeks } } });
const atRisk = (tenureGames: number | null): HumanityCardState => state.atRisk({ tenureGames });
const suspended = (tenureGames: number | null): HumanityCardState => state.suspended({ tenureGames });
/** Under the threshold: at it, the card is finishing, a member's already. */
const candidate = (score: number, personhoodThreshold: number): HumanityCardState => state.candidate(score, personhoodThreshold);

/** Every standing the app shows a card for. */
const STATES: Record<string, HumanityCardState> = {
  "not enrolled": state.notEnrolled(),
  device: state.devicehood(),
  "candidate 0": candidate(0, 10),
  "candidate 4/10": candidate(4, 10),
  "candidate 9/10": candidate(9, 10),
  "finishing, register": state.finishingRegister(),
  "finishing, ring": stateOf(read.finishingRing({ tenureGames: 1 })),
  ...Object.fromEntries(TENURE_RANKS.map((rank) => [rank.id, member(rank.fromGames)])),
  "at risk": atRisk(26),
  "not playing": state.memberOut({ tenureGames: 26 }),
  "can be removed": state.memberRemovable({ tenureGames: 26 }),
  suspended: suspended(52),
  restoring: state.restoring({ tenureGames: 52 }),
  removed: state.removed(),
};

const ART: CardArt = { art: "0x01", qr: "0x02", overlay: "0x03" };
const NAME_OF = Object.fromEntries(
  (Object.keys(CARD_MATERIALS) as CardMaterialName[]).map((name) => [CARD_MATERIALS[name].id, name]),
);
const float = (bits: unknown) => new Float32Array(new Uint32Array([bits as number]).buffer)[0];

describe("cardLookOf", () => {
  it.each(Object.entries(STATES))("reads %s by the Pocket card's road", (_, card) => {
    expect(cardLookOf(card)).toEqual(lookOf(toPocketFaceState(card)));
  });

  it("ranks a member by tenure, never by the streak", () => {
    expect(cardLookOf(member(1, 52)).rank?.id).toBe("fresh");
    expect(cardLookOf(member(52, 1)).rank?.id).toBe("veteran");
    for (const rank of TENURE_RANKS) {
      expect(cardLookOf(member(rank.fromGames)).rank?.id).toBe(rank.id);
      expect(cardLookOf(atRisk(rank.fromGames)).rank?.id).toBe(rank.id);
      expect(cardLookOf(suspended(rank.fromGames)).rank?.id).toBe(rank.id);
    }
  });

  it("gives a candidate the share of the threshold as progress", () => {
    expect(cardLookOf(candidate(4, 10)).progress).toBe(0.4);
    expect(cardLookOf(candidate(9, 10)).progress).toBe(0.9);
    expect(cardLookOf(candidate(0, 10)).progress).toBe(0);
  });

  // .claude/plans/standing/words-draft.md, "Card status": the words and the overlay of each standing.
  it.each([
    ["at risk", "Strong Member \u00B7 At risk", "tab"],
    ["not playing", "Strong Member \u00B7 Not playing", "none"],
    ["can be removed", "Strong Member \u00B7 Can be removed", "tab"],
    ["restoring", "Veteran Member \u00B7 Restoring\u2026", "cut"],
    ["suspended", "Veteran Member \u00B7 Suspended", "cut"],
    ["removed", "Membership ended", "cut"],
    ["candidate 4/10", "Candidate", "none"],
    ["finishing, ring", "Fresh Member", "none"],
  ])("says %s as %s, with the %s overlay", (name, status, overlay) => {
    expect(cardLookOf(STATES[name]!)).toMatchObject({ status, overlay });
  });

  it("says Candidate for a candidate who is out of the games, with nothing added", () => {
    const out = stateOf(read.candidate({ row: { score: 0 }, seat: { list: "archived", archivedSince: 1 } }));
    expect(cardLookOf(out)).toMatchObject({ stage: "candidate", status: "Candidate", overlay: "none" });
  });
});

describe("the layers the card draws", () => {
  const stack = (card: HumanityCardState) => cardLayers(cardLookOf(card), ART).map((layer) => NAME_OF[layer.material]);

  it("draws each standing's stack", () => {
    expect(stack(STATES["device"]!)).toEqual(["body", "ink", "ink", "ink", "coat"]);
    expect(stack(STATES["not enrolled"]!)).toEqual(["body", "ink", "ink", "ink", "coat"]);
    expect(stack(STATES["candidate 4/10"]!)).toEqual(["body", "ink", "ink", "ink", "ink", "progress", "coat"]);
    for (const rank of TENURE_RANKS) expect(stack(member(rank.fromGames))).toEqual(["body", "ink", "ink", "ink", "coat"]);
    expect(stack(atRisk(26))).toEqual(["body", "ink", "ink", "ink", "coat", "sticker"]);
    expect(stack(STATES["can be removed"]!)).toEqual(["body", "ink", "ink", "ink", "coat", "sticker"]);
    // Not playing adds words only: no new art.
    expect(stack(STATES["not playing"]!)).toEqual(["body", "ink", "ink", "ink", "coat"]);
    for (const cut of [suspended(52), STATES["restoring"]!, STATES["removed"]!]) {
      expect(stack(cut)).toEqual(["body", "ink", "ink", "ink", "coat", "ink", "ink", "ink"]);
    }
  });

  it("fills the progress line to the candidate's share", () => {
    const progress = cardLayers(cardLookOf(candidate(4, 10)), ART).find((layer) => NAME_OF[layer.material] === "progress");
    expect(float(progress?.args[1]?.value)).toBeCloseTo(0.4);
  });

  it("raises the wordmark out of a member's metal only", () => {
    const relief = (card: HumanityCardState) => float(cardLayers(cardLookOf(card), ART)[0]?.args[8]?.value);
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
    const face = cardFaceOf(cardLookOf(state.devicehood()));
    expect(face.vars).toMatchObject(bodyOf(PLASTIC));
    expect(face).toMatchObject({ wordmark: "none", progress: null, stipple: false, overlay: "none" });
  });

  it("prints a candidate's wordmark in the ink of their progress, over the plastic", () => {
    for (const [score, share] of [[0, 0], [5, 0.5], [9, 0.9]] as const) {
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

  it("keeps the member's card under the tab and the cut", () => {
    const strong = cardFaceOf(cardLookOf(atRisk(26)));
    expect(strong.vars).toMatchObject({
      ...bodyOf(RANK_DESIGNS.strong),
      "--c-tab": CAUTION_TAB.colour,
      "--c-tab-symbol": CAUTION_TAB.symbol,
    });
    expect(strong.overlay).toBe("tab");
    const veteran = cardFaceOf(cardLookOf(suspended(52)));
    expect(veteran.vars).toMatchObject({
      ...bodyOf(RANK_DESIGNS.veteran),
      "--c-rim": rgba(SUSPENDED_PUNCH.rim.colour, SUSPENDED_PUNCH.rim.amount),
      // Black: the upper rim is a faint light edge, where a shade would not show.
      "--c-shade": rgba(SUSPENDED_PUNCH.edge.colour, SUSPENDED_PUNCH.edge.amount),
    });
    expect(veteran.overlay).toBe("cut");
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
    for (const card of Object.values(STATES)) {
      const look = cardLookOf(card);
      const print = look.progress === null ? [] : [candidatePrint(look.progress).colour];
      for (const value of Object.values(cardFaceOf(look).vars)) {
        for (const hex of value.match(/#[0-9a-f]{6}/gi) ?? []) {
          expect(new Set([...known, ...print]), `${cardStateTag(card)}: ${hex}`).toContain(hex.toUpperCase());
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
    expect(cardReaderLabel(STATES["finishing, ring"]!)).toBe("Fresh Member");
    expect(cardReaderLabel(atRisk(52))).toBe("Veteran Member, at risk");
    expect(cardReaderLabel(suspended(2))).toBe("Returning Member, suspended");
    expect(cardReaderLabel(STATES["not playing"]!)).toBe("Strong Member, not playing");
    expect(cardReaderLabel(STATES["can be removed"]!)).toBe("Strong Member, can be removed");
    expect(cardReaderLabel(STATES["restoring"]!)).toBe("Veteran Member, restoring");
  });

  it("names no rank for a member whose tenure is not known, as the card does not", () => {
    expect(cardReaderLabel(member(null))).toBe("Member");
    expect(cardReaderLabel(atRisk(null))).toBe("Member, at risk");
    expect(cardReaderLabel(suspended(null))).toBe("Member, suspended");
  });

  it("reads an ended Membership as its words alone: it is no member's card", () => {
    expect(cardReaderLabel(state.removed())).toBe("Membership ended");
  });

  it("keeps the state's own words before membership", () => {
    expect(cardReaderLabel(candidate(4, 10))).toBe("Candidate");
    expect(cardReaderLabel(state.devicehood())).toBe("Person");
    expect(cardReaderLabel(state.notEnrolled())).toBe("Not ready yet");
  });
});

describe("STAGE_LOOKS", () => {
  it("is each stage's plain card, a member's at the first rank", () => {
    expect(STAGE_LOOKS.device.stage).toBe("device");
    expect(STAGE_LOOKS.candidate.stage).toBe("candidate");
    expect(STAGE_LOOKS.member.rank?.id).toBe(TENURE_RANKS[0]!.id);
  });
});
