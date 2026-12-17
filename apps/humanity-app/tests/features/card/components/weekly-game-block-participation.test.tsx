// @vitest-environment jsdom
// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/** The weekly-game block by where the player stands with the weekly games
 *  (`participation` in `@individuality/shared-records`): Register and
 *  Registered become Opt out for a player who takes part, a player who opted
 *  out keeps Register with a way back in, and one still on the list of a game
 *  reads only that they opted out, and may take part again. */
import { createElement } from "react";
import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { Participation } from "@individuality/shared-records";

vi.mock("@humanity/shared/chain/host-api.ts", () => ({
  navigateTo: vi.fn(() => Promise.resolve({ ok: true, value: undefined })),
}));
vi.mock("@features/card/chain/participation-read.ts", () => ({ readParticipationRecords: vi.fn(), writeParticipationAct: vi.fn() }));

import {
  AUTO_SIGNUP_OFF,
  CANCEL,
  MISS_TOO_MANY,
  NOT_SIGNED_UP_AUTOMATICALLY,
  OPTED_OUT,
  OPT_OUT_OF_ALL,
  SKIPPING,
  SKIP_NEXT_GAME,
  STOP_PLAYING,
  TAKE_PART_AGAIN,
  TAKING_PART,
  WeeklyGameBlock,
} from "@features/card/components/WeeklyGameBlock.tsx";
import type { CurrentGameResult } from "@features/card/domain/current-game.ts";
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
    registered: false,
    liteSignUp: null,
    ...overrides,
  } as CurrentGameResult;
}

const OPEN = game();
const REGISTERED = game({ registered: true });
const PLAYING = game({ registered: true, gameDateSeconds: now - 30, phase: { label: "reporting", nextDeadlineSeconds: now + 200, secondsRemaining: 200 } as never });
const NEXT = { gameDateSeconds: now + 7 * 24 * HOUR, registrationStartsSeconds: now + 5 * 24 * HOUR };
const UPCOMING = { kind: "no-game", gameIndex: 6, nextGame: NEXT } as CurrentGameResult;
/** Game 7 played, the block showing game 8 in its place. */
const PLAYED = game({ gameDateSeconds: now - HOUR, registrationEndsSeconds: now - 2 * HOUR, phase: { label: "processing", nextDeadlineSeconds: null, secondsRemaining: null }, nextGame: NEXT });

function control(standing: Participation, overrides: Partial<ParticipationControl> = {}): ParticipationControl {
  return { standing, act: vi.fn(), acting: false, error: null, ...overrides };
}

function block(result: CurrentGameResult, participation?: ParticipationControl, extra: Record<string, unknown> = {}) {
  return render(
    createElement(WeeklyGameBlock, {
      game: result,
      pending: false,
      unavailable: false,
      nowSeconds: now,
      onRegister: vi.fn(),
      participation,
      ...extra,
    }),
  );
}

const buttons = (view: ReturnType<typeof render>) => view.queryAllByRole("button").map((button) => button.textContent);

afterEach(cleanup);

describe("WeeklyGameBlock by where the player stands", () => {
  it.each<[string, CurrentGameResult, Participation | undefined, string[], string[], string[]]>([
    ["a new player, while sign-up is open", OPEN, { state: "new" }, [], ["Register"], [TAKING_PART, AUTO_SIGNUP_OFF]],
    ["a player whose standing is not read yet", OPEN, { state: "unknown" }, [], ["Register"], [TAKING_PART, AUTO_SIGNUP_OFF]],
    ["a fixture with no standing", REGISTERED, undefined, [], ["Registered"], [TAKING_PART]],
    ["a player who takes part, while the chat signs them up", OPEN, { state: "taking-part", game: "signing" }, [TAKING_PART], ["Opt out"], ["Register"]],
    ["a player who takes part, on the list", REGISTERED, { state: "taking-part", game: "signed-up-automatically" }, [TAKING_PART], ["Opt out"], ["Registered"]],
    ["a player who takes part, before sign-up opens", UPCOMING, { state: "taking-part", game: "none" }, [TAKING_PART], ["Opt out"], []],
    ["a player who takes part, whose automatic sign-up gave up", OPEN, { state: "taking-part", game: "gave-up" }, [NOT_SIGNED_UP_AUTOMATICALLY, TAKING_PART], ["Register", "Opt out"], []],
    ["a player who opted out", OPEN, { state: "opted-out" }, [AUTO_SIGNUP_OFF], ["Register", TAKE_PART_AGAIN], [TAKING_PART]],
    ["a player who opted out, before sign-up opens", UPCOMING, { state: "opted-out" }, [AUTO_SIGNUP_OFF], [TAKE_PART_AGAIN], []],
    ["a player who opted out while on the list", REGISTERED, { state: "opted-out-held" }, [OPTED_OUT], [TAKE_PART_AGAIN], ["Registered", "Opt out"]],
    ["a player who opted out while on the list, as the game plays", PLAYING, { state: "opted-out-held" }, [OPTED_OUT], [TAKE_PART_AGAIN], ["Play now", "Opt out"]],
    ["a player who skips the next game", OPEN, { state: "skipping" }, [SKIPPING], ["Register", TAKE_PART_AGAIN], [TAKING_PART, AUTO_SIGNUP_OFF]],
    ["a player who skips the next game, before sign-up opens", UPCOMING, { state: "skipping" }, [SKIPPING], [TAKE_PART_AGAIN], []],
    ["a player who skips the next game while on the list", REGISTERED, { state: "skipping-held" }, [SKIPPING], [TAKE_PART_AGAIN], ["Registered", "Opt out"]],
    ["a player who skips the next game while on the list, as the game plays", PLAYING, { state: "skipping-held" }, [SKIPPING], [TAKE_PART_AGAIN], ["Play now", "Opt out"]],
  ])("draws %s", (_case, result, standing, lines, shown, hidden) => {
    const view = block(result, standing && control(standing));
    for (const line of lines) expect(view.container.textContent).toContain(line);
    expect(buttons(view)).toEqual(shown);
    for (const text of hidden) expect(buttons(view)).not.toContain(text);
  });

  it.each<[string, CurrentGameResult, Participation, string, "opt-out" | "take-part"]>([
    ["Take part again, after an opt-out", OPEN, { state: "opted-out" }, TAKE_PART_AGAIN, "take-part"],
    ["Take part again, still on the list", REGISTERED, { state: "opted-out-held" }, TAKE_PART_AGAIN, "take-part"],
    ["Take part again, while skipping", OPEN, { state: "skipping" }, TAKE_PART_AGAIN, "take-part"],
    ["Take part again, skipping while on the list", REGISTERED, { state: "skipping-held" }, TAKE_PART_AGAIN, "take-part"],
  ])("records %s, and signs nothing", (_case, result, standing, label, act) => {
    const participation = control(standing);
    const onRegister = vi.fn();
    const view = block(result, participation, { onRegister });
    fireEvent.click(view.getByRole("button", { name: label }));
    expect(participation.act).toHaveBeenCalledExactlyOnceWith(act);
    expect(onRegister).not.toHaveBeenCalled();
  });

  it("holds the button while the choice is saved", () => {
    const view = block(REGISTERED, control({ state: "taking-part", game: "registered" }, { acting: true }));
    expect(view.getByRole("button", { name: "Opt out" })).toHaveProperty("disabled", true);
  });

  it("says a choice that was not saved under it, and keeps showing the one it has", () => {
    const view = block(REGISTERED, control({ state: "taking-part", game: "registered" }, { error: PARTICIPATION_SAVE_FAILED }));
    expect(view.container.textContent).toContain(PARTICIPATION_SAVE_FAILED);
    expect(view.container.textContent).toContain(TAKING_PART);
    expect(view.getByRole("button", { name: "Opt out" })).toHaveProperty("disabled", false);
  });

  it("brings itself into view once when the chat card's Opt out asked for it", () => {
    const scrollIntoView = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoView;
    const onBroughtIntoView = vi.fn();
    block(REGISTERED, control({ state: "taking-part", game: "registered" }), { bringIntoView: true, onBroughtIntoView });
    expect(scrollIntoView).toHaveBeenCalledOnce();
    expect(onBroughtIntoView).toHaveBeenCalledOnce();
    cleanup();
    block(REGISTERED, control({ state: "taking-part", game: "registered" }), { onBroughtIntoView });
    expect(scrollIntoView).toHaveBeenCalledOnce();
  });
});

describe("Opt out asks first", () => {
  beforeAll(() => {
    // jsdom has no modal dialogs; model the open flag the browser would set.
    HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
      this.setAttribute("open", "");
    };
    HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
      this.removeAttribute("open");
    };
  });

  /** The block of a player who takes part, with Opt out tapped. */
  function asked(result: CurrentGameResult = REGISTERED) {
    const participation = control({ state: "taking-part", game: "registered" });
    const onRegister = vi.fn();
    const view = block(result, participation, { onRegister });
    expect(view.queryByRole("dialog")).toBeNull();
    fireEvent.click(view.getByRole("button", { name: "Opt out" }));
    return { participation, onRegister, view };
  }

  it("says what missing games costs, and offers to skip the next game, opt out of all of them, or cancel", () => {
    const { participation, view } = asked();
    const dialog = view.getByRole("dialog", { name: STOP_PLAYING });
    expect(dialog.textContent).toContain(MISS_TOO_MANY);
    expect(view.getAllByRole("button").filter((button) => dialog.contains(button)).map((button) => button.textContent)).toEqual([SKIP_NEXT_GAME, OPT_OUT_OF_ALL, CANCEL]);
    expect(participation.act).not.toHaveBeenCalled();
  });

  it("changes nothing on Cancel", () => {
    const { participation, view } = asked();
    fireEvent.click(view.getByRole("button", { name: CANCEL }));
    expect(view.queryByRole("dialog")).toBeNull();
    expect(participation.act).not.toHaveBeenCalled();
    expect(view.container.textContent).toContain(TAKING_PART);
  });

  it.each<[string, CurrentGameResult, number]>([
    ["the game the chain runs, while its play is ahead", REGISTERED, 7],
    ["the game after it, once it is played", PLAYED, 8],
    ["the game after the last, while the chain runs none", UPCOMING, 7],
  ])("records a skip of %s, and signs nothing", (_case, result, index) => {
    const { participation, onRegister, view } = asked(result);
    fireEvent.click(view.getByRole("button", { name: SKIP_NEXT_GAME }));
    expect(participation.act).toHaveBeenCalledExactlyOnceWith({ skip: index });
    expect(view.queryByRole("dialog")).toBeNull();
    expect(onRegister).not.toHaveBeenCalled();
  });

  it("records an opt-out of all games, and signs nothing", () => {
    const { participation, onRegister, view } = asked();
    fireEvent.click(view.getByRole("button", { name: OPT_OUT_OF_ALL }));
    expect(participation.act).toHaveBeenCalledExactlyOnceWith("opt-out");
    expect(view.queryByRole("dialog")).toBeNull();
    expect(onRegister).not.toHaveBeenCalled();
  });
});
