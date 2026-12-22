// @vitest-environment jsdom
// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/** The home's quiet line under the next game, outside the block: shown for a
 *  player who takes part or skips a game, and for no one else; its panel
 *  says what an answer costs, warning before a skip that would suspend, and
 *  the home makes room for it while it is open. */
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Participation } from "@individuality/shared-records";

// Motion reads the frame clock when it loads, so the fake one goes in first.
vi.hoisted(() => {
  vi.useFakeTimers({ toFake: ["requestAnimationFrame", "cancelAnimationFrame", "performance"] });
});

import { MemberHomeScreen } from "@features/card/components/MemberHomeScreen.tsx";
import type { HumanityCardState } from "@humanity/shared/card/humanity-card-state.ts";
import type { CurrentGameResult } from "@features/card/domain/current-game.ts";
import { LEAVE_GAME_OWED, LEAVE_GAME_RETRY, OPT_OUT, OPT_OUT_CAPTION, SKIP_CAPTION, SKIP_SUSPENDS_CAPTION } from "@features/card/domain/take-a-break.ts";
import type { LeaveGameControl } from "@features/card/hooks/use-leave-game.ts";
import type { ParticipationControl } from "@features/card/hooks/use-participation.ts";
import { useDebugStore } from "@features/debug/debug-store.ts";
import { TAKE_PART_AGAIN } from "@features/card/components/AtRiskSheet.tsx";
import { SKIP_NEXT_GAME } from "@features/card/domain/take-a-break.ts";

vi.mock("@features/card/hooks/use-register-for-game.ts", () => ({
  useRegisterForGame: () => ({ register: () => undefined, registering: false, registeringLabel: null, error: null }),
}));
vi.mock("qrcode", () => ({ toDataURL: () => Promise.resolve("data:image/png;base64,QR") }));

import { OUT, REGISTERED, read, stateOf, type ReadOverrides } from "../../../support/card-states.ts";

/** On the list of the game the chain runs, as `GAME` has them. */
const ON_THE_LIST: ReadOverrides = { seat: REGISTERED };

const NOW = Math.floor(Date.now() / 1000);
const GAME: CurrentGameResult = {
  kind: "game",
  gameIndex: 7,
  gameDateSeconds: NOW + 7 * 86_400,
  registrationEndsSeconds: NOW + 3 * 3_600,
  playEndsSeconds: NOW + 7 * 86_400 + 300,
  airdropsScheduled: 1,
  phase: { label: "registration", nextDeadlineSeconds: NOW + 3 * 3_600, secondsRemaining: 3 * 3_600 },
  registered: true,
  liteSignUp: null,
};

beforeEach(() => {
  useDebugStore.setState({ cardHidden: true });
  vi.stubGlobal(
    "matchMedia",
    vi.fn(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })),
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/** The home of a seated member (at risk when asked), their standing derived with the choice as the page derives it. */
function home(standing: Participation, options: { atRisk?: boolean; seat?: ReadOverrides; leave?: LeaveGameControl } = {}) {
  const participation: ParticipationControl = { standing, act: vi.fn(async () => true), acting: false, error: null };
  const chain = options.atRisk === true ? read.atRisk(options.seat ?? ON_THE_LIST) : read.member(options.seat ?? ON_THE_LIST);
  const state: HumanityCardState = stateOf(chain, standing);
  const view = render(
    <MemberHomeScreen
      state={state}
      accountAddress="5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY"
      game={GAME}
      gamePending={false}
      gameUnavailable={false}
      onOpenPrize={() => undefined}
      dailyPrizeAvailable
      participation={participation}
      leave={options.leave}
    />,
  );
  return { view, participation };
}

describe("the quiet line under the next game", () => {
  it.each<[string, Participation, boolean]>([
    ["takes part", { state: "taking-part", game: "registered" }, true],
    ["skips the next game", { state: "skipping" }, true],
    ["skips the next game while on its list", { state: "skipping-held" }, true],
    ["opted out", { state: "opted-out" }, false],
    ["opted out while on the list", { state: "opted-out-held" }, false],
    ["is new", { state: "new" }, false],
    ["is not read yet", { state: "unknown" }, false],
  ])("for a player who %s: %s", (_case, standing, shown) => {
    const { view } = home(standing);
    expect(view.queryByRole("button", { name: OPT_OUT }) != null).toBe(shown);
  });

  it("sits beneath the block, centred, outside it", () => {
    const { view } = home({ state: "taking-part", game: "registered" });
    const link = view.getByRole("button", { name: OPT_OUT });
    expect(link.closest("section.game-block")).toBeNull();
    const row = link.closest(".take-break");
    expect(row?.previousElementSibling?.matches("section.game-block")).toBe(true);
  });

  it("turns the block itself into the question, and back, with no second block under it", () => {
    const { view } = home({ state: "taking-part", game: "registered" });
    const block = view.container.querySelector("section.game-block");
    const panel = view.container.querySelector(".break-panel");
    expect(panel?.closest("section.game-block")).toBe(block);
    const [gameFace, panelFace] = Array.from(block?.querySelectorAll(".tray-face") ?? []);
    expect(gameFace.hasAttribute("inert")).toBe(false);
    expect(panelFace.hasAttribute("inert")).toBe(true);
    fireEvent.click(view.getByRole("button", { name: OPT_OUT }));
    expect(gameFace.hasAttribute("inert")).toBe(true);
    expect(panelFace.hasAttribute("inert")).toBe(false);
    expect(view.container.querySelector(".break-panel.card-block")).toBeNull();
    fireEvent.click(view.getByRole("button", { name: "Keep playing" }));
    expect(gameFace.hasAttribute("inert")).toBe(false);
    expect(panelFace.hasAttribute("inert")).toBe(true);
  });

  it("makes room while its panel is open, and takes the blocks below it out of reach", async () => {
    const { view } = home({ state: "taking-part", game: "registered" });
    const column = view.getByTestId("humanity-home");
    const tile = view.getByRole("button", { name: /Win a dollar today/ });
    expect(column.classList.contains("is-asking")).toBe(false);
    fireEvent.click(view.getByRole("button", { name: OPT_OUT }));
    await act(async () => {
      vi.advanceTimersByTime(500);
    });
    expect(column.classList.contains("is-asking")).toBe(true);
    expect(tile.hasAttribute("inert")).toBe(true);
    fireEvent.click(view.getByRole("button", { name: "Keep playing" }));
    await act(async () => {
      vi.advanceTimersByTime(500);
    });
    expect(column.classList.contains("is-asking")).toBe(false);
    expect(tile.hasAttribute("inert")).toBe(false);
  });

  const shownCaption = (view: ReturnType<typeof render>) => view.container.querySelector(".break-caption .is-on")?.textContent;

  it("says a skip is a missed game, and an opt-out what missing leads to, without a number", () => {
    const { view } = home({ state: "taking-part", game: "registered" });
    fireEvent.click(view.getByRole("button", { name: OPT_OUT }));
    expect(shownCaption(view)).toBe(SKIP_CAPTION);
    fireEvent.click(view.getByRole("radio", { name: /Opt out for now/ }));
    expect(shownCaption(view)).toBe(OPT_OUT_CAPTION);
    expect(view.queryByTestId("break-games")).toBeNull();
    expect(view.container.querySelector(".break-panel")?.textContent).not.toMatch(/Your next|Miss all|stays as it is|\d/);
  });

  it("warns a member at risk before a skip: this one missed game suspends", () => {
    const { view } = home({ state: "taking-part", game: "registered" }, { atRisk: true });
    fireEvent.click(view.getByRole("button", { name: OPT_OUT }));
    expect(shownCaption(view)).toBe(SKIP_SUSPENDS_CAPTION);
    expect(SKIP_SUSPENDS_CAPTION).toBe("Skipping this game suspends your Membership.");
  });

  it("offers no line where no miss is recorded: a member who is out of the games", () => {
    const { view } = home({ state: "taking-part", game: "none" }, { seat: { row: { score: 0 }, seat: OUT, seatPath: "free" } });
    expect(view.queryByRole("button", { name: OPT_OUT })).toBeNull();
  });
});

describe("a game the player sits out while the chain still holds them for it", () => {
  it("takes them off it at a tap of the line under the block", () => {
    const leave: LeaveGameControl = { leave: vi.fn(), leaving: false, error: null, gameIndex: null, left: false };
    const { view } = home({ state: "skipping-held" }, { leave });
    expect(view.container.querySelector("section.game-block")?.textContent).toContain(LEAVE_GAME_OWED);
    fireEvent.click(view.getByRole("button", { name: LEAVE_GAME_RETRY }));
    expect(leave.leave).toHaveBeenCalledExactlyOnceWith(7);
  });
});

describe("a member at risk who skips after the panel warned them", () => {
  it("is not asked again by the sheet right after the skip is saved", async () => {
    const open = { ...GAME, registered: false } as CurrentGameResult;
    const element = (standing: Participation, participation: ParticipationControl) => (
      <MemberHomeScreen
        state={stateOf(read.atRisk(ON_THE_LIST), standing)}
        accountAddress="5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY"
        game={open}
        gamePending={false}
        gameUnavailable={false}
        onOpenPrize={() => undefined}
        dailyPrizeAvailable
        participation={participation}
        atRiskSheet={{ enabled: true, persist: false }}
      />
    );
    const taking: Participation = { state: "taking-part", game: "none" };
    const participation: ParticipationControl = { standing: taking, act: vi.fn(async () => true), acting: false, error: null };
    const view = render(element(taking, participation));
    fireEvent.click(view.getByRole("button", { name: OPT_OUT }));
    fireEvent.click(view.getByRole("button", { name: SKIP_NEXT_GAME }));
    await act(async () => {});
    expect(participation.act).toHaveBeenCalledExactlyOnceWith({ skip: 7 });
    // the skip read back: a sit-out the sheet would otherwise ask about
    const skipping: Participation = { state: "skipping" };
    view.rerender(element(skipping, { ...participation, standing: skipping }));
    expect(view.queryByRole("button", { name: TAKE_PART_AGAIN })).toBeNull();
    // and without the panel's answer, the sheet asks
    cleanup();
    const fresh = render(element(skipping, { ...participation, standing: skipping }));
    expect(fresh.queryByRole("button", { name: TAKE_PART_AGAIN })).not.toBeNull();
  });
});
