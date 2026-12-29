// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import { describe, expect, it, vi } from "vitest";

import { cardLayers, type CardArt, type PngHex } from "@humanity/shared/card-looks/layers.ts";
import { lookOf } from "@humanity/shared/card-looks/look.ts";
import { CARD_MATERIALS, type CardMaterialName } from "@humanity/shared/card-looks/materials.ts";
import type { MaterialRenderer, PreparedStack } from "@humanity/shared/card-looks/webgl.ts";
import type { MaterialInstance } from "@parity/truapi";
import { backLayers, createCardCanvas, type CardCanvasDeps } from "@features/card/components/card-canvas.ts";
import {
  MAX_CANVAS_SIDE,
  MAX_PIXEL_RATIO,
  canvasPixels,
  materialsAvailable,
  type CanvasFace,
  type CardCanvasEvents,
} from "@features/card/components/card-canvas-support.ts";
import { cardLookOf } from "@features/card/domain/card-look.ts";
import type { HumanityCardState } from "@humanity/shared/card/humanity-card-state.ts";

import { state } from "../../../support/card-states.ts";

const ART: CardArt = { art: "0x01", qr: "0x02", overlay: "0x03" };
const NOTHING: PngHex = "0x00";
const NAME_OF = Object.fromEntries(
  (Object.keys(CARD_MATERIALS) as CardMaterialName[]).map((name) => [CARD_MATERIALS[name].id, name]),
);
const member = (kind: "member" | "at-risk" | "suspended" | "removed"): HumanityCardState =>
  kind === "suspended"
    ? state.suspended({ tenureGames: 26 })
    : kind === "removed"
      ? state.removed()
      : kind === "at-risk"
        ? state.atRisk({ tenureGames: 26 })
        : state.member({ tenureGames: 26 });

describe("materialsAvailable", () => {
  it("is false where there is no WebGL2, so no context is ever asked for", () => {
    expect(materialsAvailable()).toBe(false);
  });
});

describe("canvasPixels", () => {
  it("draws at the device's pixel ratio, capped", () => {
    expect(canvasPixels(343, 199, 1)).toEqual({ width: 343, height: 199 });
    expect(canvasPixels(343, 199, 2)).toEqual({ width: 686, height: 398 });
    expect(canvasPixels(343, 199, 3)).toEqual({ width: 343 * MAX_PIXEL_RATIO, height: 199 * MAX_PIXEL_RATIO });
    expect(canvasPixels(343, 199, 0.5)).toEqual({ width: 343, height: 199 });
  });

  it("never draws a side longer than the cap", () => {
    const { width, height } = canvasPixels(1000, 580, 2);
    expect(width).toBe(MAX_CANVAS_SIDE);
    expect(height).toBe(Math.round(580 * (MAX_CANVAS_SIDE / 1000)));
  });
});

describe("backLayers", () => {
  const names = (state: HumanityCardState) => backLayers(cardLookOf(state), ART, NOTHING).map((l) => NAME_OF[l.material]);

  it("is the front's body and coat with nothing printed, the punch going through", () => {
    expect(names(member("member"))).toEqual(["body", "coat"]);
    expect(names(member("at-risk"))).toEqual(["body", "coat"]);
    expect(names(member("suspended"))).toEqual(["body", "coat", "ink", "ink", "ink"]);
    expect(names(member("removed"))).toEqual(["body", "coat", "ink", "ink", "ink"]);
  });

  it("lays the body over blank art, in the front's materials", () => {
    const look = cardLookOf(member("member"));
    const [body] = backLayers(look, ART, NOTHING);
    const [front] = cardLayers(look, ART);
    expect(body?.args[0]).toEqual({ tag: "SamplerVec4", value: { tag: "Source", value: { tag: "Inline", value: NOTHING } } });
    expect(body?.args.slice(1)).toEqual(front?.args.slice(1));
  });
});

/** A renderer that records its stacks, and whose context the test loses. */
function testRenderer(prepare?: (layers: readonly MaterialInstance[]) => Promise<PreparedStack>) {
  const state = {
    lost: false,
    disposed: false,
    prepared: 0,
    drawn: [] as PreparedStack[],
    retained: [] as (readonly PreparedStack[])[],
  };
  const make = prepare ?? (async (layers) => ({ layers: [], images: layers.map((l) => l.material) }));
  const renderer: MaterialRenderer = {
    prepare(layers) {
      state.prepared++;
      return make(layers);
    },
    draw: (stack) => void state.drawn.push(stack),
    retain: (stacks) => void state.retained.push(stacks),
    lost: () => state.lost,
    dispose() {
      state.disposed = true;
    },
  };
  return { renderer, state };
}

/** A canvas element as far as `createCardCanvas` reads it. */
class TestCanvas extends EventTarget {
  width = 300;
  height = 150;
  clientWidth = 343;
  clientHeight = 199;
  isConnected = true;
  getContext() {
    return null;
  }
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => (resolve = done));
  return { promise, resolve };
}

const FACE: CanvasFace = { name: "alice", look: lookOf({ stage: "member", tenureGames: 0, mark: null }) };
const OTHER: CanvasFace = { name: "bob", look: lookOf({ stage: "member", tenureGames: 0, mark: null }) };
const FRAME = { back: false, tilt: [0, 0.4] as const, time: 0 };

function setup(renderers: MaterialRenderer[], drawArt?: CardCanvasDeps["drawArt"]) {
  const element = new TestCanvas();
  const events = { onLost: vi.fn(), onRestored: vi.fn(), onFailed: vi.fn() } satisfies CardCanvasEvents;
  const queue = [...renderers];
  const makeRenderer = vi.fn(() => {
    const next = queue.shift();
    if (next === undefined) throw new Error("no webgl2");
    return next;
  });
  const canvas = createCardCanvas(element as unknown as HTMLCanvasElement, events, {
    makeRenderer,
    drawArt: drawArt ?? (async () => ART),
    blankArt: async () => NOTHING,
  });
  const lose = () => element.dispatchEvent(new Event("webglcontextlost", { cancelable: true }));
  const restore = () => element.dispatchEvent(new Event("webglcontextrestored"));
  return { element, events, makeRenderer, canvas, lose, restore };
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("createCardCanvas", () => {
  it("prepares the front and the back, draws the side asked for, and lets the old art go", async () => {
    const { renderer, state } = testRenderer();
    const { canvas } = setup([renderer]);
    expect(canvas.draw(FRAME)).toBe(false);
    expect(await canvas.prepare(FACE)).toBe(true);
    expect(canvas.draw(FRAME)).toBe(true);
    expect(canvas.draw({ ...FRAME, back: true })).toBe(true);
    const [front, back] = state.drawn;
    expect(front).not.toBe(back);
    expect(state.retained).toEqual([[front, back]]);
  });

  it("matches the canvas's pixels to its box, and says when they changed", () => {
    const { renderer } = testRenderer();
    const { canvas, element } = setup([renderer]);
    expect(canvas.resize()).toBe(true);
    expect([element.width, element.height]).toEqual([343, 199]);
    expect(canvas.resize()).toBe(false);
  });

  it("never lands an older face over a newer one", async () => {
    const slow = deferred<CardArt>();
    const { renderer, state } = testRenderer();
    const { canvas } = setup([renderer], (face) => (face === FACE ? slow.promise : Promise.resolve(ART)));
    const first = canvas.prepare(FACE);
    expect(await canvas.prepare(OTHER)).toBe(true);
    slow.resolve(ART);
    expect(await first).toBe(false);
    expect(state.retained).toHaveLength(1);
  });

  it("keeps the context's loss quiet: the browser may hand it back, and nothing draws until it does", async () => {
    const first = testRenderer();
    const second = testRenderer();
    const { canvas, events, lose, restore } = setup([first.renderer, second.renderer]);
    await canvas.prepare(FACE);
    lose();
    expect(events.onLost).toHaveBeenCalledOnce();
    expect(canvas.draw(FRAME)).toBe(false);
    restore();
    await flush();
    expect(events.onRestored).toHaveBeenCalledOnce();
    expect(canvas.draw(FRAME)).toBe(true);
    expect(second.state.drawn).toHaveLength(1);
    expect(events.onFailed).not.toHaveBeenCalled();
  });

  it("asks the browser to hand a lost context back", () => {
    const { renderer } = testRenderer();
    const { element } = setup([renderer]);
    const event = new Event("webglcontextlost", { cancelable: true });
    element.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
  });

  it("waits for the context when it is lost before the first prepare reaches it", async () => {
    const art = deferred<CardArt>();
    const first = testRenderer();
    const second = testRenderer();
    const { canvas, events, lose, restore } = setup([first.renderer, second.renderer], () => art.promise);
    const preparing = canvas.prepare(FACE);
    first.state.lost = true;
    lose();
    art.resolve(ART);
    expect(await preparing).toBe(false);
    expect(first.state.prepared).toBe(0);
    expect(events.onFailed).not.toHaveBeenCalled();
    restore();
    await flush();
    expect(events.onRestored).toHaveBeenCalledOnce();
    expect(canvas.draw(FRAME)).toBe(true);
  });

  it("takes a compile that fails on a lost context for a wait, not a broken material", async () => {
    const first = testRenderer(() => {
      first.state.lost = true;
      return Promise.reject(new Error("no shader"));
    });
    const second = testRenderer();
    const { canvas, events, lose, restore } = setup([first.renderer, second.renderer]);
    expect(await canvas.prepare(FACE)).toBe(false);
    lose();
    restore();
    await flush();
    expect(events.onFailed).not.toHaveBeenCalled();
    expect(events.onRestored).toHaveBeenCalledOnce();
  });

  it("rejects a material that fails on a live context", async () => {
    const { renderer } = testRenderer(() => Promise.reject(new Error("link failed")));
    const { canvas } = setup([renderer]);
    await expect(canvas.prepare(FACE)).rejects.toThrow("link failed");
  });

  it("fails when the context comes back but no renderer can be made on it", async () => {
    const { renderer } = testRenderer();
    const { canvas, events, lose, restore } = setup([renderer]);
    await canvas.prepare(FACE);
    lose();
    restore();
    expect(events.onFailed).toHaveBeenCalledOnce();
    expect(events.onRestored).not.toHaveBeenCalled();
  });

  it("fails when the face cannot be prepared on the context that came back", async () => {
    const first = testRenderer();
    const second = testRenderer(() => Promise.reject(new Error("compile failed")));
    const { canvas, events, lose, restore } = setup([first.renderer, second.renderer]);
    await canvas.prepare(FACE);
    lose();
    restore();
    await flush();
    expect(events.onFailed).toHaveBeenCalledOnce();
  });

  it("frees its renderer on dispose, and hears no more of the context", async () => {
    const { renderer, state } = testRenderer();
    const { canvas, events, lose } = setup([renderer]);
    await canvas.prepare(FACE);
    canvas.dispose();
    expect(state.disposed).toBe(true);
    lose();
    expect(events.onLost).not.toHaveBeenCalled();
    expect(canvas.draw(FRAME)).toBe(false);
  });
});
