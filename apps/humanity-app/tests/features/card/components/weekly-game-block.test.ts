// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/** The block is the chat's next-game card: a label, the main line, and one
 * button. I'll be there signs up here (`onRegister`), Start playing hands off
 * to DIM2, which owns the game, and the faces with nothing to do take no tap. */
import { describe, expect, it, vi, beforeEach } from "vitest";

import { createElement, isValidElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { WeeklyGameBlock } from "@features/card/components/WeeklyGameBlock.tsx";
import { navigateTo } from "@humanity/shared/chain/host-api.ts";
import type { CurrentGameResult } from "@features/card/domain/current-game.ts";
import { envConfig } from "@humanity/shared/config/env.ts";
import { dim2Url, resolveNetwork } from "@humanity/shared/chain/networks.ts";
import { formatCardDate, formatSpokenTime } from "@features/card/domain/game-schedule.ts";
import * as words from "@features/card/domain/weekly-game-words.ts";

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

function render(
  result: CurrentGameResult,
  registering = false,
  registerError: string | null = null,
  nowSeconds = now,
): string {
  return renderToStaticMarkup(
    createElement(WeeklyGameBlock, {
      game: result,
      pending: false,
      unavailable: false,
      nowSeconds,
      registering,
      registerError,
    }),
  );
}

function clickFirstButton(
  result: CurrentGameResult,
  nowSeconds = now,
  onRegister?: () => void,
  registering = false,
): void {
  const button = findButton(
    WeeklyGameBlock({
      game: result,
      pending: false,
      unavailable: false,
      nowSeconds,
      onRegister,
      registering,
    }),
  );
  button?.onClick?.();
}

/** The text of an element with a class, `null` when there is none. */
const textOf = (html: string, className: string) =>
  new RegExp(`class="${className}"[^>]*>(?:<span[^>]*></span>)?([^<]*)<`).exec(html)?.[1] ?? null;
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

  it.each<[string, CurrentGameResult, number, string | null, string, string | null]>([
    ["sign-up open", game(), now, words.NEXT_GAME, formatCardDate(now + 7 * DAY), words.ILL_BE_THERE],
    ["in for the game", game({ registered: true }), now, words.SEE_YOU_SOON, formatSpokenTime(now + 7 * DAY, now), null],
    ["the last minutes", soon(true), now, words.LEFT_TO_JOIN, "4:00", null],
    ["the game is on", soon(true), join, words.LIVE_NOW, formatCardDate(join + MINUTE), words.START_PLAYING],
    ["before sign-up opens", { kind: "no-game", gameIndex: 6, nextGame: { gameDateSeconds: now + DAY, registrationStartsSeconds: now + HOUR } } as CurrentGameResult, now, words.NEXT_GAME, formatCardDate(now + DAY), words.OPENING_SOON],
    ["sign-up shut", soon(false), now, words.NEXT_GAME, words.REGISTRATION_CLOSED, null],
  ])("draws %s as the chat card: label, main line, one button", (_case, result, at, label, main, button) => {
    const html = render(result, false, null, at);
    expect(textOf(html, "card-label[^\"]*")).toBe(label == null ? null : apos(label));
    expect(textOf(html, "card-value[^\"]*")).toBe(apos(main));
    const buttons = html.match(/<button[^>]*>[^<]*<\/button>/g) ?? [];
    expect(buttons.map((b) => b.replace(/<[^>]+>/g, ""))).toEqual(button == null ? [] : [apos(button)]);
    // no countdown chip, and none of the old words
    expect(html).not.toContain('class="chip');
    expect(html).not.toMatch(/Register|Your first game|Play now/);
  });

  it("colours the game's actions amber, and Opening soon as the chat's disabled pill", () => {
    expect(render(game())).toMatch(/<button[^>]*class="cta-pill is-game"/);
    expect(render(soon(true), false, null, join)).toMatch(/<button[^>]*class="cta-pill is-game"/);
    const upcoming = render({ kind: "no-game", gameIndex: 6, nextGame: { gameDateSeconds: now + DAY, registrationStartsSeconds: now + HOUR } } as CurrentGameResult);
    expect(upcoming).toMatch(/<button[^>]*class="cta-pill is-off"[^>]*disabled/);
  });

  it("says See you soon in the success colour, and the live date in amber", () => {
    expect(render(game({ registered: true }))).toContain('class="card-label is-success"');
    const live = render(soon(true), false, null, join);
    expect(live).toContain('class="card-label is-live"');
    expect(live).toContain('class="live-dot"');
    expect(live).toContain('class="card-value is-game"');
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
    expect(html).toContain(words.SEE_YOU_SOON);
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
    const html = renderToStaticMarkup(
      createElement(WeeklyGameBlock, {
        game: null,
        pending: false,
        unavailable: true,
        nowSeconds: now,
      }),
    );

    expect(html).toBe("");
    expect(html).not.toContain("couldn");
  });

  it("keeps the known game header and date without a seat note or a button", () => {
    const html = render(game({ registered: null, registrationEndsSeconds: now - 1, phase: { label: "shuffle", nextDeadlineSeconds: null, secondsRemaining: null } }));

    expect(html).toContain("Next game");
    expect(textOf(html, "card-value")).toBe(formatCardDate(now + 7 * DAY));
    expect(html).not.toContain("block-note");
    expect(html).not.toContain("<button");
    expect(html).not.toContain("couldn");
  });
});

describe("WeeklyGameBlock closed and live phases", () => {
  it("keeps a closed game noninteractive, in the chat's own lines", () => {
    const html = render(
      game({
        phase: { label: "reporting", nextDeadlineSeconds: null, secondsRemaining: null },
        registrationEndsSeconds: now - HOUR,
        playEndsSeconds: now - 1,
      }),
    );
    expect(html).not.toContain("<button");
    expect(html).toContain(words.GAME_ENDED);
    expect(html).toContain(words.MISSED);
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
