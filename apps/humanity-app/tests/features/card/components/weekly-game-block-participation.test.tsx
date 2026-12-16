// @vitest-environment jsdom
// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/** The weekly-game block by where the player stands with the weekly games
 *  (`participation` in `@individuality/shared-records`): Register and
 *  Registered become Opt out for a player who takes part, a player who opted
 *  out keeps Register with a way back in, and one still on the list of a game
 *  says so and offers to take part again. */
import { createElement } from "react";
import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Participation } from "@individuality/shared-records";

vi.mock("@humanity/shared/chain/host-api.ts", () => ({
  navigateTo: vi.fn(() => Promise.resolve({ ok: true, value: undefined })),
}));
vi.mock("@features/card/chain/participation-read.ts", () => ({ readParticipationRecords: vi.fn(), writeParticipationAct: vi.fn() }));

import {
  AUTO_SIGNUP_OFF,
  NOT_SIGNED_UP_AUTOMATICALLY,
  STILL_ON_THE_LIST,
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
const UPCOMING = { kind: "no-game", gameIndex: 6, nextGame: { gameDateSeconds: now + 7 * 24 * HOUR, registrationStartsSeconds: now + 5 * 24 * HOUR } } as CurrentGameResult;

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
    ["a player who opted out while on the list", REGISTERED, { state: "opted-out-held" }, [STILL_ON_THE_LIST], [TAKE_PART_AGAIN], ["Registered", "Opt out"]],
    ["a player who opted out while on the list, as the game plays", PLAYING, { state: "opted-out-held" }, [STILL_ON_THE_LIST], [TAKE_PART_AGAIN], ["Play now", "Opt out"]],
  ])("draws %s", (_case, result, standing, lines, shown, hidden) => {
    const view = block(result, standing && control(standing));
    for (const line of lines) expect(view.container.textContent).toContain(line);
    expect(buttons(view)).toEqual(shown);
    for (const text of hidden) expect(buttons(view)).not.toContain(text);
  });

  it.each<[string, CurrentGameResult, Participation, string, "opt-out" | "take-part"]>([
    ["Opt out", REGISTERED, { state: "taking-part", game: "registered" }, "Opt out", "opt-out"],
    ["Take part again, after an opt-out", OPEN, { state: "opted-out" }, TAKE_PART_AGAIN, "take-part"],
    ["Take part again, still on the list", REGISTERED, { state: "opted-out-held" }, TAKE_PART_AGAIN, "take-part"],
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
