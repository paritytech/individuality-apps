// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import { describe, expect, it } from "vitest";

import type { Participation } from "@individuality/shared-records";

import { JOIN_LEAD_S } from "@individuality/sign-up/reminder";

import { formatCardEndedDate, formatCardLeaf } from "@features/card/domain/game-schedule.ts";
import {
  AUTO_SIGN_UP_CLOSE_MARGIN_S,
  gameAhead,
  participationIndex,
  resolveWeeklyGameView,
  skipGameIndex,
  weeklyGameFace,
  type AheadFace,
  type GameFace,
  type GameFaceAction,
  type WeeklyGameView,
} from "@features/card/domain/weekly-game-view.ts";
import * as words from "@features/card/domain/weekly-game-words.ts";
import type { GamePhaseView } from "@humanity/shared/chain/game-phase.ts";
import { offersRegister, type CurrentGameResult, type NextGame } from "@features/card/domain/current-game.ts";
import { AUTO_SIGNUP_CLOSE_MARGIN_MS } from "../../../../../jollity-worker/src/auto-signup-window.ts";

const now = 1_800_000_000;
const DAY = 86_400;
const HOUR = 3_600;
const MINUTE = 60;

/** A registration-phase game a week out with registration closing in 3h. */
function game(
  overrides: Partial<{
    phase: GamePhaseView;
    registered: boolean | null;
    registrationEndsSeconds: number;
    playEndsSeconds: number;
    gameDateSeconds: number;
    nextGame: NextGame | null;
  }> = {},
): CurrentGameResult {
  return {
    kind: "game",
    nextGame: null,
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
  };
}

const phase = (label: GamePhaseView["label"]): GamePhaseView => ({
  label,
  nextDeadlineSeconds: null,
  secondsRemaining: null,
});

describe("resolveWeeklyGameView", () => {
  it("stays in loading while the game query is pending", () => {
    expect(resolveWeeklyGameView(game(), true, false, now)).toEqual({
      mode: "loading",
    });
  });

  it("reports unavailable for a failed or missing game read", () => {
    expect(resolveWeeklyGameView(game(), false, true, now)).toEqual({
      mode: "unavailable",
    });
    expect(resolveWeeklyGameView(null, false, false, now)).toEqual({
      mode: "unavailable",
    });
    expect(
      resolveWeeklyGameView({ kind: "account-unavailable" }, false, false, now),
    ).toEqual({ mode: "unavailable" });
  });

  it("reports no-game without a scheduled game", () => {
    expect(
      resolveWeeklyGameView({ kind: "no-game", gameIndex: 7, nextGame: null }, false, false, now),
    ).toEqual({ mode: "no-game" });
  });

  it("opens registration from the wall clock, not the query snapshot", () => {
    expect(resolveWeeklyGameView(game({ registered: false }), false, false, now)).toEqual({
      mode: "registration-open",
      startAt: now + 7 * DAY,
    });
  });

  it("confirms a registered account while registration is open", () => {
    expect(resolveWeeklyGameView(game({ registered: true }), false, false, now)).toEqual({ mode: "confirmed", startAt: now + 7 * DAY });
  });

  it("closes registration once the deadline has crossed, even mid-phase", () => {
    const view = resolveWeeklyGameView(
      game({
        registered: false,
        registrationEndsSeconds: now - 1,
        playEndsSeconds: now - 1 + 300,
        phase: {
          label: "registration",
          nextDeadlineSeconds: now - 1,
          secondsRemaining: 0,
        },
      }),
      false,
      false,
      now,
    );
    expect(view).toEqual({ mode: "closed", startAt: now + 7 * DAY, over: false });
  });

  it("lets cancelling win over a stored registered flag", () => {
    const view = resolveWeeklyGameView(
      game({ registered: true, phase: phase("cancelling") }),
      false,
      false,
      now,
    );
    expect(view).toEqual({ mode: "cancelled", startAt: now + 7 * DAY });
  });

  it("keeps the confirmed seat only while registration is still open", () => {
    const view = resolveWeeklyGameView(
      game({ registered: true, phase: phase("registration") }),
      false,
      false,
      now,
    );
    expect(view.mode).toBe("confirmed");
  });

  it("hands a registered account the play handoff once registration closes", () => {
    for (const registrationEndsSeconds of [now, now - 1]) {
      const view = resolveWeeklyGameView(
        game({ registered: true, phase: phase("registration"), registrationEndsSeconds }),
        false,
        false,
        now,
      );
      expect(view).toEqual({ mode: "play-now", startAt: now + 7 * DAY });
    }
  });

  it("keeps the play handoff through shuffle and reporting while the game is still played", () => {
    for (const label of ["shuffle", "reporting"] as const) {
      const view = resolveWeeklyGameView(
        game({ registered: true, phase: phase(label), registrationEndsSeconds: now - 1, playEndsSeconds: now + 1 }),
        false,
        false,
        now,
      );
      expect(view.mode).toBe("play-now");
    }
  });

  it("says the results are pending, with nothing to tap, once the last turn is over and until the chain has scored the game", () => {
    const pending = { mode: "results-pending", startAt: now + 7 * DAY };
    for (const [label, playEndsSeconds] of [
      ["reporting", now],
      ["reporting", now - 600],
      ["processing", now + 600], // processing is after the play whatever the clock says
    ] as const) {
      const view = resolveWeeklyGameView(
        game({ registered: true, phase: phase(label), registrationEndsSeconds: now - 1_000, playEndsSeconds }),
        false,
        false,
        now,
      );
      expect(view, label).toEqual(pending);
    }
    // an unregistered account has no results to wait for
    expect(
      resolveWeeklyGameView(game({ registered: false, phase: phase("reporting"), registrationEndsSeconds: now - 1_000, playEndsSeconds: now - 1 }), false, false, now).mode,
    ).toBe("closed");
  });

  it("keeps the wrapped-up card once the game is processing for an account that did not play it", () => {
    const view = resolveWeeklyGameView(
      game({ registered: false, phase: phase("processing"), registrationEndsSeconds: now - 1 }),
      false,
      false,
      now,
    );
    expect(view).toEqual({ mode: "closed", startAt: now + 7 * DAY, over: true });
  });

  describe("next game points forward in time", () => {
    // the running game started five minutes ago; the next one is in 15 minutes
    const next: NextGame = { gameDateSeconds: now + 15 * MINUTE, registrationStartsSeconds: now + 5 * MINUTE };
    const over = { gameDateSeconds: now - 5 * MINUTE, registrationEndsSeconds: now - 6 * MINUTE, nextGame: next };

    it("skips results pending and shows the next game to a player whose game is over", () => {
      for (const label of ["reporting", "processing"] as const) {
        const view = resolveWeeklyGameView(
          game({ ...over, registered: true, phase: phase(label), playEndsSeconds: now - 1 }),
          false,
          false,
          now,
        );
        expect(view, label).toEqual({ mode: "upcoming", startAt: next.gameDateSeconds });
      }
    });

    it("shows the next game, not the one behind it, to an account that did not play", () => {
      for (const label of ["reporting", "processing", "cancelling"] as const) {
        const view = resolveWeeklyGameView(game({ ...over, registered: false, phase: phase(label) }), false, false, now);
        expect(view, label).toEqual({ mode: "upcoming", startAt: next.gameDateSeconds });
      }
      expect(
        resolveWeeklyGameView(game({ ...over, registered: null, phase: phase("processing") }), false, false, now).mode,
      ).toBe("upcoming");
    });

    it("says nothing of when the next game's sign-up opens, ahead or past", () => {
      for (const registrationStartsSeconds of [now + 5 * MINUTE, now - 1]) {
        const view = resolveWeeklyGameView(
          game({ ...over, nextGame: { ...next, registrationStartsSeconds }, registered: false, phase: phase("processing") }),
          false,
          false,
          now,
        );
        expect(view).toEqual({ mode: "upcoming", startAt: next.gameDateSeconds });
      }
    });

    it("keeps the live game for a player who can still play it", () => {
      const view = resolveWeeklyGameView(
        game({ ...over, registered: true, phase: phase("reporting"), playEndsSeconds: now + MINUTE }),
        false,
        false,
        now,
      );
      expect(view).toEqual({ mode: "play-now", startAt: over.gameDateSeconds });
    });

    it("points at the next game as soon as a game the player is not in shuts its sign-up", () => {
      const shut = game({
        gameDateSeconds: now + 2 * MINUTE,
        registrationEndsSeconds: now - 1,
        nextGame: next,
        registered: false,
        phase: phase("registration"),
      });
      expect(resolveWeeklyGameView(shut, false, false, now)).toEqual({ mode: "upcoming", startAt: next.gameDateSeconds });
      // with no game after it listed, it says no more than that
      expect(resolveWeeklyGameView({ ...shut, nextGame: null } as CurrentGameResult, false, false, now)).toEqual({
        mode: "closed",
        startAt: now + 2 * MINUTE,
        over: false,
      });
    });

    it("shows the scheduled next game between games", () => {
      expect(resolveWeeklyGameView({ kind: "no-game", gameIndex: 7, nextGame: next }, false, false, now)).toEqual({
        mode: "upcoming",
        startAt: next.gameDateSeconds,
      });
    });
  });

  it("offers the sign-up to recheck an unknown seat during a known open window", () => {
    expect(resolveWeeklyGameView(game({ registered: null }), false, false, now)).toEqual({ mode: "registration-open", startAt: now + 7 * DAY });
  });

  it("keeps an unknown seat's game without a claim once registration has closed", () => {
    expect(
      resolveWeeklyGameView(game({ registered: null, registrationEndsSeconds: now - 1, phase: phase("shuffle") }), false, false, now),
    ).toEqual({ mode: "unknown", startAt: now + 7 * DAY });
  });

});

describe("offersRegister", () => {
  it("requires a fresh check for any unconfirmed seat", () => {
    expect(offersRegister(game({ registered: false }))).toBe(true);
    expect(offersRegister(game({ registered: true }))).toBe(false);
    expect(offersRegister(game({ registered: null }))).toBe(true);
    expect(offersRegister({ kind: "no-game", gameIndex: 1, nextGame: null })).toBe(false);
    expect(offersRegister(undefined)).toBe(false);
  });
});

describe("the game a skip names", () => {
  const next: NextGame = { gameDateSeconds: now + 7 * DAY, registrationStartsSeconds: now + 5 * DAY };
  const played = game({ gameDateSeconds: now - HOUR, registrationEndsSeconds: now - 2 * HOUR, phase: phase("processing"), nextGame: next });

  it("is the game the chain runs while its play time is ahead, otherwise the one after it", () => {
    expect(skipGameIndex(game(), now)).toBe(7);
    expect(skipGameIndex(game({ registrationEndsSeconds: now - HOUR, phase: phase("shuffle") }), now)).toBe(7);
    expect(skipGameIndex(played, now)).toBe(8);
    expect(skipGameIndex(game({ phase: phase("cancelling") }), now)).toBe(8);
    expect(skipGameIndex({ kind: "no-game", gameIndex: 6, nextGame: next }, now)).toBe(7);
  });

  it("is none while the game is unread, so Skip is not offered", () => {
    expect(skipGameIndex(null, now)).toBeUndefined();
    expect(skipGameIndex(undefined, now)).toBeUndefined();
    expect(skipGameIndex({ kind: "account-unavailable" }, now)).toBeUndefined();
  });

  it("is read against the game the block shows: the running one, or the one after it in its place", () => {
    expect(participationIndex(game(), now)).toBe(7);
    expect(participationIndex(played, now)).toBe(8);
    expect(participationIndex({ kind: "no-game", gameIndex: 6, nextGame: next }, now)).toBeUndefined();
    expect(participationIndex(null, now)).toBeUndefined();
  });
});

describe("weeklyGameFace, state for state as the chat card", () => {
  const startAt = now + 7 * DAY;
  const view = (mode: WeeklyGameView["mode"], extra: Record<string, unknown> = {}) =>
    ({ mode, startAt, ...extra }) as WeeklyGameView;
  const iWillBeThere: GameFaceAction = { kind: "register", label: words.ILL_BE_THERE };
  const iWillJoinAgain: GameFaceAction = { kind: "take-part", label: words.ILL_JOIN_AGAIN };
  const playAfterAll: GameFaceAction = { kind: "take-part", label: words.PLAY_AFTER_ALL };
  const startPlaying: GameFaceAction = { kind: "start-playing", label: words.START_PLAYING };
  const standing = (state: Participation["state"]): Participation =>
    (state === "taking-part" ? { state, game: "none" } : { state }) as Participation;
  /** The face of the game ahead a week out, numbered 7 with 558 in. */
  const ahead = (status: AheadFace["status"], action: GameFaceAction | null): AheadFace => ({
    kind: "ahead",
    number: 7,
    leaf: formatCardLeaf(startAt),
    today: false,
    status,
    players: 558,
    playing: false,
    action,
  });
  const counted = { number: 7, players: 558 };

  it.each<[string, WeeklyGameView, Participation | undefined, GameFace | null]>([
    ["nothing while the game is unread", { mode: "loading" }, undefined, null],
    ["nothing when the read failed", { mode: "unavailable" }, standing("taking-part"), null],
    ["no game listed", { mode: "no-game" }, standing("taking-part"), { kind: "line", label: words.NEXT_GAME, main: words.NOT_SCHEDULED, action: null }],
    ["no game listed, for a player who opted out", { mode: "no-game" }, standing("opted-out"), { kind: "line", label: words.NEXT_GAME, main: words.NOT_SCHEDULED, action: iWillJoinAgain }],
    ["before sign-up opens, for a player who takes part", view("upcoming"), standing("taking-part"), ahead("going", null)],
    ["before sign-up opens, for a new player", view("upcoming"), standing("new"), ahead(null, null)],
    ["before sign-up opens, for a player who skips", view("upcoming"), standing("skipping"), ahead("skipping", playAfterAll)],
    ["before sign-up opens, for a player who opted out", view("upcoming"), standing("opted-out"), ahead(null, iWillJoinAgain)],
    ["sign-up open, for a new player", view("registration-open"), standing("new"), ahead(null, iWillBeThere)],
    ["sign-up open, with no standing", view("registration-open"), undefined, ahead(null, iWillBeThere)],
    ["sign-up open, for an unread standing: no button, which could flash up and go", view("registration-open"), standing("unknown"), ahead(null, null)],
    ["sign-up open, for a player the chat signs up, before its sign-up lands", view("registration-open"), standing("taking-part"), ahead("going", null)],
    ["sign-up open, for a player the chat is signing up", view("registration-open"), { state: "taking-part", game: "signing" }, ahead("going", null)],
    ["sign-up open, for a player whose sign-up the chat gave up on", view("registration-open"), { state: "taking-part", game: "gave-up" }, ahead(null, iWillBeThere)],
    ["sign-up open, for a player who skips", view("registration-open"), standing("skipping"), ahead("skipping", playAfterAll)],
    ["sign-up open, for a player who opted out", view("registration-open"), standing("opted-out"), ahead(null, iWillJoinAgain)],
    ["in for the game", view("confirmed"), { state: "taking-part", game: "registered" }, ahead("going", null)],
    ["in for the game, signed up by the chat", view("confirmed"), { state: "taking-part", game: "signed-up-automatically" }, ahead("going", null)],
    ["in for the game, after sign-up closed", view("play-now"), undefined, ahead("going", null)],
    ["skipping while the chain holds them", view("confirmed"), standing("skipping-held"), ahead("skipping", playAfterAll)],
    ["opted out while the chain holds them", view("play-now"), standing("opted-out-held"), ahead(null, iWillJoinAgain)],
    ["an unknown seat", view("unknown"), standing("taking-part"), ahead("going", null)],
    ["results pending", view("results-pending"), standing("taking-part"), { kind: "line", label: null, main: words.VOTES_COMING, action: null }],
    ["sign-up shut, no game after it listed: never Registration closed", view("closed", { over: false }), standing("taking-part"), { kind: "line", label: words.NEXT_GAME, main: words.NOT_SCHEDULED, action: null }],
    ["a game played without them, no game after it listed", view("closed", { over: true }), standing("new"), { kind: "line", label: words.NEXT_GAME, main: words.NOT_SCHEDULED, action: null }],
    ["sign-up shut, for a player who opted out", view("closed", { over: false }), standing("opted-out"), { kind: "line", label: words.NEXT_GAME, main: words.NOT_SCHEDULED, action: iWillJoinAgain }],
    ["a cancelled game", view("cancelled"), standing("taking-part"), { kind: "line", label: words.GAME_CANCELLED, main: formatCardEndedDate(startAt), action: null }],
  ])("draws %s", (_case, gameView, participation, face) => {
    expect(weeklyGameFace(gameView, now, { ...counted, participation })).toEqual(face);
  });

  it("has no countdown: the last minutes read as the day did, then Live now and Start playing from the join", () => {
    // 20:00 local, so the half hour before it is the same day in any zone
    const soon = new Date(2026, 11, 24, 20).getTime() / 1000;
    for (const mode of ["confirmed", "play-now"] as const) {
      const gameView = { mode, startAt: soon } as WeeklyGameView;
      const at = (seconds: number) => weeklyGameFace(gameView, seconds, counted) as AheadFace;
      expect(at(soon - 5 * MINUTE)).toMatchObject({ status: "going", action: null, playing: false, today: true });
      expect(at(soon - 2 * MINUTE)).toMatchObject({ status: "going", action: null, playing: false });
      expect(at(soon - JOIN_LEAD_S)).toMatchObject({ status: "live", action: startPlaying, playing: true });
      expect(at(soon + 10 * MINUTE)).toMatchObject({ status: "live", action: startPlaying, playing: true });
      // the same face as half an hour before: nothing counts down
      expect(at(soon - 2 * MINUTE)).toEqual(at(soon - 30 * MINUTE));
    }
  });

  it("says Today on the leaf on the day of the game, with the weekday and the day its label", () => {
    const tonight = new Date(2026, 11, 24, 20).getTime() / 1000;
    const morning = new Date(2026, 11, 24, 9).getTime() / 1000;
    const dayBefore = new Date(2026, 11, 23, 20).getTime() / 1000;
    const gameView = { mode: "confirmed", startAt: tonight } as WeeklyGameView;
    expect(weeklyGameFace(gameView, morning)).toMatchObject({ today: true, leaf: { weekday: "Thursday", day: "24" } });
    expect(weeklyGameFace(gameView, dayBefore)).toMatchObject({ today: false });
  });

  it("counts the players as playing while the game is on, for a player who sits it out too", () => {
    const soon = now + 4 * MINUTE;
    const gameView = { mode: "confirmed", startAt: soon } as WeeklyGameView;
    const held = { ...counted, participation: standing("skipping-held") };
    expect(weeklyGameFace(gameView, soon - 2 * MINUTE, held)).toMatchObject({ players: 558, playing: false });
    expect(weeklyGameFace(gameView, soon, held)).toMatchObject({ players: 558, playing: true, status: "skipping" });
  });

  it("shows the face of a player who is in while a sign-up from here is on its way", () => {
    expect(weeklyGameFace(view("registration-open"), now, { ...counted, participation: standing("new"), registering: true })).toEqual(ahead("going", null));
  });

  it("offers I'll be there to a player the chat has not signed up once the chat starts no sign-up, in the last minute", () => {
    const closesAt = now + 3 * HOUR;
    const gameView = view("registration-open");
    const context = { ...counted, participation: standing("taking-part"), closesAt };
    expect(weeklyGameFace(gameView, closesAt - AUTO_SIGN_UP_CLOSE_MARGIN_S - 1, context)).toMatchObject({ status: "going", action: null });
    expect(weeklyGameFace(gameView, closesAt - AUTO_SIGN_UP_CLOSE_MARGIN_S, context)).toMatchObject({ status: null, action: iWillBeThere });
    expect(AUTO_SIGN_UP_CLOSE_MARGIN_S * 1000).toBe(AUTO_SIGNUP_CLOSE_MARGIN_MS);
  });

  it("keeps the place of a number and a count it does not know", () => {
    expect(weeklyGameFace(view("registration-open"), now)).toMatchObject({ number: null, players: null });
  });

  it("never says Register, Registered, a first game, or anything of an opt-out", () => {
    const modes: WeeklyGameView[] = [
      { mode: "no-game" },
      view("upcoming"),
      view("registration-open"),
      view("confirmed"),
      view("play-now"),
      view("results-pending"),
      view("closed", { over: false }),
      view("closed", { over: true }),
      view("cancelled"),
      view("unknown"),
    ];
    for (const gameView of modes) {
      for (const state of ["new", "taking-part", "opted-out", "opted-out-held", "skipping"] as const) {
        for (const at of [now, startAt - 3 * MINUTE, startAt]) {
          const drawn = JSON.stringify(weeklyGameFace(gameView, at, { participation: standing(state) }));
          expect(drawn).not.toMatch(/Register|first game|Play now|opted out|Opt back in|Left to join|See you soon/);
        }
      }
    }
  });
});

describe("gameAhead: the number and the count of the game the block shows", () => {
  it("numbers the running game by its index, with its count", () => {
    const running = { ...game(), players: 558 } as CurrentGameResult;
    expect(gameAhead(running, resolveWeeklyGameView(running, false, false, now))).toEqual({ number: 7, players: 558, closesAt: now + 3 * HOUR });
  });

  it("numbers the game after the one the chain runs or last ran by the next index, with no count yet", () => {
    const next: NextGame = { gameDateSeconds: now + 7 * DAY, registrationStartsSeconds: now + 6 * DAY };
    const played = { ...game({ gameDateSeconds: now - HOUR, registered: true, phase: phase("processing"), nextGame: next }), players: 599 } as CurrentGameResult;
    expect(gameAhead(played, resolveWeeklyGameView(played, false, false, now))).toEqual({ number: 8, players: null });
    const between: CurrentGameResult = { kind: "no-game", gameIndex: 7, nextGame: next };
    expect(gameAhead(between, resolveWeeklyGameView(between, false, false, now))).toEqual({ number: 8, players: null });
  });

  it("has no number while the game is unread", () => {
    expect(gameAhead(null, { mode: "loading" })).toEqual({ number: null, players: null });
    expect(gameAhead({ kind: "account-unavailable" }, { mode: "unavailable" })).toEqual({ number: null, players: null });
  });
});
