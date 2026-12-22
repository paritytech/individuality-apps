// @vitest-environment jsdom
// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/** An icon that renders again with the same name keeps its drawing. The home
 *  renders every second (its clock) and on every poll; an icon that rewrote
 *  its paths each time made the WebView re-raster the strip of screen around
 *  it, which an Android phone showed blurred for a frame: the home twitched. */
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { Icon } from "@shared/components/icons.tsx";

afterEach(cleanup);

describe("Icon", () => {
  it("leaves its paths alone when it renders again unchanged", () => {
    const { container, rerender } = render(<Icon name="chevron-right" size={18} className="route-arrow" />);
    const svg = container.querySelector("svg")!;
    const path = svg.firstChild;
    const changes: MutationRecord[] = [];
    const observer = new MutationObserver((records) => changes.push(...records));
    observer.observe(svg, { childList: true, subtree: true, characterData: true });

    rerender(<Icon name="chevron-right" size={18} className="route-arrow" />);
    changes.push(...observer.takeRecords());
    observer.disconnect();

    expect(changes).toEqual([]);
    expect(svg.firstChild).toBe(path);
  });

  it("draws the new icon when its name changes", () => {
    const { container, rerender } = render(<Icon name="chevron-right" />);
    rerender(<Icon name="chevron-left" />);
    expect(container.querySelector("path")?.getAttribute("d")).toBe("M15 5l-7 7 7 7");
  });
});
