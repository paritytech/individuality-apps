// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/** The block is the chat's next-game card: for a game ahead, Next game and
 * its number, the calendar leaf, where the player stands and how many are in,
 * and one button; for a game that is over or shut, a label over a line.
 * I'll be there signs up here (`onRegister`), Start playing hands off to
 * DIM2, which owns the game, and the faces with nothing to do take no tap. */
import { describe, expect, it, vi, beforeEach } from "vitest";

import { createElement, isValidElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { nextGame } from "@individuality/standing";

import { WeeklyGameBlock, type WeeklyGameBlockProps } from "@features/card/components/WeeklyGameBlock.tsx";
import { NEXT_GAME_RULES, playersOf, toGameRead } from "@features/card/domain/weekly-game-view.ts";
import { navigateTo } from "@humanity/shared/chain/host-api.ts";
import type { CurrentGameResult } from "@features/card/domain/current-game.ts";
import { envConfig } from "@humanity/shared/config/env.ts";
import { dim2Url, resolveNetwork } from "@humanity/shared/chain/networks.ts";
import { formatCardLeaf } from "@features/card/domain/game-schedule.ts";
import * as words from "@features/card/domain/weekly-game-words.ts";

import { NO_CHOICE, state } from "../../../support/card-states.ts";

vi.mock("@humanity/shared/chain/host-api.ts", () => ({
  navigateTo: vi.fn(() => Promise.resolve({ ok: true, value: undefined })),
}));
const navigate = vi.mocked(navigateTo);

/** The handoff target is the configured network's game deploy, never a literal
 *  URL: previewnet and paseo-next-v2 carry different TLDs. */
const DIM2_URL = dim2Url(resolveNetwork(envConfig.chain.network));

/** Depth-first search for the first `<button>` in a rendered element tree. */
function findButton(node: ReactNode): {
  disabled?: boolean;
  onClick?: () => void;
} | null {
  if (Array.isArray(node)) {
    for (const child of node) {
      const hit = findButton(child);
      if (hit !== null) return hit;
    }
    return null;
  }
  if (!isValidElement(node)) return null;
  const props = node.props as {
    children?: ReactNode;
    disabled?: boolean;
    onClick?: () => void;
  };
  if (node.type === "button") return props;
  return findButton(props.children ?? null);
}

const now = 1_800_000_000;
const DAY = 86_400;
const HOUR = 3_600;
const MINUTE = 60;

/** A registration-phase game a week out with registration closing in 3h. */
function game(overrides: Partial<CurrentGameResult> = {}): CurrentGameResult {
  return {
    kind: "game",
    gameIndex: 7,
    gameDateSeconds: now + 7 * DAY,
    registrationEndsSeconds: now + 3 * HOUR,
    playEndsSeconds: now + 3 * HOUR + 300,
    airdropsScheduled: 1,
    phase: {
      label: "registration",
      nextDeadlineSeconds: now + 3 * HOUR,
      secondsRemaining: 3 * HOUR,
    },
    registered: false,
    liteSignUp: null,
    ...overrides,
  } as CurrentGameResult;
}

/**
 * The block's props for a game, decided as the home decides them: for a
 * person with no seat and no choice on record, the new player the block
 * draws when nothing says otherwise. Null is a game that is unread.
 */
function blockProps(result: CurrentGameResult | null, nowSeconds = now, registering = false): WeeklyGameBlockProps {
  const block = nextGame(state.devicehood(), toGameRead(result, registering), NO_CHOICE, nowSeconds, NEXT_GAME_RULES);
  return { block, players: playersOf(result, block), nowSeconds };
}

function render(
  result: CurrentGameResult,
  registering = false,
  registerError: string | null = null,
  nowSeconds = now,
): string {
  return renderToStaticMarkup(
    createElement(WeeklyGameBlock, { ...blockProps(result, nowSeconds, registering), registerError }),
  );
}

function clickFirstButton(
  result: CurrentGameResult,
  nowSeconds = now,
  onRegister?: () => void,
  registering = false,
): void {
  const button = findButton(WeeklyGameBlock({ ...blockProps(result, nowSeconds, registering), onRegister }));
  button?.onClick?.();
}

/** A line as React writes it into markup, which escapes a straight apostrophe. */
const apos = (line: string) => line.replace(/'/g, "&#x27;");

beforeEach(() => {
  navigate.mockClear();
  navigate.mockResolvedValue({ ok: true, value: undefined } as never);
});

describe("WeeklyGameBlock faces", () => {
  const join = now + 4 * MINUTE;
  const soon = (registered: boolean) =>
    game({ registered, gameDateSeconds: join + MINUTE, registrationEndsSeconds: now - 1, playEndsSeconds: join + 30 * MINUTE });
  /** The text of every element with a class, in order. */
  const textsOf = (html: string, className: string) =>
    [...html.matchAll(new RegExp(`class="${className}"[^>]*>([^<]*)<`, "g"))].map((match) => match[1]);
  const buttonsOf = (html: string) => (html.match(/<button[^>]*>[^<]*<\/button>/g) ?? []).map((b) => b.replace(/<[^>]+>/g, ""));

  it("draws a game ahead as the chat card: Next game and its number, the leaf, the foot and one button", () => {
    const html = render(game({ players: 558 } as Partial<CurrentGameResult>));
    const leaf = formatCardLeaf(now + 7 * DAY);
    expect(textsOf(html, "game-kick")).toEqual([words.NEXT_GAME]);
    expect(textsOf(html, "game-number")).toEqual(["#7"]);
    expect(html).toContain(`<span>${leaf.month}</span><span>${leaf.year}</span>`);
    expect(textsOf(html, "game-leaf-cap")).toEqual([leaf.weekday, words.STARTS_AT]);
    expect(textsOf(html, "game-leaf-big")).toEqual([leaf.day, leaf.time]);
    expect(html).toContain('<span class="sr-only">558</span>');
    expect(html).toContain(`<span>${words.PLAYERS_GOING}</span>`);
    expect(buttonsOf(html)).toEqual([apos(words.ILL_BE_THERE)]);
    // no countdown, and none of the old words
    expect(html).not.toMatch(/Register|Your first game|Play now|Left to join|See you soon/);
  });

  it("says where a player who is in stands, with its bare mark, and nothing to tap", () => {
    const html = render(game({ registered: true }));
    expect(html).toMatch(/<span class="game-status"><svg class="game-mark is-check"[^>]*aria-hidden="true">/);
    expect(html).toContain(`<span>${apos(words.GOING)}</span>`);
    expect(buttonsOf(html)).toEqual([]);
  });

  it("has no countdown: the last minutes read as before them, then Live now with its dot and Start playing", () => {
    expect(render(soon(true), false, null, now)).toContain(apos(words.GOING));
    expect(render(soon(true), false, null, now)).not.toContain("Left to join");
    expect(render(soon(true), false, null, now)).not.toContain("<button");
    const live = render({ ...soon(true), players: 599 } as CurrentGameResult, false, null, join);
    expect(live).toMatch(/<span class="game-mark live-dot" aria-hidden="true"><\/span><span>Live now<\/span>/);
    expect(live).toContain(`<span>${words.PLAYERS_PLAYING}</span>`);
    expect(buttonsOf(live)).toEqual([words.START_PLAYING]);
  });

  it("puts how many are in first and where the player stands last, so the count is at the left and the standing at the right", () => {
    const html = render({ ...game({ registered: true }), players: 558 } as CurrentGameResult);
    const foot = html.slice(html.indexOf('class="game-foot"'));
    expect(foot.indexOf('class="game-players"')).toBeGreaterThan(-1);
    expect(foot.indexOf('class="game-players"')).toBeLessThan(foot.indexOf('class="game-status"'));
  });

  it("keeps the place of a count it does not know beside where the player stands, the foot one height", () => {
    const html = render(game({ registered: true }));
    expect(html).toContain('<span class="game-players" data-empty=""></span>');
    expect(html).toContain(words.GOING);
    expect(html).not.toContain("sr-only");
  });

  it("leaves out a foot with neither a count nor where the player stands, which would read as loading", () => {
    const html = render(game());
    expect(html).not.toContain("game-foot");
    expect(html).toContain("game-leaf");
  });

  it("draws before sign-up opens the game after the last, numbered on from it, with no button", () => {
    const upcoming = render({ kind: "no-game", gameIndex: 6, nextGame: { gameDateSeconds: now + DAY, registrationStartsSeconds: now + HOUR } } as CurrentGameResult);
    expect(textsOf(upcoming, "game-number")).toEqual(["#7"]);
    expect(upcoming).not.toContain("<button");
    expect(upcoming).not.toContain("Opening soon");
  });

  it("never says Registration closed: a sign-up that shut gives way to the game after it", () => {
    const after = render({ ...soon(false), nextGame: { gameDateSeconds: now + DAY, registrationStartsSeconds: now + HOUR } } as CurrentGameResult);
    expect(after).toContain("game-leaf");
    expect(after).not.toContain("Registration closed");
    const none = render(soon(false));
    expect(textsOf(none, "card-label")).toEqual([words.NEXT_GAME]);
    expect(textsOf(none, "card-value")).toEqual([words.NOT_SCHEDULED]);
    expect(none).not.toContain("Registration closed");
  });

  it("colours only the game's actions amber, never the leaf", () => {
    expect(render(game())).toMatch(/<button[^>]*class="cta-pill is-game"/);
    expect(render(soon(true), false, null, join)).toMatch(/<button[^>]*class="cta-pill is-game"/);
    expect(render(game())).not.toMatch(/game-leaf[^"]*is-game|is-warning/);
  });
});

describe("WeeklyGameBlock registration-open", () => {
  it("offers an enabled I'll be there rather than an inert pill", () => {
    const html = render(game());
    expect(html).toContain("<button");
    expect(html).not.toContain("disabled");
    expect(html).not.toContain("is-unavailable");
  });

  it("says nothing below the call to action", () => {
    const html = render(game());
    expect(html).toContain(apos(words.ILL_BE_THERE));
    expect(html).not.toContain("block-note");
  });

  it("keeps the onboarding tip's target on the sign-up", () => {
    expect(render(game())).toMatch(/<button[^>]*data-hint="register"/);
  });

  it("signs the player up here rather than handing off", () => {
    const register = vi.fn();
    clickFirstButton(game(), now, register);
    expect(register).toHaveBeenCalledOnce();
    expect(navigate).not.toHaveBeenCalled();
  });

  it("shows the chat card's busy face while the sign-up is in flight, with nothing to tap twice", () => {
    const html = render(game(), true);
    expect(html).toContain(apos(words.GOING));
    expect(html).not.toContain("<button");
    expect(html).not.toContain("Registering…");
    const register = vi.fn();
    clickFirstButton(game(), now, register, true);
    expect(register).not.toHaveBeenCalled();
  });

  it("shows a failed sign-up under the button, which stays available", () => {
    const html = render(game(), false, "You cancelled the approval.");
    expect(html).toContain("You cancelled the approval.");
    expect(html).toContain(apos(words.ILL_BE_THERE));
    expect(html).not.toContain("disabled");
  });
});

describe("WeeklyGameBlock in for the game", () => {
  it("has nothing to tap until the game is on, then Start playing opens it", () => {
    const registered = game({ registered: true });
    expect(render(registered)).not.toContain("<button");
    clickFirstButton(registered);
    expect(navigate).not.toHaveBeenCalled();

    const live = game({ registered: true, gameDateSeconds: now + 30, registrationEndsSeconds: now - 1 });
    const html = render(live);
    expect(html).toContain(words.START_PLAYING);
    expect(html).toContain('aria-label="Start playing, open the game"');
    clickFirstButton(live);
    expect(navigate).toHaveBeenCalledWith(DIM2_URL);
  });
});

describe("WeeklyGameBlock unavailable and unknown states", () => {
  it("omits the block when the game read is unavailable", () => {
    const html = renderToStaticMarkup(createElement(WeeklyGameBlock, blockProps(null)));

    expect(html).toBe("");
    expect(html).not.toContain("couldn");
  });

  it("keeps the known game header and date without a seat note or a button", () => {
    const html = render(game({ registered: null, registrationEndsSeconds: now - 1, phase: { label: "shuffle", nextDeadlineSeconds: null, secondsRemaining: null } }));

    expect(html).toContain("Next game");
    expect(html).toContain(formatCardLeaf(now + 7 * DAY).time);
    expect(html).not.toContain("block-note");
    expect(html).not.toContain("<button");
    expect(html).not.toContain("couldn");
  });
});

describe("WeeklyGameBlock closed and live phases", () => {
  it("keeps a game played without the player noninteractive, with nothing of it left", () => {
    const html = render(
      game({
        phase: { label: "reporting", nextDeadlineSeconds: null, secondsRemaining: null },
        registrationEndsSeconds: now - HOUR,
        playEndsSeconds: now - 1,
      }),
    );
    expect(html).not.toContain("<button");
    expect(html).toContain(words.NOT_SCHEDULED);
  });

  it("says the chat's results pending once the player's game is over, with nothing to tap", () => {
    const over = game({
      registered: true,
      registrationEndsSeconds: now - HOUR,
      playEndsSeconds: now - 1,
      gameDateSeconds: now - 30 * MINUTE,
      phase: { label: "reporting", nextDeadlineSeconds: null, secondsRemaining: null },
    });
    const html = render(over);
    expect(html).toContain(words.VOTES_COMING);
    expect(html).not.toContain("<button");
    expect(html).not.toContain(words.START_PLAYING);
    clickFirstButton(over);
    expect(navigate).not.toHaveBeenCalled();
    // one second earlier the game is still on, and Start playing hands off
    const playing = game({ ...over, playEndsSeconds: now + 1 } as Partial<CurrentGameResult>);
    expect(render(playing)).toContain(words.START_PLAYING);
  });

  it("keeps Start playing on the same game deploy", () => {
    clickFirstButton(
      game({
        registered: true,
        phase: {
          label: "shuffle",
          nextDeadlineSeconds: null,
          secondsRemaining: null,
        },
      }),
      now + 7 * DAY,
    );
    expect(navigate).toHaveBeenCalledWith(DIM2_URL);
  });
});
