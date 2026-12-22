// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import { androidLimits, type RendererNode } from "@parity/product-sdk/renderer";
import { describe, expect, it } from "vitest";

import { CAUTION_TAB, INK, PLASTIC, RANK_DESIGNS, SUSPENDED_PUNCH, designOf, type CardDesign } from "@humanity/shared/card-looks/designs.ts";
import { DARK_THEME, FLAT_LIGHT, colourOf, deltaE, flatCardOf, luminance } from "@humanity/shared/card-looks/flat.ts";
import { lookOf, STATUS_DOT, type CardLook } from "@humanity/shared/card-looks/look.ts";
import { TENURE_RANKS } from "@humanity/shared/card-looks/tenure.ts";
import {
  CARD_RADIUS,
  MARK,
  NAME,
  NAME_ROOM,
  QR_BOX,
  STATUS,
  STRIPE_BOX,
  STRIPE_WIDTH,
  WORDMARK_CROP,
  WORDMARK_SLICES,
} from "@humanity/shared/card-looks/card-layout.ts";
import { fitFlatName, flatNameWidth } from "@humanity/shared/pocket/flat-name.ts";
import { humanityFace, type PocketFaceState } from "@humanity/shared/pocket/humanity-face.ts";

import { androidVerdict, hostLayoutProblems, imagesIn, missingImages } from "./face-rules.ts";

type Rgb = readonly [number, number, number];
type Node = {
  tag: string;
  value?: { modifiers?: { tag: string; value: unknown }[]; props?: Record<string, unknown>; children?: Node[] };
};

/** Every standing a card can be in: each rank as a member, with each mark, suspended, restoring and removed, the device card and candidates along the line. */
const STATES: Record<string, PocketFaceState> = {
  device: { stage: "new" },
  ...Object.fromEntries(
    [0, 1, 3, 5, 9, 10, 12].map((score) => [`candidate ${score}/10`, { stage: "candidate", score, threshold: 10 } as PocketFaceState]),
  ),
  "member without a tenure": { stage: "member", mark: null, tenureGames: null },
  ...Object.fromEntries(
    TENURE_RANKS.flatMap((rank) => {
      const tenureGames = rank.fromGames;
      const states: [string, PocketFaceState][] = [
        [`${rank.id}`, { stage: "member", mark: null, tenureGames }],
        [`${rank.id}, at risk`, { stage: "member", mark: "at-risk", tenureGames }],
        [`${rank.id}, not playing`, { stage: "member", mark: "out", tenureGames }],
        [`${rank.id}, can be removed`, { stage: "member", mark: "removable", tenureGames }],
        [`${rank.id}, restoring`, { stage: "suspended", restoring: true, tenureGames }],
        [`${rank.id}, suspended`, { stage: "suspended", restoring: false, tenureGames }],
        [`${rank.id}, removed`, { stage: "removed", tenureGames }],
      ];
      return states;
    }),
  ),
};

const NAME_TEXT = "alice.01";
const faceOf = (state: PocketFaceState, fill?: number) =>
  humanityFace(fill === undefined ? { name: NAME_TEXT, state } : { name: NAME_TEXT, state, fill }) as Node;
const imagesOf = (state: PocketFaceState) => imagesIn(faceOf(state) as RendererNode);
const layersOf = (state: PocketFaceState) => faceOf(state).value?.children ?? [];
const modifier = (node: Node | undefined, tag: string) => node?.value?.modifiers?.find((m) => m.tag === tag)?.value;
const opacityOf = (node: Node | undefined) => ((modifier(node, "Opacity") as number | undefined) ?? 255) / 255;
const rgbOf = (hex: string): Rgb => [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16)) as unknown as Rgb;

/** Every node of `node`'s tree. */
function nodesOf(node: Node): Node[] {
  return [node, ...(node.value?.children ?? []).flatMap(nodesOf)];
}

/** The texts a face draws. */
const textsOf = (state: PocketFaceState, name = NAME_TEXT) =>
  nodesOf(humanityFace({ name, state }) as Node)
    .filter((node) => node.tag === "String")
    .map((node) => (node.value as unknown as { text: string }).text);

/** The padding of the layer holding the Text `content`. */
function textAt(state: PocketFaceState, content: string): unknown {
  const holds = (node: Node): boolean =>
    (node.tag === "String" && (node.value as { text?: string } | undefined)?.text === content) || (node.value?.children ?? []).some(holds);
  return modifier(
    layersOf(state).find((layer) => holds(layer)),
    "Padding",
  );
}

/** The full-card fills directly under the root, as the colour they make over the ground. */
function bodyOf(state: PocketFaceState): Rgb {
  const fills = layersOf(state).filter(
    (layer) =>
      layer.tag === "Box" &&
      (layer.value?.children ?? []).length === 0 &&
      modifier(layer, "FillHeight") === true &&
      modifier(layer, "Background") !== undefined,
  );
  return colourOf(
    fills.map((layer) => ({
      token: (modifier(layer, "Background") as { color: keyof typeof DARK_THEME }).color,
      alpha: opacityOf(layer),
    })),
  );
}

/** A face's layers with its status line blanked, to compare a card under an overlay with the member's. */
function layersWithoutStatus(state: PocketFaceState): string[] {
  const status = JSON.stringify(lookOf(state).status?.toUpperCase() ?? "");
  return layersOf(state).map((layer) => JSON.stringify(layer).replace(status, '"STATUS"'));
}

const contrast = (a: Rgb, b: Rgb) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
};
const mix = (a: Rgb, b: Rgb, t: number): Rgb => a.map((v, i) => v + (b[i]! - v) * t) as unknown as Rgb;

describe("humanityFace, for every look the ladder can produce", () => {
  it("covers every rank under every overlay, the device card and candidates", () => {
    const looks = Object.values(STATES).map(lookOf);
    const seen = new Set(looks.map((look: CardLook) => `${look.stage} ${look.rank?.id ?? "-"} ${look.overlay}`));
    for (const rank of TENURE_RANKS) {
      for (const overlay of ["none", "tab", "cut"]) expect(seen).toContain(`member ${rank.id} ${overlay}`);
    }
    expect(seen).toContain("device - none");
    expect(seen).toContain("candidate - none");
  });

  for (const [name, state] of Object.entries(STATES)) {
    it(`builds ${name} within the Android host's limits`, () => {
      // The protocol (known nodes, tokens and enums, whole sizes, opacities 0 to 255) and Android's own
      // bounds: a depth of 32 and 256 KiB, measured pretty-printed, as `write-pocket-faces.mts` writes the preview.
      expect(androidVerdict(faceOf(state) as RendererNode)).toEqual({ errors: [], warnings: [] });
      expect(JSON.stringify(faceOf(state), null, 2).length).toBeLessThan(androidLimits.maxBytes);
    });
  }

  // A host lays out, diffs and stores every tree it is sent. A face over its
  // budget is a change to look at in the gallery before raising the number.
  it("keeps every face within its node budget, Suspended's cut corner within its own", () => {
    const FACE_BUDGET = 50;
    /** The punch: the hole, its two rims, and two stairs of 58 rows for the cut corner (see `STAIR_STEP`). */
    const PUNCH_BUDGET = 130;
    for (const [name, state] of Object.entries(STATES)) {
      const budget = state.stage === "suspended" || state.stage === "removed" ? FACE_BUDGET + PUNCH_BUDGET : FACE_BUDGET;
      expect(nodesOf(faceOf(state)).length, name).toBeLessThanOrEqual(budget);
    }
  });

  it("draws only PNG or WebP images the worker archive carries", () => {
    for (const state of Object.values(STATES)) expect(missingImages(faceOf(state) as RendererNode)).toEqual([]);
  });

  it("uses only layouts both hosts draw alike", () => {
    const problems = Object.entries(STATES).flatMap(([name, state]) => hostLayoutProblems(faceOf(state) as RendererNode, name));
    expect(problems).toEqual([]);
  });

  it("cuts a long name short where the materials card does, before the QR glyph", () => {
    const long = "wolfeschlegelsteinhausen.9999";
    const [name] = textsOf({ stage: "member", mark: null, tenureGames: 1 }, long);
    expect(name).toBe(fitFlatName(long));
    expect(name).not.toBe(long);
    expect(flatNameWidth(name!)).toBeLessThanOrEqual(NAME_ROOM);
  });

  it("edges a member's card in a faint lit hairline, and no card before membership", () => {
    const edges = (state: PocketFaceState) => layersOf(state).filter((layer) => modifier(layer, "Border") !== undefined);
    for (const state of [STATES["fresh"]!, STATES["veteran, at risk"]!, STATES["strong, suspended"]!]) {
      const [edge, ...more] = edges(state);
      expect(more).toEqual([]);
      expect(modifier(edge, "Border")).toEqual({ width: 1, color: "FgPrimary", shape: { tag: "Rounded", value: CARD_RADIUS } });
      expect(opacityOf(edge)).toBeCloseTo(0.25, 2);
    }
    expect(edges(STATES["device"]!)).toEqual([]);
    expect(edges(STATES["candidate 5/10"]!)).toEqual([]);
  });

  it("spells its text in ASCII but for the status line's middle dot and Restoring's ellipsis", () => {
    const dot = STATUS_DOT.trim();
    for (const state of Object.values(STATES)) {
      for (const content of textsOf(state)) expect(content.replaceAll(dot, "").replaceAll("\u2026", "")).toMatch(/^[\x20-\x7e]*$/);
    }
  });
});

describe("humanityFace's layout", () => {
  it("puts the mark, the name, the status line and the QR glyph where the materials card does", () => {
    const state: PocketFaceState = { stage: "member", mark: null, tenureGames: 60 };
    const padding = (path: RegExp) => imagesOf(state).find((image) => path.test(image.path))?.padding;

    expect(padding(/^pocket\/mark(-light)?\.png$/)).toEqual({ top: MARK.top, end: 0, bottom: 0, start: MARK.left });
    expect(padding(/^pocket\/qr(-light)?\.png$/)).toEqual({ top: QR_BOX.top, end: QR_BOX.right, bottom: 0, start: 0 });
    expect(textAt(state, NAME_TEXT)).toEqual({ top: NAME.top, end: 0, bottom: 0, start: NAME.left });
    expect(textAt(state, "VETERAN MEMBER")).toEqual({ top: STATUS.top, end: 0, bottom: 0, start: STATUS.left });
  });

  it("sets the look's status line, in capitals, and none on the device card", () => {
    expect(textsOf({ stage: "new" })).toEqual([NAME_TEXT]);
    expect(textsOf({ stage: "candidate", score: 1, threshold: 10 })).toEqual([NAME_TEXT, "CANDIDATE"]);
    expect(textsOf({ stage: "member", mark: "at-risk", tenureGames: 2 })).toEqual([
      NAME_TEXT,
      `RETURNING MEMBER${STATUS_DOT}AT RISK`,
    ]);
    expect(textsOf({ stage: "member", mark: null, tenureGames: null })).toEqual([NAME_TEXT, "MEMBER"]);
  });

  it("draws the wordmark on candidates and members only, from the same images", () => {
    const wordmarks = (state: PocketFaceState) => imagesOf(state).filter(({ path }) => path.startsWith("pocket/wordmark"));
    expect(wordmarks({ stage: "new" })).toEqual([]);
    for (const state of [STATES["candidate 3/10"]!, STATES["fresh"]!, STATES["veteran, suspended"]!]) {
      const paths = wordmarks(state).map(({ path }) => path);
      expect(paths).toEqual(["pocket/wordmark.png", ...WORDMARK_SLICES.map(({ file }) => `pocket/wordmark-slices/${file}`)]);
      expect(
        wordmarks(state)
          .slice(1)
          .map(({ padding }) => (padding as { start: number }).start),
      ).toEqual(WORDMARK_SLICES.map(() => WORDMARK_CROP.width));
    }
  });

  it("keeps the slices' layer from widening the card on iOS", () => {
    const layer = layersOf({ stage: "member", mark: null, tenureGames: null }).find((node) => JSON.stringify(node).includes("pocket/wordmark-slices/"));
    expect(modifier(layer, "MinWidth")).toBe(0);
  });
});

describe("humanityFace's colours", () => {
  it("paints each card in its design's body, as close as the tokens reach", () => {
    // The tokens have no blue and no violet: Familiar's lilac and Enduring's plum land on their nearest greys.
    const reach: Record<string, number> = { familiar: 16, enduring: 12, regular: 9, returning: 9 };
    // The body at rest, at the top: the tint, lifted by its share of the sheen's colour.
    const atRest = ({ body }: CardDesign): Rgb => {
      const [sheen, amount] = body.sheen;
      return rgbOf(body.tint).map((v, i) => Math.min(255, v + rgbOf(sheen)[i]! * amount * FLAT_LIGHT.tint)) as unknown as Rgb;
    };
    for (const rank of TENURE_RANKS) {
      const state: PocketFaceState = { stage: "member", mark: null, tenureGames: rank.fromGames };
      expect(deltaE(bodyOf(state), atRest(RANK_DESIGNS[rank.id])), rank.id).toBeLessThan(reach[rank.id] ?? 3);
    }
    expect(deltaE(bodyOf({ stage: "new" }), atRest(PLASTIC))).toBeLessThan(3);
  });

  it("keeps a rank's hue where a token carries it, and darkens the card as tenure grows", () => {
    const body = (id: string) => bodyOf(STATES[id]!);
    const redness = ([r, g]: Rgb) => r - g;
    expect(redness(body("returning"))).toBeGreaterThan(redness(body("fresh")) + 8);
    expect(body("regular")[1] - body("regular")[0]).toBeGreaterThan(body("fresh")[1] - body("fresh")[0] + 8);
    expect(redness(body("strong"))).toBeGreaterThan(redness(body("reliable")) + 8);
    const light = (id: string) => luminance(body(id));
    expect(light("fresh")).toBeGreaterThan(light("reliable"));
    expect(light("reliable")).toBeGreaterThan(light("veteran"));
    expect(light("device")).toBeGreaterThan(light("fresh"));
  });

  it("draws the same card at risk, removable, suspended and removed as the member's, with only the overlay added", () => {
    for (const rank of TENURE_RANKS) {
      const member = layersWithoutStatus({ stage: "member", mark: null, tenureGames: rank.fromGames });
      for (const state of [
        { stage: "member", mark: "at-risk", tenureGames: rank.fromGames },
        { stage: "member", mark: "removable", tenureGames: rank.fromGames },
        { stage: "suspended", restoring: false, tenureGames: rank.fromGames },
        { stage: "suspended", restoring: true, tenureGames: rank.fromGames },
        { stage: "removed", tenureGames: rank.fromGames },
      ] as PocketFaceState[]) {
        const layers = layersWithoutStatus(state);
        expect(layers.slice(0, member.length), `${rank.id}, ${state.stage}`).toEqual(member);
        expect(layers.length).toBeGreaterThan(member.length);
      }
    }
  });

  it("prints the name as readably as the materials card does, in the design's ink", () => {
    for (const [name, state] of Object.entries(STATES)) {
      const look = lookOf(state);
      const flat = flatCardOf(look);
      const body = colourOf(flat.body);
      const drawn = mix(body, rgbOf(DARK_THEME[flat.name.token]), flat.name.alpha);
      const design = designOf(look);
      const materials = mix(body, rgbOf(design.ink), INK.name.amount);
      expect(contrast(drawn, body), name).toBeGreaterThan(contrast(materials, body) * 0.9);
      // Dark ink on a light design, light on a dark one.
      expect(flat.name.token === "FgPrimary", name).toBe(luminance(rgbOf(design.ink)) > luminance(body));
    }
  });

  it("prints a candidate's wordmark darker as they near membership", () => {
    const wordmark = (score: number) => flatCardOf(lookOf({ stage: "candidate", score, threshold: 10 })).wordmark ?? 0;
    const strengths = [0, 2, 4, 6, 8, 10].map(wordmark);
    for (let i = 1; i < strengths.length; i++) expect(strengths[i]).toBeGreaterThan(strengths[i - 1]!);
    expect(strengths[0]).toBeGreaterThan(0);
  });

  it("draws a foil mark as it looks at rest: mid grey on the silvers, light on the darker metals", () => {
    expect(flatCardOf(lookOf({ stage: "new" })).mark.tone).toBe("dark");
    for (const rank of TENURE_RANKS) {
      const mark = flatCardOf(lookOf({ stage: "member", mark: null, tenureGames: rank.fromGames })).mark;
      expect(mark.tone, rank.id).toBe(rank.family === "silver" ? "dark" : "light");
    }
  });

  it("keeps a member's mark readable at rest on every metal", () => {
    for (const rank of TENURE_RANKS) {
      const flat = flatCardOf(lookOf({ stage: "member", mark: null, tenureGames: rank.fromGames }));
      const body = colourOf(flat.body);
      const tone = rgbOf(DARK_THEME[flat.mark.tone === "dark" ? "BgSurfaceMain" : "FgPrimary"]);
      expect(contrast(mix(body, tone, flat.mark.alpha), body), rank.id).toBeGreaterThan(1.6);
    }
  });

  it("tells every rank's flat card from its neighbours'", () => {
    for (let i = 1; i < TENURE_RANKS.length; i++) {
      const [below, above] = [TENURE_RANKS[i - 1]!, TENURE_RANKS[i]!];
      const flat = (id: string) => flatCardOf(lookOf({ stage: "member", mark: null, tenureGames: TENURE_RANKS.find((r) => r.id === id)!.fromGames }));
      const [a, b] = [flat(below.id), flat(above.id)];
      // The body under the sheen at its full strength: what the card shows where the band lies.
      const lit = (card: typeof a) => mix(colourOf(card.body), rgbOf(DARK_THEME.FgPrimary), card.sheen);
      expect(Math.max(deltaE(colourOf(a.body), colourOf(b.body)), deltaE(lit(a), lit(b))), `${below.id} to ${above.id}`).toBeGreaterThan(3);
    }
  });
});

describe("humanityFace's progress line", () => {
  /** The bar's width in dp, or 0 when the line is empty. */
  const barOf = (score: number) => {
    const layer = layersOf({ stage: "candidate", score, threshold: 10 }).find(
      (node) => (modifier(node, "Padding") as { top?: number } | undefined)?.top === STRIPE_BOX.top,
    );
    const widths = nodesOf(layer ?? { tag: "Nil" })
      .map((node) => modifier(node, "Width") as number | undefined)
      .filter((value) => value !== undefined);
    return { layer, widths };
  };

  it("lies under the status line, where the materials card puts it, on a candidate's card only", () => {
    expect(modifier(barOf(4).layer, "Padding")).toEqual({ top: STRIPE_BOX.top, end: 0, bottom: 0, start: STRIPE_BOX.left });
    expect(layersOf({ stage: "member", mark: null, tenureGames: null }).some((node) => (modifier(node, "Padding") as { top?: number } | undefined)?.top === STRIPE_BOX.top)).toBe(false);
  });

  it("is one continuous bar in its channel, as long as the share reached", () => {
    expect(barOf(0).widths).toEqual([STRIPE_WIDTH]);
    const room = STRIPE_WIDTH - 2;
    expect(barOf(5).widths).toEqual([STRIPE_WIDTH, Math.round(room / 2)]);
    expect(barOf(10).widths).toEqual([STRIPE_WIDTH, room]);
    expect(barOf(12).widths).toEqual([STRIPE_WIDTH, room]);
  });

  it("draws the same line for the same share of any threshold", () => {
    const at = (score: number, threshold: number) => JSON.stringify(humanityFace({ name: "x", state: { stage: "candidate", score, threshold } }));
    expect(at(3, 10)).toBe(at(9, 30));
    expect(at(3, 10)).not.toBe(at(4, 10));
  });

  it("draws the worker's fill in place of the standing's while it eases", () => {
    const state: PocketFaceState = { stage: "candidate", score: 8, threshold: 10 };
    const standing = JSON.stringify(faceOf(state));
    expect(JSON.stringify(faceOf(state, 0.8))).toBe(standing);
    expect(JSON.stringify(faceOf(state, 0.2))).not.toBe(standing);
  });
});

describe("humanityFace's overlays", () => {
  const json = (state: PocketFaceState) => JSON.stringify(faceOf(state));

  it("sticks Caution's amber tab on the right edge, at the materials' box", () => {
    const caution = json({ stage: "member", mark: "at-risk", tenureGames: 30 });
    expect(caution).toContain(`"tag":"Padding","value":{"top":${CAUTION_TAB.shape.y},"end":0`);
    expect(caution).toContain(`"tag":"Width","value":${-CAUTION_TAB.shape.x}`);
    expect(caution).toContain('"color":"FgWarning"');
    expect(json({ stage: "member", mark: null, tenureGames: 30 })).not.toContain(`"top":${CAUTION_TAB.shape.y},"end":0`);
  });

  it("punches Suspended's hole and cuts its corner in the Pocket's ground", () => {
    const suspended = faceOf({ stage: "suspended", restoring: false, tenureGames: 30 });
    const { hole, cut } = SUSPENDED_PUNCH;
    const holeLayer = (suspended.value?.children ?? []).find((layer) => {
      const padding = modifier(layer, "Padding") as { top: number; end: number } | undefined;
      return padding?.top === hole.y - hole.radius && JSON.stringify(layer).includes('"color":"BgSurfaceMain","shape":{"tag":"Circle"}');
    });
    expect(modifier(holeLayer, "Padding")).toEqual({ top: hole.y - hole.radius, end: -hole.x - hole.radius, bottom: 0, start: 0 });
    // The cut: a column of 1dp rows, as many as the cut is tall, the widest at the bottom.
    const stairs = nodesOf(suspended).filter((node) => node.tag === "Column");
    expect(stairs).toHaveLength(2);
    const ground = stairs.find((column) => modifier(column, "Opacity") === undefined)!;
    const rows = ground.value?.children ?? [];
    expect(rows).toHaveLength(cut);
    expect(rows.map((row) => modifier(row, "Width"))).toEqual(Array.from({ length: cut }, (_, i) => i + 1));
    expect(rows.every((row) => (modifier(row, "Background") as { color: string }).color === "BgSurfaceMain")).toBe(true);
  });
});
