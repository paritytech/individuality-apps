// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * When the card's materials canvas draws, outside React and the DOM: the
 * hook (`hooks/use-card-surface.ts`) feeds it what happens on the page, and
 * hands it the clock (`requestAnimationFrame`, timers), so a test can run it
 * frame by frame.
 *
 * The card starts as CSS (`"css"`), which is also what it stays where there
 * is no WebGL2 or the materials fail, and becomes `"webgl"` only in the same
 * task as a frame of its materials is drawn, so it is never blank: not while
 * they load, not after a resize (which clears the canvas), not when a lost
 * context comes back.
 *
 * Drawing is on demand: a frame is drawn when the tilt moves, the face or
 * side changes or the canvas is resized, and the loop stops while the card is
 * off screen or the page hidden. With no input the light rests and the
 * material's idle drift is drawn at `DRIFT_FPS`; with reduced motion there is
 * neither tilt nor drift, and the card draws once. The light is also handed
 * out (`light`) for the CSS card and the etched code on the back.
 */
import type { CanvasFace, CanvasFrame, CardCanvas, CardCanvasEvents } from "@features/card/components/card-canvas-support.ts";
import { REST_TILT, easeTilt, lightOf, tiltSettled, type Tilt } from "@features/card/domain/card-tilt.ts";

/** How the card is drawn right now. */
export type CardRender = "css" | "webgl";

/**
 * Frames a second for the idle drift alone. The drift moves the light by at
 * most 0.015 a second and the glow's breath by 0.08, so a frame every 125 ms
 * steps by too little to see.
 */
export const DRIFT_FPS = 8;

/** The page's clock: `requestAnimationFrame` and timers, or a test's. */
export interface SurfaceClock {
  requestFrame(run: (now: number) => void): number;
  cancelFrame(id: number): void;
  setTimer(run: () => void, ms: number): unknown;
  clearTimer(timer: unknown): void;
}

export interface CardSurfaceOptions {
  clock: SurfaceClock;
  /** The light moved: what the CSS reads as `--tilt-x` and `--tilt-y`. */
  light(x: number, y: number): void;
  /** The card is now drawn this way. */
  render(render: CardRender): void;
  /** The materials failed for good, and the CSS card stays; called once. */
  failed(error: unknown): void;
}

export interface CardSurfaceEngine {
  /** What the canvas reports, for `createCardCanvas`. */
  readonly events: CardCanvasEvents;
  /** The canvas has loaded: size it and prepare the face. */
  attach(canvas: CardCanvas): void;
  /** Whose card and its look; prepared now, or once the canvas is attached. */
  show(face: CanvasFace): void;
  /** Whether the back is showing. */
  turn(back: boolean): void;
  /** Reduced motion: the light rests and nothing drifts. */
  setReduced(reduced: boolean): void;
  /** Where the light should go, and whether an input is driving it (which stops the drift). */
  steer(target: Tilt, driven: boolean): void;
  /** Whether the card can be seen: on screen and the page not hidden. */
  setVisible(visible: boolean): void;
  /** The canvas's box changed. */
  resized(): void;
  /** Gives up on the materials: the CSS card stays, and its light still moves. */
  fail(error: unknown): void;
  /** Stops the loop and frees the canvas. */
  dispose(): void;
}

export function createCardSurfaceEngine({ clock, light, render, failed }: CardSurfaceOptions): CardSurfaceEngine {
  let canvas: CardCanvas | null = null;
  let face: CanvasFace | null = null;
  /** A frame of the face is drawn and the context is live. */
  let live = false;
  let back = false;
  let reduced = false;
  let tilt: Tilt = REST_TILT;
  let target: Tilt = REST_TILT;
  let driven = false;
  /** Material seconds: they run only while the card drifts. */
  let time = 0;
  let last = 0;
  let visible = true;
  let raf = 0;
  let timer: unknown;
  let lit = "";
  let shown: CardRender = "css";
  /** Bumped by every prepare, so an older one landing late is ignored. */
  let preparing = 0;
  /** The materials failed: the light still runs, for the CSS card. */
  let gaveUp = false;
  let disposed = false;

  const show = (next: CardRender) => {
    if (next === shown) return;
    shown = next;
    render(next);
  };

  // Seen from behind, the light comes from the other side.
  const frameNow = (): CanvasFrame => ({ back, tilt: back ? [-tilt[0], tilt[1]] : tilt, time });

  /** Draws a frame now and, if it drew, hands the card over to it. */
  function present(): void {
    live = canvas?.draw(frameNow()) ?? false;
    show(live ? "webgl" : "css");
  }

  function writeLight(): void {
    const { x, y } = lightOf(tilt);
    const next = `${x} ${y}`;
    if (next === lit) return;
    lit = next;
    light(x, y);
  }

  function frame(now: number): void {
    raf = 0;
    const seconds = last === 0 ? 0 : (now - last) / 1000;
    last = now;
    tilt = reduced ? REST_TILT : easeTilt(tilt, target, seconds);
    const drifting = live && !reduced && !driven;
    if (drifting) time += seconds;
    writeLight();
    if (live) canvas?.draw(frameNow());
    if (!visible) return stop();
    if (!tiltSettled(tilt, target)) {
      raf = clock.requestFrame(frame);
    } else if (drifting) {
      timer = clock.setTimer(() => {
        timer = undefined;
        raf = clock.requestFrame(frame);
      }, 1000 / DRIFT_FPS);
    } else {
      stop();
    }
  }

  function stop(): void {
    if (raf !== 0) clock.cancelFrame(raf);
    if (timer !== undefined) clock.clearTimer(timer);
    raf = 0;
    timer = undefined;
    last = 0;
  }

  function wake(): void {
    if (disposed || !visible || raf !== 0) return;
    if (timer !== undefined) clock.clearTimer(timer);
    timer = undefined;
    raf = clock.requestFrame(frame);
  }

  function prepare(): void {
    const on = canvas;
    if (on === null || face === null) return;
    const mine = ++preparing;
    on.prepare(face).then(
      (ready) => {
        if (!ready || mine !== preparing || canvas !== on) return;
        on.resize();
        present();
        wake();
      },
      (error: unknown) => {
        if (mine === preparing && canvas === on) fail(error);
      },
    );
  }

  function fail(error: unknown): void {
    if (gaveUp || disposed) return;
    gaveUp = true;
    live = false;
    canvas?.dispose();
    canvas = null;
    show("css");
    failed(error);
  }

  return {
    events: {
      onLost() {
        live = false;
        show("css");
      },
      onRestored() {
        if (canvas === null) return;
        canvas.resize();
        present();
        wake();
      },
      onFailed: fail,
    },

    attach(next) {
      if (gaveUp || disposed) return next.dispose();
      canvas = next;
      canvas.resize();
      prepare();
    },

    show(next) {
      face = next;
      prepare();
    },

    turn(next) {
      back = next;
      wake();
    },

    setReduced(next) {
      reduced = next;
      target = REST_TILT;
      driven = false;
      wake();
    },

    steer(next, isDriven) {
      target = next;
      driven = isDriven;
      wake();
    },

    setVisible(next) {
      visible = next;
      if (visible) wake();
      else stop();
    },

    resized() {
      // A resize clears the canvas: draw it again in the same task, or one
      // frame shows nothing.
      if (canvas?.resize() === true && live) canvas.draw(frameNow());
    },

    fail,

    dispose() {
      stop();
      disposed = true;
      preparing++;
      live = false;
      canvas?.dispose();
      canvas = null;
    },
  };
}
