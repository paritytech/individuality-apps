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
import { nextGame } from "@individuality/standing";

vi.mock("@features/card/chain/participation-read.ts", () => ({ readParticipationRecords: vi.fn(), writeParticipationAct: vi.fn() }));

import { BreakPanel, OptOutLine } from "@features/card/components/TakeABreak.tsx";
import type { CurrentGameResult } from "@features/card/domain/current-game.ts";
import {
  HOLD_HINT,
  HOLD_MS,
  HOLD_TO_OPT_OUT,
  KEEP_PLAYING,
  LEAVE_GAME,
  LEAVE_GAME_FAILED,
  leaveGameCaption,
  OPT_OUT,
  OPT_OUT_CAPTION,
  OPT_OUT_FOR_NOW,
  OPT_OUT_GAMES,
  OPT_OUT_GAMES_CAPTION,
  OPT_OUT_SUSPENDS_CAPTION,
  PRESS_AGAIN,
  SKIP_CAPTION,
  SKIP_NEXT_GAME,
  SKIP_SUSPENDS_CAPTION,
  TAKE_A_BREAK,
  type OptOutKind,
} from "@features/card/domain/take-a-break.ts";
import { NEXT_GAME_RULES, toGameRead } from "@features/card/domain/weekly-game-view.ts";
import { PARTICIPATION_SAVE_FAILED, type ParticipationControl } from "@features/card/hooks/use-participation.ts";

import { OUT, PLAYERS, read, REGISTERED as ON_THE_LIST, REMOVABLE, stateOf } from "../../../support/card-states.ts";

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
  return { standing, act: vi.fn(async () => true), acting: false, error: null, ...overrides };
}

/** The panel (the next-game block's other face) and the line under it, as the home holds them, open state included. */
function Harness(props: {
  game: CurrentGameResult | null;
  control: ParticipationControl;
  missSuspends: boolean;
  kind: OptOutKind;
  leaving?: { caption: string; onLeave: () => void } | null;
}) {
  const [open, setOpen] = useState(false);
  return createElement(
    Fragment,
    null,
    createElement(BreakPanel, { ...props, open, onClose: () => setOpen(false), nowSeconds: now }),
    createElement(OptOutLine, { open, onOpen: () => setOpen(true), control: props.control, kind: props.kind }),
  );
}

function line(result: CurrentGameResult | null = REGISTERED, participation = control(), missSuspends = false, kind: OptOutKind = "membership") {
  const view = render(createElement(Harness, { game: result, control: participation, missSuspends, kind }));
  const link = view.getByRole("button", { name: kind === "membership" ? OPT_OUT : OPT_OUT_GAMES });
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
  /** Whether `nextGame` offers the line to a seated player with this choice, for this game. */
  const offered = (choice: Participation, result: CurrentGameResult | null, seat = PLAYERS, nowSeconds = now) =>
    nextGame(stateOf(read.member({ seat }), choice), toGameRead(result), choice, nowSeconds, NEXT_GAME_RULES).optOut !== null;

  it.each<[Participation, boolean]>([
    [{ state: "taking-part", game: "registered" }, true],
    [{ state: "skipping" }, true],
    [{ state: "skipping-held" }, true],
    [{ state: "opted-out" }, false],
    [{ state: "opted-out-held" }, false],
    [{ state: "new" }, false],
    [{ state: "unknown" }, false],
  ])("a player whose choice is %o: %s", (choice, shown) => {
    expect(offered(choice, REGISTERED, ON_THE_LIST)).toBe(shown);
    expect(offered(choice, UPCOMING)).toBe(shown);
  });

  it("only while the block names a game ahead", () => {
    const takingPart: Participation = { state: "taking-part", game: "registered" };
    // no game listed, a game ahead, its sign-up open, and on its list
    expect(offered(takingPart, { kind: "no-game", gameIndex: 6, nextGame: null })).toBe(true);
    expect(offered(takingPart, UPCOMING)).toBe(true);
    expect(offered(takingPart, game({ registered: false }))).toBe(true);
    expect(offered(takingPart, REGISTERED, ON_THE_LIST)).toBe(true);
    // unread, as the game plays, and once it is called off
    expect(offered(takingPart, null)).toBe(false);
    expect(offered(takingPart, game({ registered: true, registrationEndsSeconds: now - 1 }), ON_THE_LIST)).toBe(false);
    expect(offered(takingPart, game({ phase: { label: "cancelling", nextDeadlineSeconds: null, secondsRemaining: null } }))).toBe(false);
  });

  it("never where no miss is recorded: a seat that is out of the games", () => {
    const takingPart: Participation = { state: "taking-part", game: "none" };
    expect(offered(takingPart, UPCOMING, OUT)).toBe(false);
    expect(offered(takingPart, UPCOMING, REMOVABLE)).toBe(false);
  });
});

describe("what an answer costs", () => {
  // The words of .claude/plans/standing/words-draft.md, "Next-game block, tray, sheet".
  it("says its captions as the draft has them", () => {
    expect(SKIP_CAPTION).toBe("One game off. It counts as a missed game, and you\u2019re back in for the game after.");
    expect(SKIP_SUSPENDS_CAPTION).toBe("Skipping this game suspends your Membership.");
    expect(OPT_OUT_CAPTION).toBe(
      "Every game you miss counts. Miss too many and you\u2019re out of the games, and later your Membership can end. You can opt back in anytime.",
    );
  });

  it("says the opt-out's other captions as the owner gave them", () => {
    expect(OPT_OUT_GAMES).toBe("Opt out of the weekly games");
    expect(OPT_OUT_GAMES_CAPTION).toBe("Every game you miss counts. You can opt back in anytime.");
    expect(OPT_OUT_SUSPENDS_CAPTION).toBe("You\u2019re at risk: missing the next game suspends your Membership. You can opt back in anytime.");
  });

  const captions = (view: ReturnType<typeof render>) =>
    Array.from(view.container.querySelectorAll(".break-caption p")).map((caption) => caption.textContent);
  const shownCaption = (view: ReturnType<typeof render>) => view.container.querySelector(".break-caption .is-on")?.textContent;

  it("says a skip is a missed game, and an opt-out where it leads, while the next miss does not suspend", () => {
    const { view } = opened(REGISTERED, control(), false);
    expect(shownCaption(view)).toBe(SKIP_CAPTION);
    expect(captions(view)).toEqual([SKIP_CAPTION, OPT_OUT_CAPTION]);
  });

  it("warns before a skip or an opt-out that would suspend, in place of their words", () => {
    const { view } = opened(REGISTERED, control(), true);
    expect(shownCaption(view)).toBe(SKIP_SUSPENDS_CAPTION);
    expect(view.container.textContent).not.toContain(SKIP_CAPTION);
    fireEvent.click(radio(view, OPT_OUT_FOR_NOW));
    expect(shownCaption(view)).toBe(OPT_OUT_SUSPENDS_CAPTION);
    expect(view.container.textContent).not.toContain(OPT_OUT_CAPTION);
  });

  it("speaks of the weekly games alone to a player with no Membership to lose", () => {
    const { view, link } = opened(REGISTERED, control(), false, "weekly-games");
    expect(link.textContent).toBe("Opt out of the weekly games");
    expect(captions(view)).toEqual([SKIP_CAPTION, OPT_OUT_GAMES_CAPTION]);
    expect(view.container.textContent).not.toMatch(/Membership/);
  });

  it("picks the line by the stage: the Membership for one who holds or is finishing it, or is suspended, the games for everyone else", () => {
    const kindOf = (state: Parameters<typeof nextGame>[0]) => nextGame(state, toGameRead(UPCOMING), TAKING_PART, now, NEXT_GAME_RULES).optOut;
    for (const of of [read.member(), read.atRisk(), read.finishingRing(), read.finishingRegister(), read.suspended()]) expect(kindOf(stateOf(of, TAKING_PART))).toBe("membership");
    for (const of of [read.fresh(), read.candidate()]) expect(kindOf(stateOf(of, TAKING_PART))).toBe("weekly-games");
    // a removed Membership takes no automatic sign-up to opt out of
    expect(kindOf(stateOf(read.removed(), TAKING_PART))).toBeNull();
  });

  it("draws no row of games and counts none: what a miss does is said without a number", () => {
    const { view } = opened();
    expect(view.queryByTestId("break-games")).toBeNull();
    expect(view.container.querySelector(".break-game, .break-suspended")).toBeNull();
    expect(view.container.textContent).not.toMatch(/Your next|Miss all|\d/);
    fireEvent.click(radio(view, OPT_OUT_FOR_NOW));
    expect(shownCaption(view)).not.toMatch(/\d/);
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
    // not on the running game's list, its sign-up shut: the block shows the next game, and so does the skip
    [
      "the next game the block shows, the running one shut without the player",
      game({ registered: false, registrationEndsSeconds: now - 60, phase: { label: "shuffle", nextDeadlineSeconds: now + HOUR, secondsRemaining: HOUR }, nextGame: NEXT }),
      8,
    ],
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

describe("leaving a game the chain holds the player for, its sign-up open", () => {
  it("says it is final for the game and a miss, with what the miss costs where the standing counts it", () => {
    expect(LEAVE_GAME).toBe("You can\u2019t join this game later, and it counts as a miss.");
    expect(leaveGameCaption({ stage: "member", suspends: false, missesLeft: 2, then: "suspended" })).toBe(
      "You can\u2019t join this game later, and it counts as a miss. You can miss 2 more before your Membership is suspended.",
    );
    expect(leaveGameCaption({ stage: "member", suspends: true })).toBe(
      "You can\u2019t join this game later, and it counts as a miss. Missing this game suspends your Membership.",
    );
    // the miss after this one is the one that suspends
    expect(leaveGameCaption({ stage: "member", suspends: false, missesLeft: 0, then: "suspended" })).toBe(
      "You can\u2019t join this game later, and it counts as a miss. Missing another game then suspends your Membership.",
    );
    // the block knows the miss suspends, the count has no number
    expect(leaveGameCaption(null, true)).toBe(
      "You can\u2019t join this game later, and it counts as a miss. Missing this game suspends your Membership.",
    );
    expect(leaveGameCaption(null)).toBe("You can\u2019t join this game later, and it counts as a miss.");
    // a low score reaches 0 first: the chain takes the seat out of the games, the Membership stands
    expect(leaveGameCaption({ stage: "member", suspends: false, missesLeft: 4, then: "out" })).toBe(
      "You can\u2019t join this game later, and it counts as a miss. You can miss 4 more before you\u2019re out of the games.",
    );
    expect(leaveGameCaption({ stage: "member", suspends: false, missesLeft: 0, then: "out" })).toBe(
      "You can\u2019t join this game later, and it counts as a miss. Missing another game then takes you out of the games.",
    );
    expect(leaveGameCaption({ stage: "member", suspends: false, out: true })).toBe(
      "You can\u2019t join this game later, and it counts as a miss. That miss takes you out of the games.",
    );
    expect(leaveGameCaption({ stage: "candidate", games: 3, gamesAfterMiss: 5 })).toBe(
      "You can\u2019t join this game later, and it counts as a miss. Membership then takes 5 games instead of 3.",
    );
    expect(leaveGameCaption({ stage: "suspended", games: 2, gamesAfterMiss: 4 })).toBe(
      "You can\u2019t join this game later, and it counts as a miss. Getting your Membership back then takes 4 games instead of 2.",
    );
    // the rules unread, or a miss that changes no count: the first sentence alone
    expect(leaveGameCaption(null)).toBe(LEAVE_GAME);
    expect(leaveGameCaption({ stage: "candidate", games: 3, gamesAfterMiss: 3 })).toBe(LEAVE_GAME);
  });

  it("says the failure plainly", () => {
    expect(LEAVE_GAME_FAILED).toBe("We couldn\u2019t take you off this game. You\u2019re still signed up for it.");
  });

  const leavingHarness = (saved: () => Promise<boolean> = async () => true) => {
    const onLeave = vi.fn();
    const participation = control(TAKING_PART, { act: vi.fn(saved) });
    const caption = leaveGameCaption({ stage: "member", suspends: false, missesLeft: 2, then: "suspended" });
    const view = render(createElement(Harness, { game: REGISTERED, control: participation, missSuspends: false, kind: "membership", leaving: { caption, onLeave } }));
    fireEvent.click(view.getByRole("button", { name: OPT_OUT }));
    return { view, onLeave, participation, caption };
  };

  it("puts the leave's words in place of both captions", () => {
    const { view, caption } = leavingHarness();
    const captions = Array.from(view.container.querySelectorAll(".break-caption p")).map((p) => p.textContent);
    expect(captions).toEqual([caption, caption]);
    expect(view.container.textContent).not.toContain(SKIP_CAPTION);
    expect(view.container.textContent).not.toContain(OPT_OUT_CAPTION);
  });

  it("takes the player off the game at a skip, once storage took it and not before", async () => {
    let save!: (saved: boolean) => void;
    const { view, onLeave, participation } = leavingHarness(() => new Promise((resolve) => (save = resolve)));
    fireEvent.click(view.getByRole("button", { name: SKIP_NEXT_GAME }));
    expect(participation.act).toHaveBeenCalledExactlyOnceWith({ skip: 7 });
    await act(async () => {});
    expect(onLeave).not.toHaveBeenCalled();
    await act(async () => save(true));
    expect(onLeave).toHaveBeenCalledOnce();
  });

  it("takes the player off the game at an opt-out, and not before it is confirmed", async () => {
    const { view, onLeave, participation } = leavingHarness();
    fireEvent.click(radio(view, OPT_OUT_FOR_NOW));
    const hold = holdButton(view);
    fireEvent.keyDown(hold, { key: "Enter" });
    fireEvent.click(hold, { detail: 0 });
    expect(onLeave).not.toHaveBeenCalled();
    fireEvent.click(hold, { detail: 0 });
    expect(participation.act).toHaveBeenCalledExactlyOnceWith("opt-out");
    await act(async () => {});
    expect(onLeave).toHaveBeenCalledOnce();
  });

  it("keeps the player on the game when storage did not take the skip or the opt-out", async () => {
    const skip = leavingHarness(async () => false);
    fireEvent.click(skip.view.getByRole("button", { name: SKIP_NEXT_GAME }));
    await act(async () => {});
    expect(skip.participation.act).toHaveBeenCalledOnce();
    expect(skip.onLeave).not.toHaveBeenCalled();
    cleanup();

    const out = leavingHarness(async () => false);
    fireEvent.click(radio(out.view, OPT_OUT_FOR_NOW));
    const hold = holdButton(out.view);
    fireEvent.keyDown(hold, { key: "Enter" });
    fireEvent.click(hold, { detail: 0 });
    fireEvent.click(hold, { detail: 0 });
    await act(async () => {});
    expect(out.participation.act).toHaveBeenCalledExactlyOnceWith("opt-out");
    expect(out.onLeave).not.toHaveBeenCalled();
  });

  it("sends nothing on Keep playing", () => {
    const { view, onLeave, participation } = leavingHarness();
    fireEvent.click(view.getByRole("button", { name: KEEP_PLAYING }));
    expect(participation.act).not.toHaveBeenCalled();
    expect(onLeave).not.toHaveBeenCalled();
  });
});
