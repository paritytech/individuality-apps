// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Runs the card's surface: the materials canvas where the page can draw it
 * (`components/card-canvas.ts`, loaded on demand), and the light both the
 * canvas and the CSS card follow (`domain/card-tilt.ts`). When to draw is the
 * engine's (`domain/card-surface-engine.ts`); this hook hands it the page's
 * events, and writes the light to the card root as `--tilt-x` and `--tilt-y`,
 * which the etched code on the back and the CSS card's sheen read.
 *
 * The CSS card shows until the first frame of materials is drawn: while the
 * canvas module loads, and while the noise image the materials read is made,
 * a slice at a time while the page is idle (`cardNoiseSoon`).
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
  offsetIn,
  orientationNeedsPrompt,
  pointerHovers,
  tiltFromOffset,
  tiltFromOrientation,
  type Tilt,
} from "@features/card/domain/card-tilt.ts";
import { materialsAvailable } from "@features/card/components/card-canvas-support.ts";
import {
  createCardSurfaceEngine,
  type CardRender,
  type CardSurfaceEngine,
  type SurfaceClock,
} from "@features/card/domain/card-surface-engine.ts";


const logger = loggerFor("card", "surface");

const PAGE_CLOCK: SurfaceClock = {
  requestFrame: (run) => requestAnimationFrame(run),
  cancelFrame: (id) => cancelAnimationFrame(id),
  setTimer: (run, ms) => setTimeout(run, ms),
  clearTimer: (timer) => clearTimeout(timer as ReturnType<typeof setTimeout>),
};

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

export function useCardSurface({ rootRef, canvasRef, name, look, back }: CardSurfaceOptions): CardSurface {
  const reduced = useReducedMotion();
  const [render, setRender] = useState<CardRender>("css");
  const [canvas, setCanvas] = useState(() => materialsAvailable());
  const engineRef = useRef<CardSurfaceEngine | null>(null);

  // The engine, its canvas and what the page tells it, for as long as the card is mounted.
  useEffect(() => {
    const root = rootRef.current;
    const element = canvasRef.current;
    const engine = createCardSurfaceEngine({
      clock: PAGE_CLOCK,
      light: (x, y) => {
        root?.style.setProperty("--tilt-x", String(x));
        root?.style.setProperty("--tilt-y", String(y));
      },
      render: setRender,
      failed: (error) => {
        logger.warning("card materials failed, the CSS card stays: {error}", {
          error: error instanceof Error ? error.message : String(error),
        });
        setCanvas(false);
      },
    });
    engineRef.current = engine;
    let gone = false;

    if (element != null && materialsAvailable()) {
      import("@features/card/components/card-canvas.ts")
        .then(async ({ cardNoiseSoon, createCardCanvas }) => {
          await cardNoiseSoon();
          if (!gone) engine.attach(createCardCanvas(element, engine.events));
        })
        .catch((error: unknown) => {
          if (!gone) engine.fail(error);
        });
    }

    let intersecting = true;
    const setVisible = () => engine.setVisible(intersecting && document.visibilityState !== "hidden");
    document.addEventListener("visibilitychange", setVisible);
    const observer =
      typeof IntersectionObserver === "undefined" || element == null
        ? null
        : new IntersectionObserver((entries) => {
            intersecting = entries.some((entry) => entry.isIntersecting);
            setVisible();
          });
    if (element != null) observer?.observe(element);
    const resizer = typeof ResizeObserver === "undefined" || element == null ? null : new ResizeObserver(() => engine.resized());
    if (element != null) resizer?.observe(element);

    return () => {
      gone = true;
      document.removeEventListener("visibilitychange", setVisible);
      observer?.disconnect();
      resizer?.disconnect();
      engine.dispose();
      engineRef.current = null;
    };
    // Mounted once: the refs are stable, and what changes is handed over below.
  }, []);

  // The face: drawn again whenever whose card it is or its look changes.
  const faceKey = JSON.stringify([name, look]);
  useEffect(() => {
    engineRef.current?.show({ name, look });
    // `faceKey` stands for the name and the look.
  }, [faceKey]);

  // The side on show.
  useEffect(() => {
    engineRef.current?.turn(back);
  }, [back]);

  // The inputs that tilt the card, none with reduced motion.
  useEffect(() => {
    const engine = engineRef.current;
    const root = rootRef.current;
    if (engine == null || root == null) return;
    engine.setReduced(reduced);
    if (reduced) return;

    let hovering = false;
    let oriented = false;
    let touch: { id: number; x: number; y: number; moved: boolean } | null = null;
    const steer = (target: Tilt) => engine.steer(target, oriented || hovering || touch !== null);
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
