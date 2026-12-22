// @vitest-environment jsdom
// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/** The count of players rolls only the characters that changed, matched from
 *  the right; its first value is simply there; assistive technology reads the
 *  number once, as plain text; with reduced motion the characters only fade
 *  (`home.css`, read below as the browser gets it). */
import { createElement } from "react";
import { readFileSync } from "node:fs";
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { RollingNumber } from "@features/card/components/RollingNumber.tsx";
import { rollSlots } from "@features/card/domain/rolling-number.ts";

afterEach(cleanup);

/** The characters that come in, and the ones that leave, as drawn. */
const entering = (container: HTMLElement) => [...container.querySelectorAll(".roll-ch.is-enter")].map((node) => node.textContent);
const leaving = (container: HTMLElement) => [...container.querySelectorAll(".roll-ch.is-leave")].map((node) => node.textContent);

describe("rollSlots", () => {
  it("rolls nothing for the first value", () => {
    expect(rollSlots(null, "558").map((slot) => slot.rolls)).toEqual([false, false, false]);
  });

  it("rolls only the characters that changed, matched from the right", () => {
    expect(rollSlots("558", "561")).toEqual([
      { key: "r2", char: "5", leaving: null, rolls: false },
      { key: "r1", char: "6", leaving: "5", rolls: true },
      { key: "r0", char: "1", leaving: "8", rolls: true },
    ]);
  });

  it("keeps the units in their places as the number grows a separator and a digit on the left", () => {
    const slots = rollSlots("999", "1,000");
    expect(slots.map((slot) => slot.key)).toEqual(["r4", "r3", "r2", "r1", "r0"]);
    expect(slots.map((slot) => slot.leaving)).toEqual([null, null, "9", "9", "9"]);
    expect(slots.filter((slot) => slot.rolls).map((slot) => slot.char)).toEqual(["1", ",", "0", "0", "0"]);
  });
});

describe("RollingNumber", () => {
  it("draws its first value still", () => {
    const { container } = render(createElement(RollingNumber, { value: "558" }));
    expect(entering(container)).toEqual([]);
    expect(leaving(container)).toEqual([]);
    expect(container.querySelector(".roll-glyphs")?.textContent).toBe("558");
  });

  it("rolls only the characters that changed, the one leaving as the new one comes in", () => {
    const view = render(createElement(RollingNumber, { value: "558" }));
    view.rerender(createElement(RollingNumber, { value: "561" }));
    expect(entering(view.container)).toEqual(["6", "1"]);
    expect(leaving(view.container)).toEqual(["5", "8"]);
    view.rerender(createElement(RollingNumber, { value: "561" }));
    expect(entering(view.container)).toEqual(["6", "1"]);
    view.rerender(createElement(RollingNumber, { value: "571" }));
    expect(entering(view.container)).toEqual(["7"]);
  });

  it("reads the number once as plain text, and hides the moving characters", () => {
    const view = render(createElement(RollingNumber, { value: "558" }));
    view.rerender(createElement(RollingNumber, { value: "12,480" }));
    expect(view.container.querySelector(".sr-only")?.textContent).toBe("12,480");
    expect(view.container.querySelector(".roll-glyphs")?.getAttribute("aria-hidden")).toBe("true");
    expect(view.getByText("12,480")).toBeTruthy();
  });
});

describe("the motion of the count and of the Live dot", () => {
  // vitest runs from the app's folder
  const css = readFileSync("src/features/card/styles/home.css", "utf8");
  /** The rules inside the reduced-motion media query, run together. */
  const reduced = [...css.matchAll(/@media \(prefers-reduced-motion: reduce\) \{([\s\S]*?)\n\}|@media \(prefers-reduced-motion: reduce\) \{([^\n]*)\}/g)]
    .map((match) => match[1] ?? match[2])
    .join("\n");

  it("only fades the count's characters with reduced motion, by the media query and by body.reduced", () => {
    expect(reduced).toMatch(/\.roll-ch\.is-enter \{ animation: rollFadeIn/);
    expect(reduced).toMatch(/\.roll-ch\.is-leave \{ animation: rollFadeOut/);
    expect(css).toMatch(/body\.reduced \.roll-ch\.is-enter \{ animation: rollFadeIn/);
    expect(css).toMatch(/@keyframes rollFadeIn \{ from \{ opacity: 0; \} \}/);
  });

  it("pulses a ring from behind the Live dot, transform and opacity only, and not with reduced motion", () => {
    expect(css).toMatch(/\.live-dot::before \{ opacity: 0; animation: livePulse 2\.4s cubic-bezier\(0\.23, 1, 0\.32, 1\) infinite; \}/);
    const pulse = /@keyframes livePulse \{([\s\S]*?)\n\}/.exec(css)?.[1] ?? "";
    expect(pulse).toContain("0% { transform: scale(1); opacity: 0.45; }");
    expect(pulse).toContain("55%, 100% { transform: scale(2.1); opacity: 0; }");
    expect(pulse.replace(/transform|opacity|scale/g, "")).not.toMatch(/[a-z-]+:/);
    expect(reduced).toMatch(/\.live-dot::before \{ animation: none; \}/);
    expect(css).toMatch(/body\.reduced \.live-dot::before \{ animation: none; \}/);
  });
});
