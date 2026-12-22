// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import { describe, expect, it } from "vitest";

import { lookOf } from "@humanity/shared/card-looks/look.ts";
import type { CanvasFace, CanvasFrame, CardCanvas } from "@features/card/components/card-canvas-support.ts";
import {
  DRIFT_FPS,
  createCardSurfaceEngine,
  type CardRender,
  type CardSurfaceEngine,
  type SurfaceClock,
} from "@features/card/domain/card-surface-engine.ts";
import { REST_TILT, type Tilt } from "@features/card/domain/card-tilt.ts";

const FACE: CanvasFace = { name: "alice", look: lookOf({ stage: "member", tenureGames: 0, mark: null }) };
const OTHER: CanvasFace = { name: "bob", look: lookOf({ stage: "member", tenureGames: 0, mark: null }) };

/** A page clock that runs only when told: frames on `frame()`, timers on `advance()`. */
function testClock() {
  let now = 1000;
  let nextId = 1;
  const frames = new Map<number, (now: number) => void>();
  const timers = new Map<number, { at: number; run: () => void }>();
  const clock: SurfaceClock = {
    requestFrame(run) {
      const id = nextId++;
      frames.set(id, run);
      return id;
    },
    cancelFrame: (id) => frames.delete(id),
    setTimer(run, ms) {
      const id = nextId++;
      timers.set(id, { at: now + ms, run });
      return id;
    },
    clearTimer: (timer) => timers.delete(timer as number),
  };
  return {
    clock,
    frames,
    timers,
    /** Runs the frames waiting, `ms` after the last. */
    frame(ms = 16) {
      now += ms;
      const waiting = [...frames.values()];
      frames.clear();
      for (const run of waiting) run(now);
    },
    /** Moves the time on by `ms`, running the timers due. */
    advance(ms: number) {
      now += ms;
      for (const [id, timer] of [...timers]) {
        if (timer.at > now) continue;
        timers.delete(id);
        timer.run();
      }
    },
    /** Runs frames until none is asked for, at most `limit`. */
    settle(limit = 200) {
      for (let i = 0; i < limit && frames.size > 0; i++) this.frame();
    },
  };
}

/** A canvas that records what it was asked, and whose prepares the test resolves. */
function testCanvas(log: string[]) {
  const prepares: { face: CanvasFace; resolve(ready: boolean): void; reject(error: unknown): void }[] = [];
  const state = { drawable: true, resizes: false, disposed: false, frames: [] as CanvasFrame[] };
  const canvas: CardCanvas = {
    prepare: (face) =>
      new Promise<boolean>((resolve, reject) => {
        prepares.push({ face, resolve, reject });
      }),
    draw(frame) {
      if (!state.drawable) return false;
      state.frames.push(frame);
      log.push("draw");
      return true;
    },
    resize: () => state.resizes,
    dispose() {
      state.disposed = true;
    },
  };
  return { canvas, prepares, state };
}

function setup() {
  const log: string[] = [];
  const time = testClock();
  const renders: CardRender[] = [];
  const lights: { x: number; y: number }[] = [];
  const failures: unknown[] = [];
  const engine: CardSurfaceEngine = createCardSurfaceEngine({
    clock: time.clock,
    light: (x, y) => lights.push({ x, y }),
    render(render) {
      renders.push(render);
      log.push(render);
    },
    failed: (error) => failures.push(error),
  });
  const fake = testCanvas(log);
  return { engine, time, renders, lights, failures, log, ...fake };
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

/** An engine showing `FACE` on a live canvas, its first frame drawn. */
async function live() {
  const s = setup();
  s.engine.attach(s.canvas);
  s.engine.show(FACE);
  s.prepares[0]?.resolve(true);
  await flush();
  return s;
}

describe("the card surface engine", () => {
  it("stays CSS until the first frame of materials is drawn, then hands over in the same task", async () => {
    const s = setup();
    s.engine.show(FACE);
    expect(s.prepares).toHaveLength(0);
    s.engine.attach(s.canvas);
    expect(s.prepares.map((p) => p.face)).toEqual([FACE]);
    await flush();
    expect(s.renders).toEqual([]);
    s.prepares[0]?.resolve(true);
    await flush();
    expect(s.log).toEqual(["draw", "webgl"]);
  });

  it("stays CSS when the prepare gives up, and hands over once the context is back", async () => {
    const s = setup();
    s.engine.attach(s.canvas);
    s.engine.show(FACE);
    s.prepares[0]?.resolve(false);
    await flush();
    expect(s.renders).toEqual([]);
    s.engine.events.onRestored();
    expect(s.log).toEqual(["draw", "webgl"]);
  });

  it("goes back to CSS when the context is lost, and draws nothing until it is back", async () => {
    const s = await live();
    s.time.settle();
    s.engine.events.onLost();
    expect(s.renders).toEqual(["webgl", "css"]);
    const drawn = s.state.frames.length;
    s.engine.steer([0.2, 0.2], true);
    s.time.settle();
    expect(s.state.frames).toHaveLength(drawn);
    s.engine.events.onRestored();
    expect(s.log.slice(-2)).toEqual(["draw", "webgl"]);
  });

  it("draws again in the same task when a resize cleared the canvas, and not when nothing changed", async () => {
    const s = await live();
    const drawn = s.state.frames.length;
    s.engine.resized();
    expect(s.state.frames).toHaveLength(drawn);
    s.state.resizes = true;
    s.engine.resized();
    expect(s.state.frames).toHaveLength(drawn + 1);
  });

  it("ignores a face that lands after a newer one was asked for", async () => {
    const s = setup();
    s.engine.attach(s.canvas);
    s.engine.show(FACE);
    s.engine.show(OTHER);
    s.prepares[0]?.resolve(true);
    await flush();
    expect(s.renders).toEqual([]);
    s.prepares[1]?.resolve(true);
    await flush();
    expect(s.renders).toEqual(["webgl"]);
  });

  it("drifts at DRIFT_FPS while nothing drives the light, the material clock running", async () => {
    const s = await live();
    s.time.settle();
    expect(s.time.frames.size).toBe(0);
    expect(s.time.timers.size).toBe(1);
    const before = s.state.frames.length;
    s.time.advance(1000 / DRIFT_FPS - 1);
    expect(s.time.frames.size).toBe(0);
    s.time.advance(1);
    s.time.frame(1000 / DRIFT_FPS);
    expect(s.state.frames).toHaveLength(before + 1);
    expect(s.state.frames.at(-1)?.time).toBeGreaterThan(0);
  });

  it("stops the drift while an input drives the light, and eases toward it", async () => {
    const s = await live();
    s.time.settle();
    const target: Tilt = [0.2, 0.3];
    s.engine.steer(target, true);
    s.time.frame();
    s.time.frame();
    const clock = s.state.frames.at(-1)?.time;
    s.time.settle();
    const last = s.state.frames.at(-1);
    expect(last?.time).toBe(clock);
    expect(last?.tilt[0]).toBeCloseTo(target[0], 2);
    expect(last?.tilt[1]).toBeCloseTo(target[1], 2);
    expect(s.time.timers.size).toBe(0);
    expect(s.lights.at(-1)?.x).toBeGreaterThan(0);
  });

  it("with reduced motion draws once at rest, with no drift and no tilt", async () => {
    const s = await live();
    s.engine.steer([0.2, 0.3], true);
    s.engine.setReduced(true);
    s.time.frame();
    expect(s.state.frames.at(-1)?.tilt).toEqual(REST_TILT);
    expect(s.time.frames.size).toBe(0);
    expect(s.time.timers.size).toBe(0);
    expect(s.state.frames.at(-1)?.time).toBe(0);
  });

  it("mirrors the light for the back", async () => {
    const s = await live();
    s.engine.steer([0.2, 0.3], true);
    s.time.settle();
    s.engine.turn(true);
    s.time.frame();
    const last = s.state.frames.at(-1);
    expect(last?.back).toBe(true);
    expect(last?.tilt[0]).toBeCloseTo(-0.2, 2);
  });

  it("stops while the card cannot be seen, and wakes when it can", async () => {
    const s = await live();
    s.time.settle();
    expect(s.time.timers.size).toBe(1);
    s.engine.setVisible(false);
    expect(s.time.timers.size).toBe(0);
    s.engine.steer([0.2, 0.3], true);
    expect(s.time.frames.size).toBe(0);
    s.engine.setVisible(true);
    expect(s.time.frames.size).toBe(1);
  });

  it("gives up on a broken face once: the canvas freed, the CSS card kept and its light still moving", async () => {
    const s = setup();
    s.engine.attach(s.canvas);
    s.engine.show(FACE);
    const broken = new Error("broken");
    s.prepares[0]?.reject(broken);
    await flush();
    expect(s.failures).toEqual([broken]);
    expect(s.state.disposed).toBe(true);
    s.engine.events.onFailed(new Error("again"));
    expect(s.failures).toHaveLength(1);
    s.engine.steer([0.2, 0.3], true);
    s.time.settle();
    expect(s.lights.at(-1)?.x).toBeGreaterThan(0);
  });

  it("frees a canvas that loads after the card is gone", () => {
    const s = setup();
    s.engine.dispose();
    s.engine.attach(s.canvas);
    expect(s.state.disposed).toBe(true);
    expect(s.prepares).toHaveLength(0);
  });

  it("stops and frees the canvas on dispose", async () => {
    const s = await live();
    s.time.settle();
    s.engine.dispose();
    expect(s.state.disposed).toBe(true);
    expect(s.time.timers.size + s.time.frames.size).toBe(0);
    s.engine.steer([0.2, 0.3], true);
    expect(s.time.frames.size).toBe(0);
  });
});
