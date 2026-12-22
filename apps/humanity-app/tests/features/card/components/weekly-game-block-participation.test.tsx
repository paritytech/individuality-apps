// @vitest-environment jsdom
// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/** The weekly-game block by the player's choice on the weekly games
 *  (`participation` in `@individuality/shared-records`), decided by
 *  `nextGame` of `@individuality/standing` as the home hands it in, and
 *  drawn as the chat's card
 *  draws it: a player who takes part reads You're going from the start, and
 *  I'll be there is only for one who never signed up, or whose sign-up the
 *  chat gave up on; no opt-out in the block (the home draws it beneath,
 *  `take-a-break.test.tsx`); a player who opted out sees the face of one who
 *  never signed up, with I'll join again; one who skips reads so, with Play
 *  after all, before and during sign-up and while still on the list of a
 *  game. No line says how the player got on a game. */
import { createElement } from "react";
import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Participation } from "@individuality/shared-records";
import { nextGame } from "@individuality/standing";

vi.mock("@humanity/shared/chain/host-api.ts", () => ({
  navigateTo: vi.fn(() => Promise.resolve({ ok: true, value: undefined })),
}));
vi.mock("@features/card/chain/participation-read.ts", () => ({ readParticipationRecords: vi.fn(), writeParticipationAct: vi.fn() }));

import { WeeklyGameBlock } from "@features/card/components/WeeklyGameBlock.tsx";
import {
  GOING,
  ILL_BE_THERE,
  ILL_JOIN_AGAIN,
  LIVE_NOW,
  PLAY_AFTER_ALL,
  SKIPPING,
  START_PLAYING,
} from "@features/card/domain/weekly-game-words.ts";
import { OPT_OUT } from "@features/card/domain/take-a-break.ts";
import type { CurrentGameResult } from "@features/card/domain/current-game.ts";
import { NEXT_GAME_RULES, playersOf, toGameRead } from "@features/card/domain/weekly-game-view.ts";
import { PARTICIPATION_SAVE_FAILED, type ParticipationControl } from "@features/card/hooks/use-participation.ts";

import { NO_CHOICE, PLAYERS, read, REGISTERED as ON_THE_LIST, stateOf } from "../../../support/card-states.ts";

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

function control(standing: Participation, overrides: Partial<ParticipationControl> = {}): ParticipationControl {
  return { standing, act: vi.fn(async () => true), acting: false, error: null, ...overrides };
}

/**
 * The block of a seated member for a game, decided as the home decides it:
 * the standing derived with the choice (none on record for a fixture with no
 * control), then `nextGame` over it.
 */
function block(result: CurrentGameResult, participation?: ParticipationControl, extra: Record<string, unknown> = {}) {
  const choice = participation?.standing ?? NO_CHOICE;
  const seat = result.kind === "game" && result.registered === true ? ON_THE_LIST : PLAYERS;
  const decided = nextGame(stateOf(read.member({ seat }), choice), toGameRead(result), choice, now, NEXT_GAME_RULES);
  return render(
    createElement(WeeklyGameBlock, {
      block: decided,
      players: playersOf(result, decided),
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
    ["a new player, while sign-up is open", OPEN, { state: "new" }, [], [ILL_BE_THERE], [OPT_OUT, ILL_JOIN_AGAIN]],
    // No choice on record: a seated one takes part already (the participation's `seated`), so I'll join again is never theirs.
    ["a player with no choice on record, before sign-up opens", UPCOMING, { state: "new" }, [], [], [ILL_JOIN_AGAIN, ILL_BE_THERE, OPT_OUT]],
    ["a player whose choice is not read yet", OPEN, { state: "unknown" }, [], [], [ILL_BE_THERE, OPT_OUT, ILL_JOIN_AGAIN]],
    ["a fixture with no standing, on the game", REGISTERED, undefined, [GOING], [], [OPT_OUT]],
    ["a player who takes part, before the chat signs them up", OPEN, { state: "taking-part", game: "signing" }, [GOING], [], [ILL_BE_THERE, OPT_OUT]],
    ["a player who takes part, with no sign-up started yet", OPEN, { state: "taking-part", game: "none" }, [GOING], [], [ILL_BE_THERE]],
    ["a player who takes part, on the list", REGISTERED, { state: "taking-part", game: "signed-up-automatically" }, [GOING], [], [ILL_BE_THERE, OPT_OUT]],
    ["a player who takes part, before sign-up opens", UPCOMING, { state: "taking-part", game: "none" }, [GOING], [], [ILL_BE_THERE, OPT_OUT]],
    ["a player who takes part, whose game the chat gave up on", OPEN, { state: "taking-part", game: "gave-up" }, [], [ILL_BE_THERE], [OPT_OUT]],
    ["a player who takes part, as the game plays", PLAYING, { state: "taking-part", game: "registered" }, [LIVE_NOW], [START_PLAYING], [OPT_OUT]],
    ["a player who opted out", OPEN, { state: "opted-out" }, [], [ILL_JOIN_AGAIN], [ILL_BE_THERE, OPT_OUT]],
    ["a player who opted out, before sign-up opens", UPCOMING, { state: "opted-out" }, [], [ILL_JOIN_AGAIN], [ILL_BE_THERE]],
    ["a player who opted out while on the list", REGISTERED, { state: "opted-out-held" }, [], [ILL_JOIN_AGAIN], [OPT_OUT]],
    // once the game is live, a player still on its list may play it after all, with one tap
    ["a player who opted out while on the list, as the game plays", PLAYING, { state: "opted-out-held" }, [LIVE_NOW], [START_PLAYING], [ILL_JOIN_AGAIN, OPT_OUT]],
    ["a player who skips the next game", OPEN, { state: "skipping" }, [SKIPPING], [PLAY_AFTER_ALL], [ILL_BE_THERE, OPT_OUT, ILL_JOIN_AGAIN]],
    ["a player who skips the next game, before sign-up opens", UPCOMING, { state: "skipping" }, [SKIPPING], [PLAY_AFTER_ALL], [ILL_BE_THERE]],
    ["a player who skips the next game while on the list", REGISTERED, { state: "skipping-held" }, [SKIPPING], [PLAY_AFTER_ALL], [OPT_OUT]],
    ["a player who skips the next game while on the list, as the game plays", PLAYING, { state: "skipping-held" }, [LIVE_NOW], [START_PLAYING], [PLAY_AFTER_ALL, OPT_OUT]],
  ])("draws %s", (_case, result, standing, lines, shown, hidden) => {
    const view = block(result, standing && control(standing));
    for (const line of lines) expect(view.container.textContent).toContain(line);
    expect(buttons(view)).toEqual(shown);
    for (const text of hidden) expect(buttons(view)).not.toContain(text);
    // a player who opted out or skips is not going, and nobody reads an opt-out on the block
    if (!lines.includes(GOING)) expect(view.container.textContent).not.toContain(GOING);
    expect(view.container.textContent).not.toMatch(/opted out|Opt back in/i);
    // the player's words only, never how the chat or the chain gets them on a game
    expect(view.container.textContent).not.toMatch(/automatic|registration|sign-up|signed up|the list/i);
  });

  it.each<[string, CurrentGameResult, Participation]>([
    ["one the chat signed the player up for", REGISTERED, { state: "taking-part", game: "signed-up-automatically" }],
    ["one the player signed up for", REGISTERED, { state: "taking-part", game: "registered" }],
  ])("draws a game the same for %s", (_case, result, standing) => {
    const view = block(result, control(standing));
    const drawn = view.container.innerHTML;
    cleanup();
    expect(block(result, control({ state: "taking-part", game: "registered" })).container.innerHTML).toBe(drawn);
  });

  it("signs up from I'll be there for a player whose sign-up the chat gave up on", () => {
    const participation = control({ state: "taking-part", game: "gave-up" });
    const onRegister = vi.fn();
    const view = block(OPEN, participation, { onRegister });
    fireEvent.click(view.getByRole("button", { name: ILL_BE_THERE }));
    expect(onRegister).toHaveBeenCalledOnce();
    expect(participation.act).not.toHaveBeenCalled();
  });

  it("draws a player who opted out as one who never signed up, but for the button's words and what it does", () => {
    const optedOut = block(OPEN, control({ state: "opted-out" })).container.innerHTML;
    cleanup();
    const never = block(OPEN, control({ state: "new" })).container.innerHTML;
    expect(optedOut.replace(ILL_JOIN_AGAIN.replace(/'/g, "’"), "").replace(/ data-hint="register"/, "")).toBe(
      never.replace(ILL_BE_THERE.replace(/'/g, "’"), "").replace(/ data-hint="register"/, ""),
    );
  });

  it("draws no opt-out inside the block: it is the home's line beneath it", () => {
    const view = block(REGISTERED, control({ state: "taking-part", game: "registered" }));
    expect(view.container.textContent).not.toContain(OPT_OUT);
    expect(view.container.querySelector(".opt-out-link")).toBeNull();
  });

  it.each<[string, CurrentGameResult, Participation, string, "opt-out" | "take-part"]>([
    ["I'll join again, after an opt-out", OPEN, { state: "opted-out" }, ILL_JOIN_AGAIN, "take-part"],
    ["I'll join again, still on the list", REGISTERED, { state: "opted-out-held" }, ILL_JOIN_AGAIN, "take-part"],
    ["Play after all, while skipping", OPEN, { state: "skipping" }, PLAY_AFTER_ALL, "take-part"],
    ["Play after all, skipping while on the list", REGISTERED, { state: "skipping-held" }, PLAY_AFTER_ALL, "take-part"],
  ])("records %s, and signs nothing", (_case, result, standing, label, act) => {
    const participation = control(standing);
    const onRegister = vi.fn();
    const view = block(result, participation, { onRegister });
    fireEvent.click(view.getByRole("button", { name: label }));
    expect(participation.act).toHaveBeenCalledExactlyOnceWith(act);
    expect(onRegister).not.toHaveBeenCalled();
  });

  it.each<[string, Participation, boolean]>([
    ["opted out", { state: "opted-out-held" }, true],
    ["skipping", { state: "skipping-held" }, true],
    ["taking part", { state: "taking-part", game: "registered" }, false],
  ])("records taking part again when a player %s while on the list starts playing the live game", (_case, standing, records) => {
    const participation = control(standing);
    const onOpenGame = vi.fn();
    const view = block(PLAYING, participation, { onOpenGame });
    fireEvent.click(view.getByRole("button", { name: `${START_PLAYING}, open the game` }));
    expect(onOpenGame).toHaveBeenCalledOnce();
    if (records) expect(participation.act).toHaveBeenCalledExactlyOnceWith("take-part");
    else expect(participation.act).not.toHaveBeenCalled();
  });

  it("holds the way back while the choice is saved, and says a choice that was not saved under it", () => {
    expect(block(OPEN, control({ state: "skipping" }, { acting: true })).getByRole("button", { name: PLAY_AFTER_ALL })).toHaveProperty("disabled", true);
    cleanup();
    const view = block(OPEN, control({ state: "opted-out" }, { error: PARTICIPATION_SAVE_FAILED }));
    expect(view.container.textContent).toContain(PARTICIPATION_SAVE_FAILED);
    expect(view.getByRole("button", { name: ILL_JOIN_AGAIN })).toHaveProperty("disabled", false);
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
