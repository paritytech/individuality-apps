// @vitest-environment jsdom
// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/** Opt out of Polkadot membership, the quiet line under the next game, and
 *  the panel it turns the block into: it asks first, records the same acts the
 *  sheet did (a skip of the right game, or an opt-out), changes nothing on
 *  Keep playing, and holds an opt-out back until a full hold or a second
 *  press. The row of the next games follows the runtime's absence policy. */
import { Fragment, createElement, useState } from "react";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Participation } from "@individuality/shared-records";

vi.mock("@features/card/chain/participation-read.ts", () => ({ readParticipationRecords: vi.fn(), writeParticipationAct: vi.fn() }));

import { BreakPanel, OptOutLine } from "@features/card/components/TakeABreak.tsx";
import type { CurrentGameResult } from "@features/card/domain/current-game.ts";
import {
  HOLD_HINT,
  HOLD_MS,
  HOLD_TO_OPT_OUT,
  KEEP_PLAYING,
  OPT_OUT,
  OPT_OUT_CAPTION,
  OPT_OUT_FOR_NOW,
  PRESS_AGAIN,
  SKIP_CAPTION,
  SKIP_NEXT_GAME,
  TAKE_A_BREAK,
  gamesToSuspension,
  nextGamesLabel,
  offersBreak,
  optOutCaption,
} from "@features/card/domain/take-a-break.ts";
import { PARTICIPATION_SAVE_FAILED, type ParticipationControl } from "@features/card/hooks/use-participation.ts";

const now = 1_800_000_000;
const HOUR = 3_600;

function game(overrides: Partial<Extract<CurrentGameResult, { kind: "game" }>> = {}): CurrentGameResult {
  return {
    kind: "game",
    gameIndex: 7,
    gameDateSeconds: now + 4 * HOUR,
    registrationEndsSeconds: now + 3 * HOUR,
    playEndsSeconds: now + 4 * HOUR + 300,
    airdropsScheduled: 1,
    phase: { label: "registration", nextDeadlineSeconds: now + 3 * HOUR, secondsRemaining: 3 * HOUR },
    registered: true,
    liteSignUp: null,
    ...overrides,
  } as CurrentGameResult;
}

const REGISTERED = game();
const NEXT = { gameDateSeconds: now + 7 * 24 * HOUR, registrationStartsSeconds: now + 5 * 24 * HOUR };
const UPCOMING = { kind: "no-game", gameIndex: 6, nextGame: NEXT } as CurrentGameResult;
/** Game 7 played, the block showing game 8 in its place. */
const PLAYED = game({ gameDateSeconds: now - HOUR, registrationEndsSeconds: now - 2 * HOUR, phase: { label: "processing", nextDeadlineSeconds: null, secondsRemaining: null }, nextGame: NEXT });
const TAKING_PART: Participation = { state: "taking-part", game: "registered" };

function control(standing: Participation = TAKING_PART, overrides: Partial<ParticipationControl> = {}): ParticipationControl {
  return { standing, act: vi.fn(), acting: false, error: null, ...overrides };
}

/** The panel (the next-game block's other face) and the line under it, as the home holds them, open state included. */
function Harness(props: { game: CurrentGameResult | null; control: ParticipationControl; suspendAfter: number | null }) {
  const [open, setOpen] = useState(false);
  return createElement(
    Fragment,
    null,
    createElement(BreakPanel, { ...props, open, onClose: () => setOpen(false), nowSeconds: now }),
    createElement(OptOutLine, { open, onOpen: () => setOpen(true), control: props.control }),
  );
}

function line(result: CurrentGameResult | null = REGISTERED, participation = control(), suspendAfter: number | null = 6) {
  const view = render(createElement(Harness, { game: result, control: participation, suspendAfter }));
  const link = view.getByRole("button", { name: OPT_OUT });
  const panel = view.container.querySelector<HTMLElement>(".break-panel");
  if (panel == null) throw new Error("no panel");
  return { view, link, panel, participation };
}

/** The line with its panel opened. */
function opened(...args: Parameters<typeof line>) {
  const drawn = line(...args);
  fireEvent.click(drawn.link);
  return drawn;
}

const radio = (view: ReturnType<typeof render>, name: string) => view.getByRole("radio", { name: new RegExp(name) }) as HTMLInputElement;
/** The action button on show, by the line it shows: the hold's label swaps in place. */
const shownAction = (view: ReturnType<typeof render>) => {
  const button = view.container.querySelector(".break-action > .is-on button");
  return (button?.querySelector(".break-swap > .is-on") ?? button)?.textContent;
};
const holdButton = (view: ReturnType<typeof render>) => view.getByRole("button", { name: new RegExp(`${HOLD_TO_OPT_OUT}|${PRESS_AGAIN}`) });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("who sees the line", () => {
  it.each<[Participation["state"] | undefined, boolean]>([
    ["taking-part", true],
    ["skipping", true],
    ["skipping-held", true],
    ["opted-out", false],
    ["opted-out-held", false],
    ["new", false],
    ["unknown", false],
    [undefined, false],
  ])("a player whose standing is %s: %s", (standing, shown) => {
    expect(offersBreak("confirmed", standing)).toBe(shown);
    expect(offersBreak("upcoming", standing)).toBe(shown);
  });

  it("only while the block names a game ahead", () => {
    for (const mode of ["no-game", "upcoming", "registration-open", "confirmed"] as const) expect(offersBreak(mode, "taking-part")).toBe(true);
    for (const mode of ["loading", "unavailable", "play-now", "results-pending", "closed", "cancelled", "unknown"] as const) expect(offersBreak(mode, "taking-part")).toBe(false);
  });
});

describe("how many games the panel draws", () => {
  it("draws one more than the runtime's allowed misses, and none without the policy", () => {
    expect(gamesToSuspension({ allowedMisses: 5 })).toBe(6);
    expect(gamesToSuspension({ allowedMisses: 2 })).toBe(3);
    expect(gamesToSuspension(null)).toBeNull();
    expect(gamesToSuspension(undefined)).toBeNull();
    expect(gamesToSuspension({ allowedMisses: Number.NaN })).toBeNull();
  });

  it.each([6, 3, 8])("draws %i games, and says so", (games) => {
    const { view } = opened(REGISTERED, control(), games);
    expect(view.getByTestId("break-games").querySelectorAll(".break-game")).toHaveLength(games);
    expect(view.container.textContent).toContain(nextGamesLabel(games));
    fireEvent.click(radio(view, OPT_OUT_FOR_NOW));
    expect(view.container.textContent).toContain(optOutCaption(games));
  });

  it("draws no games without the policy, and says it without a number", () => {
    const { view } = opened(REGISTERED, control(), null);
    expect(view.queryByTestId("break-games")).toBeNull();
    expect(view.container.textContent).not.toMatch(/Your next/);
    expect(view.container.textContent).toContain(OPT_OUT_CAPTION);
    expect(view.container.textContent).not.toMatch(/\d/);
  });

  it("empties the next game for a skip, and every game for an opt-out", () => {
    const { view } = opened();
    const off = () => Array.from(view.getByTestId("break-games").querySelectorAll(".break-game")).map((dot) => dot.hasAttribute("data-off"));
    expect(off()).toEqual([true, false, false, false, false, false]);
    fireEvent.click(radio(view, OPT_OUT_FOR_NOW));
    expect(off()).toEqual([true, true, true, true, true, true]);
  });
});

describe("the panel", () => {
  it("is closed until the line is tapped, then opens in place with skip picked", () => {
    const { view, link, panel, participation } = line();
    expect(link.getAttribute("aria-expanded")).toBe("false");
    expect(panel.hasAttribute("inert")).toBe(true);
    fireEvent.click(link);
    expect(link.getAttribute("aria-expanded")).toBe("true");
    expect(panel.hasAttribute("inert")).toBe(false);
    expect(document.activeElement).toBe(view.getByRole("heading", { name: TAKE_A_BREAK }));
    expect(radio(view, SKIP_NEXT_GAME).checked).toBe(true);
    expect(radio(view, OPT_OUT_FOR_NOW).checked).toBe(false);
    expect(view.container.querySelector(".break-caption .is-on")?.textContent).toBe(SKIP_CAPTION);
    expect(participation.act).not.toHaveBeenCalled();
  });

  it("swaps the action with the pick", () => {
    const { view } = opened();
    expect(shownAction(view)).toBe(SKIP_NEXT_GAME);
    fireEvent.click(radio(view, OPT_OUT_FOR_NOW));
    expect(shownAction(view)).toBe(HOLD_TO_OPT_OUT);
    expect(holdButton(view).getAttribute("aria-describedby")).not.toBeNull();
    expect(document.getElementById(holdButton(view).getAttribute("aria-describedby") ?? "")?.textContent).toBe(HOLD_HINT);
  });

  it("names what it opens, and opens each time on its first pick", () => {
    const { view, link } = opened();
    expect(document.getElementById(link.getAttribute("aria-controls") ?? "")).toBe(view.container.querySelector(".break-panel"));
    fireEvent.click(radio(view, OPT_OUT_FOR_NOW));
    fireEvent.click(view.getByRole("button", { name: KEEP_PLAYING }));
    fireEvent.click(link);
    expect(radio(view, SKIP_NEXT_GAME).checked).toBe(true);
  });

  it("changes nothing on Keep playing, and gives the focus back to the line", () => {
    const { view, link, panel, participation } = opened();
    fireEvent.click(view.getByRole("button", { name: KEEP_PLAYING }));
    expect(panel.hasAttribute("inert")).toBe(true);
    expect(link.getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(link);
    expect(participation.act).not.toHaveBeenCalled();
  });

  it("changes nothing on Escape", () => {
    const { view, panel, participation } = opened();
    fireEvent.keyDown(view.getByRole("heading", { name: TAKE_A_BREAK }), { key: "Escape" });
    expect(panel.hasAttribute("inert")).toBe(true);
    expect(participation.act).not.toHaveBeenCalled();
  });

  it.each<[string, CurrentGameResult, number]>([
    ["the game the chain runs, while its play is ahead", REGISTERED, 7],
    ["the game after it, once it is played", PLAYED, 8],
    ["the game after the last, while the chain runs none", UPCOMING, 7],
  ])("records a skip of %s with one tap, and closes", (_case, result, index) => {
    const { view, panel, participation } = opened(result);
    fireEvent.click(view.getByRole("button", { name: SKIP_NEXT_GAME }));
    expect(participation.act).toHaveBeenCalledExactlyOnceWith({ skip: index });
    expect(panel.hasAttribute("inert")).toBe(true);
  });

  it.each<[string, CurrentGameResult | null, Participation]>([
    ["the game is unread", null, TAKING_PART],
    ["the player already skips", REGISTERED, { state: "skipping" }],
  ])("offers no skip while %s, and picks the opt-out", (_case, result, standing) => {
    const { view, participation } = opened(result, control(standing));
    expect(radio(view, SKIP_NEXT_GAME).disabled).toBe(true);
    expect(radio(view, OPT_OUT_FOR_NOW).checked).toBe(true);
    expect(shownAction(view)).toBe(HOLD_TO_OPT_OUT);
    expect(participation.act).not.toHaveBeenCalled();
  });

  it("holds the line while a choice is saved, and says a choice that was not saved under it", () => {
    expect(line(REGISTERED, control(TAKING_PART, { acting: true })).link).toHaveProperty("disabled", true);
    cleanup();
    const { view, link } = line(REGISTERED, control(TAKING_PART, { error: PARTICIPATION_SAVE_FAILED }));
    expect(view.container.textContent).toContain(PARTICIPATION_SAVE_FAILED);
    expect(link).toHaveProperty("disabled", false);
  });
});

describe("Hold to opt out", () => {
  function picked() {
    const drawn = opened();
    fireEvent.click(radio(drawn.view, OPT_OUT_FOR_NOW));
    return { ...drawn, hold: holdButton(drawn.view) };
  }
  const wait = (ms: number) =>
    act(() => {
      vi.advanceTimersByTime(ms);
    });

  it("records an opt-out only once the press is held for the whole hold, and closes", async () => {
    const { hold, panel, participation } = picked();
    fireEvent.pointerDown(hold, { button: 0 });
    expect(hold.hasAttribute("data-holding")).toBe(true);
    await wait(HOLD_MS - 1);
    expect(participation.act).not.toHaveBeenCalled();
    await wait(1);
    expect(participation.act).toHaveBeenCalledExactlyOnceWith("opt-out");
    expect(panel.hasAttribute("inert")).toBe(true);
  });

  it.each(["pointerUp", "pointerLeave", "pointerCancel"] as const)("records nothing when the press ends early (%s), and snaps back", async (end) => {
    const { hold, participation } = picked();
    fireEvent.pointerDown(hold, { button: 0 });
    await wait(HOLD_MS - 200);
    fireEvent[end](hold);
    expect(hold.hasAttribute("data-holding")).toBe(false);
    await wait(HOLD_MS);
    expect(participation.act).not.toHaveBeenCalled();
  });

  it("takes the click that ends a pointer's press as nothing", async () => {
    const { view, hold, participation } = picked();
    fireEvent.pointerDown(hold, { button: 0 });
    fireEvent.pointerUp(hold);
    fireEvent.click(hold, { detail: 1 });
    fireEvent.pointerDown(hold, { button: 0 });
    fireEvent.pointerUp(hold);
    fireEvent.click(hold, { detail: 1 });
    await wait(HOLD_MS);
    expect(participation.act).not.toHaveBeenCalled();
    expect(shownAction(view)).toBe(HOLD_TO_OPT_OUT);
    expect(view.getByRole("button", { name: HOLD_TO_OPT_OUT })).toBe(hold);
  });

  it("asks a keyboard or a screen reader for a second press, and records the opt-out on it", () => {
    const { view, hold, participation } = picked();
    fireEvent.keyDown(hold, { key: "Enter" });
    fireEvent.click(hold, { detail: 0 });
    expect(participation.act).not.toHaveBeenCalled();
    expect(view.getByRole("button", { name: PRESS_AGAIN })).toBe(hold);
    expect(shownAction(view)).toBe(PRESS_AGAIN);
    expect(view.container.querySelector("[aria-live='polite'].sr-only")?.textContent).toBe(PRESS_AGAIN);
    fireEvent.click(hold, { detail: 0 });
    expect(participation.act).toHaveBeenCalledExactlyOnceWith("opt-out");
  });

  it("forgets the first press when the focus leaves", () => {
    const { view, hold, participation } = picked();
    fireEvent.click(hold, { detail: 0 });
    fireEvent.blur(hold);
    expect(view.getByRole("button", { name: HOLD_TO_OPT_OUT })).toBe(hold);
    fireEvent.click(hold, { detail: 0 });
    expect(participation.act).not.toHaveBeenCalled();
  });
});
