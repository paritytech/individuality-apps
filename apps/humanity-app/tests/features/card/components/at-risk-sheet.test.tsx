// @vitest-environment jsdom
// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/** The sheet of a member at risk who sits the game out: the stakes, the one
 *  act that changes them or a way past, and nothing that traps. A modal
 *  <dialog>, so focus and the inert home behind it come from the browser. */
import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { AT_RISK_SHEET_TITLE, AtRiskSheet, NOT_NOW, TAKE_PART_AGAIN } from "@features/card/components/AtRiskSheet.tsx";

beforeAll(() => {
  // jsdom has no modal dialogs; model the open flag the browser would set.
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    // A detached dialog hands focus back nowhere, so note where it was.
    closedWhileConnected.push(this.isConnected);
    this.removeAttribute("open");
  };
});

const closedWhileConnected: boolean[] = [];

afterEach(() => {
  cleanup();
  closedWhileConnected.length = 0;
});

const TITLE = "Missing this game suspends your Membership";
const NOTE = "Play this game to keep your Membership.";

describe("AtRiskSheet", () => {
  it("says its words as the draft has them", () => {
    expect(AT_RISK_SHEET_TITLE).toBe(TITLE);
    expect(TAKE_PART_AGAIN).toBe("Take part again");
    expect(NOT_NOW).toBe("Not now");
  });

  it("opens as a labelled modal with the stakes, and offers to take part again or not now", () => {
    const onTakePart = vi.fn();
    const onLater = vi.fn();
    const view = render(<AtRiskSheet today={false} onTakePart={onTakePart} onLater={onLater} />);
    const dialog = view.getByRole("dialog", { name: TITLE });
    expect(dialog.hasAttribute("open")).toBe(true);
    expect(document.activeElement).toBe(view.getByRole("heading", { name: TITLE }));
    expect(dialog.getAttribute("aria-describedby")).toBe(view.getByText(NOTE).id);
    expect(view.getAllByRole("button").map((button) => button.textContent)).toEqual(["Take part again", "Not now"]);
    fireEvent.click(view.getByRole("button", { name: "Take part again" }));
    expect(onTakePart).toHaveBeenCalledTimes(1);
    fireEvent.click(view.getByRole("button", { name: "Not now" }));
    expect(onLater).toHaveBeenCalledTimes(1);
  });

  it("says today on the day of the game", () => {
    const view = render(<AtRiskSheet today onTakePart={vi.fn()} onLater={vi.fn()} />);
    expect(view.getByText("Play today to keep your Membership.")).toBeTruthy();
    expect(view.queryByText(NOTE)).toBeNull();
  });

  it("holds Take part again while the choice is being saved, and never Not now", () => {
    const onTakePart = vi.fn();
    const view = render(<AtRiskSheet today={false} acting onTakePart={onTakePart} onLater={vi.fn()} />);
    const takePart = view.getByRole("button", { name: "Take part again" }) as HTMLButtonElement;
    expect(takePart.disabled).toBe(true);
    fireEvent.click(takePart);
    expect(onTakePart).not.toHaveBeenCalled();
    expect((view.getByRole("button", { name: "Not now" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("puts itself away from the scrim and from Escape, but not from a tap on the sheet", () => {
    const onLater = vi.fn();
    const view = render(<AtRiskSheet today={false} onTakePart={vi.fn()} onLater={onLater} />);
    const dialog = view.getByRole("dialog");
    fireEvent.click(view.getByText(NOTE));
    expect(onLater).not.toHaveBeenCalled();
    fireEvent.click(dialog);
    const cancel = new Event("cancel", { cancelable: true });
    dialog.dispatchEvent(cancel);
    expect(cancel.defaultPrevented).toBe(true);
    expect(onLater).toHaveBeenCalledTimes(2);
  });

  it("closes the dialog while it is still in the page, so focus can go back", () => {
    const view = render(<AtRiskSheet today={false} onTakePart={vi.fn()} onLater={vi.fn()} />);
    const dialog = view.getByRole("dialog");
    view.unmount();
    expect(dialog.hasAttribute("open")).toBe(false);
    expect(closedWhileConnected).toEqual([true]);
  });

  it("still shows the sheet in a webview without modal dialogs", () => {
    const showModal = HTMLDialogElement.prototype.showModal;
    // @ts-expect-error modelling an older webview
    delete HTMLDialogElement.prototype.showModal;
    try {
      const view = render(<AtRiskSheet today={false} onTakePart={vi.fn()} onLater={vi.fn()} />);
      expect(view.getByRole("dialog").hasAttribute("open")).toBe(true);
    } finally {
      HTMLDialogElement.prototype.showModal = showModal;
    }
  });
});
