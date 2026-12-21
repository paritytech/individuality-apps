// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/** A tray, in the sense of Family's: one block whose content changes in place.
 *  It holds a face at rest and, when given one, a second face that takes its
 *  place while `open`; the block grows or shrinks to the face it shows and
 *  the two cross-fade, so an answer asked of the player is the same object as
 *  the thing it is about, never a second one under it.
 *
 *  The face shown is in the flow and gives the block its height; the other
 *  lies over it, out of the flow, faded and out of reach (`inert`). On a
 *  change the block is held at the height it had and springs to the new
 *  one, clipped while it moves. Reduced motion swaps the faces with a fade
 *  and the height at once. The cross-fade is CSS (`.tray-face` in
 *  `home.css`). */
import { useLayoutEffect, useRef, type ReactNode } from "react";
import { animate } from "motion";

const REDUCED_QUERY = "(prefers-reduced-motion: reduce)";

function reducedMotion(): boolean {
  return window.matchMedia?.(REDUCED_QUERY).matches === true || document.body.classList.contains("reduced");
}

export interface TrayProps {
  /** The face at rest. */
  children: ReactNode;
  /** The face that takes its place while `open`; none keeps the face at rest. */
  other?: ReactNode;
  open: boolean;
}

export function Tray({ children, other, open }: TrayProps) {
  const box = useRef<HTMLDivElement>(null);
  /** The block's height as last laid out, to move from. */
  const height = useRef<number | null>(null);
  const showsOther = open && other != null;

  useLayoutEffect(() => {
    const el = box.current;
    if (el == null) return;
    height.current = el.offsetHeight;
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      height.current = el.offsetHeight;
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const drawn = useRef(false);
  useLayoutEffect(() => {
    const el = box.current;
    if (!drawn.current || el == null) {
      drawn.current = true;
      return;
    }
    const from = height.current;
    const to = el.offsetHeight;
    height.current = to;
    if (from == null || from === to || reducedMotion()) return;
    const settle = () => {
      el.style.height = "";
      el.style.overflow = "";
    };
    // held where it was before the first frame paints, then sprung to the new height
    el.style.height = `${from}px`;
    el.style.overflow = "clip";
    const move = animate(el, { height: [`${from}px`, `${to}px`] }, { type: "spring", visualDuration: 0.38, bounce: 0.14 });
    void move.then(settle);
    return () => {
      move.stop();
      // a change before it lands moves on from where it got to
      height.current = el.offsetHeight;
      settle();
    };
  }, [showsOther]);

  return (
    <div className="tray" ref={box}>
      <div className="tray-face" data-shown={showsOther ? undefined : ""} inert={showsOther} aria-hidden={showsOther || undefined}>
        {children}
      </div>
      {other != null && (
        <div className="tray-face" data-shown={showsOther ? "" : undefined} inert={!showsOther} aria-hidden={!showsOther || undefined}>
          {other}
        </div>
      )}
    </div>
  );
}
