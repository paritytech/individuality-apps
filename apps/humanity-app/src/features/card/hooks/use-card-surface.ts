// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Runs the card's surface: the materials canvas where the page can draw it
 * (`components/card-canvas.ts`), and the light both the canvas and the CSS
 * card follow (`domain/card-tilt.ts`).
 *
 * The card starts as CSS (`"css"`), which is also what it stays where there
 * is no WebGL2 or the materials fail, and becomes `"webgl"` once the first
 * frame of its materials is drawn, so it is never blank while they load.
 *
 * Drawing is on demand: a frame is drawn when the tilt moves, the face
 * changes or the canvas is resized, and never while the card is off screen
 * (`IntersectionObserver`) or the page is hidden. With no input the light
 * rests and the material's idle drift is drawn at `DRIFT_FPS`; with reduced
 * motion there is neither tilt nor drift, and the card draws once. The light
 * is also written to the card root as `--tilt-x` and `--tilt-y`, which the
 * etched code on the back and the CSS card's sheen read.
 *
 * Inputs: the device's orientation where the page may read it without a
 * prompt, otherwise a hovering pointer or a finger dragged across the card.
 * While the card is being turned over (`data-dragging`) the drag is the
 * flip's, and the light holds.
 */
import { useEffect, useRef, useState, type RefObject } from "react";

import type { CardLook } from "@humanity/shared/card-looks/look.ts";
import { useReducedMotion } from "@shared/hooks/motion.ts";
import { loggerFor } from "@humanity/shared/logging/logger.ts";
import {
  REST_TILT,
  TOUCH_SLOP,
  easeTilt,
  lightOf,
  offsetIn,
  orientationNeedsPrompt,
  pointerHovers,
  tiltFromOffset,
  tiltFromOrientation,
  tiltSettled,
  type Tilt,
} from "@features/card/domain/card-tilt.ts";
import { createCardCanvas, materialsAvailable, type CardCanvas } from "@features/card/components/card-canvas.ts";

const logger = loggerFor("card", "surface");

/** How the card is drawn right now. */
export type CardRender = "css" | "webgl";

/** Frames a second for the idle drift alone: it moves a few hundredths of a degree a second. */
export const DRIFT_FPS = 20;

export interface CardSurfaceOptions {
  rootRef: RefObject<HTMLElement | null>;
  canvasRef: RefObject<HTMLCanvasElement | null>;
  name: string;
  look: CardLook;
  /** Whether the back is showing. */
  back: boolean;
}

export interface CardSurface {
  render: CardRender;
  /** Whether a canvas is worth mounting: the page can draw materials and they have not failed. */
  canvas: boolean;
}

/** The live state of one card's surface, outside React: the loop reads it every frame. */
interface Engine {
  canvas: CardCanvas | null;
  /** The canvas has a face prepared and its context is live. */
  live: boolean;
  back: boolean;
  reduced: boolean;
  tilt: Tilt;
  target: Tilt;
  /** An input is driving the light, so the idle drift stops. */
  driven: boolean;
  /** Material seconds: they run only while the card drifts. */
  clock: number;
  last: number;
  visible: boolean;
  raf: number;
  timer: ReturnType<typeof setTimeout> | undefined;
  light: string;
  wake(): void;
  /** Gives up on the materials for this card: the CSS card stays. */
  fail(error: unknown): void;
}

export function useCardSurface({ rootRef, canvasRef, name, look, back }: CardSurfaceOptions): CardSurface {
  const reduced = useReducedMotion();
  const [render, setRender] = useState<CardRender>("css");
  const [canvas, setCanvas] = useState(() => materialsAvailable());
  const engineRef = useRef<Engine | null>(null);

  // The engine and its loop, for as long as the card is mounted.
  useEffect(() => {
    const root = rootRef.current;
    const element = canvasRef.current;
    const engine: Engine = {
      canvas: null,
      live: false,
      back: false,
      reduced: false,
      tilt: REST_TILT,
      target: REST_TILT,
      driven: false,
      clock: 0,
      last: 0,
      visible: true,
      raf: 0,
      timer: undefined,
      light: "",
      wake,
      fail,
    };
    engineRef.current = engine;

    function frame(now: number) {
      engine.raf = 0;
      const seconds = engine.last === 0 ? 0 : (now - engine.last) / 1000;
      engine.last = now;
      engine.tilt = engine.reduced ? REST_TILT : easeTilt(engine.tilt, engine.target, seconds);
      const drifting = engine.live && !engine.reduced && !engine.driven;
      if (drifting) engine.clock += seconds;
      writeLight();
      if (engine.live) {
        // Seen from behind, the light comes from the other side.
        const tilt: Tilt = engine.back ? [-engine.tilt[0], engine.tilt[1]] : engine.tilt;
        engine.canvas?.draw({ back: engine.back, tilt, time: engine.clock });
      }
      if (!engine.visible) return stop();
      if (!tiltSettled(engine.tilt, engine.target)) {
        engine.raf = requestAnimationFrame(frame);
      } else if (drifting) {
        engine.timer = setTimeout(() => {
          engine.timer = undefined;
          engine.raf = requestAnimationFrame(frame);
        }, 1000 / DRIFT_FPS);
      } else {
        stop();
      }
    }

    function stop() {
      if (engine.raf !== 0) cancelAnimationFrame(engine.raf);
      clearTimeout(engine.timer);
      engine.raf = 0;
      engine.timer = undefined;
      engine.last = 0;
    }

    function wake() {
      if (!engine.visible || engine.raf !== 0) return;
      clearTimeout(engine.timer);
      engine.timer = undefined;
      engine.raf = requestAnimationFrame(frame);
    }

    function writeLight() {
      const { x, y } = lightOf(engine.tilt);
      const light = `${x} ${y}`;
      if (root == null || light === engine.light) return;
      engine.light = light;
      root.style.setProperty("--tilt-x", String(x));
      root.style.setProperty("--tilt-y", String(y));
    }

    function fail(error: unknown) {
      logger.warning("card materials failed, the CSS card stays: {error}", { error: error instanceof Error ? error.message : String(error) });
      engine.live = false;
      engine.canvas?.dispose();
      engine.canvas = null;
      setRender("css");
      setCanvas(false);
    }

    if (element != null && materialsAvailable()) {
      try {
        engine.canvas = createCardCanvas(element, {
          onLost: () => {
            engine.live = false;
            setRender("css");
          },
          onRestored: () => {
            engine.live = true;
            engine.canvas?.resize();
            setRender("webgl");
            wake();
          },
          onFailed: fail,
        });
        engine.canvas.resize();
      } catch (error) {
        fail(error);
      }
    }

    const setVisible = (onScreen: boolean | null) => {
      if (onScreen !== null) intersecting = onScreen;
      engine.visible = intersecting && document.visibilityState !== "hidden";
      if (engine.visible) wake();
      else stop();
    };
    let intersecting = true;
    const onVisibility = () => setVisible(null);
    document.addEventListener("visibilitychange", onVisibility);
    const observer =
      typeof IntersectionObserver === "undefined" || element == null
        ? null
        : new IntersectionObserver((entries) => setVisible(entries.some((entry) => entry.isIntersecting)));
    if (element != null) observer?.observe(element);
    const resizer =
      typeof ResizeObserver === "undefined" || element == null
        ? null
        : new ResizeObserver(() => {
            if (engine.canvas?.resize()) wake();
          });
    if (element != null) resizer?.observe(element);

    return () => {
      stop();
      document.removeEventListener("visibilitychange", onVisibility);
      observer?.disconnect();
      resizer?.disconnect();
      engine.canvas?.dispose();
      engine.canvas = null;
      engine.live = false;
      engineRef.current = null;
    };
    // Mounted once: the refs are stable, and what changes is handed over below.
  }, []);

  // The face: drawn again whenever whose card it is or its look changes.
  const faceKey = JSON.stringify([name, look]);
  useEffect(() => {
    const engine = engineRef.current;
    const target = engine?.canvas;
    if (engine == null || target == null) return;
    let current = true;
    target
      .prepare({ name, look })
      .then(() => {
        if (!current || engine.canvas !== target) return;
        engine.canvas.resize();
        engine.live = true;
        // The first frame now, so the CSS card hands over to a drawn one.
        if (engine.canvas.draw({ back: engine.back, tilt: engine.tilt, time: engine.clock })) setRender("webgl");
        engine.wake();
      })
      .catch((error: unknown) => {
        if (current) engine.fail(error);
      });
    return () => {
      current = false;
    };
    // `faceKey` stands for the name and the look.
  }, [faceKey]);

  // The side on show.
  useEffect(() => {
    const engine = engineRef.current;
    if (engine == null) return;
    engine.back = back;
    engine.wake();
  }, [back]);

  // The inputs that tilt the card, none with reduced motion.
  useEffect(() => {
    const engine = engineRef.current;
    const root = rootRef.current;
    if (engine == null || root == null) return;
    engine.reduced = reduced;
    engine.target = REST_TILT;
    engine.driven = false;
    engine.wake();
    if (reduced) return;

    let hovering = false;
    let oriented = false;
    let touch: { id: number; x: number; y: number; moved: boolean } | null = null;
    const steer = (target: Tilt) => {
      engine.target = target;
      engine.driven = oriented || hovering || touch !== null;
      engine.wake();
    };
    const turning = () => root.dataset["dragging"] === "1";

    const onPointerMove = (e: PointerEvent) => {
      if (oriented || turning()) return;
      if (pointerHovers(e.pointerType)) {
        hovering = true;
      } else if (touch !== null && e.pointerId === touch.id) {
        if (!touch.moved && Math.hypot(e.clientX - touch.x, e.clientY - touch.y) < TOUCH_SLOP) return;
        touch.moved = true;
      } else {
        return;
      }
      const { nx, ny } = offsetIn(e, root.getBoundingClientRect());
      steer(tiltFromOffset(nx, ny));
    };
    const onPointerDown = (e: PointerEvent) => {
      if (pointerHovers(e.pointerType)) return;
      touch = { id: e.pointerId, x: e.clientX, y: e.clientY, moved: false };
    };
    const onPointerEnd = (e: PointerEvent) => {
      if (pointerHovers(e.pointerType)) {
        if (e.type !== "pointerleave") return;
        hovering = false;
      } else if (touch === null || e.pointerId !== touch.id) {
        return;
      } else {
        touch = null;
      }
      if (!oriented) steer(REST_TILT);
    };
    const onOrientation = (e: DeviceOrientationEvent) => {
      const tilt = tiltFromOrientation(e);
      if (tilt === null) return;
      oriented = true;
      steer(tilt);
    };

    root.addEventListener("pointermove", onPointerMove);
    root.addEventListener("pointerdown", onPointerDown);
    root.addEventListener("pointerup", onPointerEnd);
    root.addEventListener("pointercancel", onPointerEnd);
    root.addEventListener("pointerleave", onPointerEnd);
    const orientation = "DeviceOrientationEvent" in window && !orientationNeedsPrompt(window.DeviceOrientationEvent);
    if (orientation) window.addEventListener("deviceorientation", onOrientation);
    return () => {
      root.removeEventListener("pointermove", onPointerMove);
      root.removeEventListener("pointerdown", onPointerDown);
      root.removeEventListener("pointerup", onPointerEnd);
      root.removeEventListener("pointercancel", onPointerEnd);
      root.removeEventListener("pointerleave", onPointerEnd);
      window.removeEventListener("deviceorientation", onOrientation);
    };
  }, [reduced]);

  return { render, canvas };
}
