// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import { describe, expect, it, vi } from "vitest";

import { cardLayers, MASKS } from "@humanity/shared/card-looks/layers.ts";
import { lookOf } from "@humanity/shared/card-looks/look.ts";
import { CARD_MATERIALS, type CardMaterialName } from "@humanity/shared/card-looks/materials.ts";
import type { BaseDrawing, MaterialRenderer, PreparedStack } from "@humanity/shared/card-looks/webgl.ts";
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

const NAME_OF = Object.fromEntries(
  (Object.keys(CARD_MATERIALS) as CardMaterialName[]).map((name) => [CARD_MATERIALS[name].id, name]),
);
const member = (kind: "member" | "caution" | "suspended"): HumanityCardState =>
  kind === "suspended"
    ? { kind, reason: "attendance", tenureGames: 26 }
    : kind === "caution"
      ? { kind, activeWeeks: 1, misses: 1, allowedMisses: 1, window: 4, lastAttendedGame: 1, attendanceHistory: 0, tenureGames: 26 }
      : { kind, activeWeeks: 1, lastAttendedGame: 1, attendanceHistory: 0, window: 8, tenureGames: 26 };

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
  const names = (state: HumanityCardState) => backLayers(cardLookOf(state)).map((l) => NAME_OF[l.material]);

  it("is the front's body and coat with nothing printed, the punch going through", () => {
    expect(names(member("member"))).toEqual(["body", "coat"]);
    expect(names(member("caution"))).toEqual(["body", "coat"]);
    expect(names(member("suspended"))).toEqual(["body", "coat", "ink", "ink", "ink"]);
  });

  it("lays the body with no wordmark, in the front's materials", () => {
    const look = cardLookOf(member("member"));
    const [body] = backLayers(look);
    const [front] = cardLayers(look);
    expect(body?.args[0]).toEqual({ tag: "SamplerVec4", value: { tag: "Source", value: { tag: "Archive", value: MASKS.none.file } } });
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
    bases: [] as (BaseDrawing | undefined)[],
  };
  const make = prepare ?? (async () => ({ layers: [], base: null }));
  const renderer: MaterialRenderer = {
    prepare(layers, base) {
      state.prepared++;
      state.bases.push(base);
      return make(layers);
    },
    draw: (stack) => void state.drawn.push(stack),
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

const FACE: CanvasFace = { name: "alice", look: lookOf({ kind: "member", tenureGames: 0 }) };
const OTHER: CanvasFace = { name: "bob", look: lookOf({ kind: "member", tenureGames: 0 }) };
const FRAME = { back: false, tilt: [0, 0.4] as const, time: 0 };

function setup(renderers: MaterialRenderer[], loadFonts?: CardCanvasDeps["loadFonts"]) {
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
    loadFonts: loadFonts ?? (async () => undefined),
  });
  const lose = () => element.dispatchEvent(new Event("webglcontextlost", { cancelable: true }));
  const restore = () => element.dispatchEvent(new Event("webglcontextrestored"));
  return { element, events, makeRenderer, canvas, lose, restore };
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("createCardCanvas", () => {
  it("prepares the front over the person's words and the back over nothing, and draws the side asked for", async () => {
    const { renderer, state } = testRenderer();
    const { canvas } = setup([renderer]);
    expect(canvas.draw(FRAME)).toBe(false);
    expect(await canvas.prepare(FACE)).toBe(true);
    expect(canvas.draw(FRAME)).toBe(true);
    expect(canvas.draw({ ...FRAME, back: true })).toBe(true);
    const [front, back] = state.drawn;
    expect(front).not.toBe(back);
    expect(state.bases).toEqual([expect.any(Function), undefined]);
  });

  it("matches the canvas's pixels to its box, and says when they changed", () => {
    const { renderer } = testRenderer();
    const { canvas, element } = setup([renderer]);
    expect(canvas.resize()).toBe(true);
    expect([element.width, element.height]).toEqual([343, 199]);
    expect(canvas.resize()).toBe(false);
  });

  it("never lands an older face over a newer one", async () => {
    const slow = deferred<void>();
    const { renderer, state } = testRenderer();
    let asked = 0;
    const { canvas } = setup([renderer], () => (asked++ === 0 ? slow.promise : Promise.resolve()));
    const first = canvas.prepare(FACE);
    expect(await canvas.prepare(OTHER)).toBe(true);
    slow.resolve();
    expect(await first).toBe(false);
    expect(state.prepared).toBe(2);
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
    const fonts = deferred<void>();
    const first = testRenderer();
    const second = testRenderer();
    const { canvas, events, lose, restore } = setup([first.renderer, second.renderer], () => fonts.promise);
    const preparing = canvas.prepare(FACE);
    first.state.lost = true;
    lose();
    fonts.resolve();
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
