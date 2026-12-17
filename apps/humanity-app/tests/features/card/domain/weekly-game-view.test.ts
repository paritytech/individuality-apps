// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import { describe, expect, it } from "vitest";

import type { Participation } from "@individuality/shared-records";

import { formatCardDate, formatCardEndedDate, formatJoinCountdown, formatSpokenTime } from "@features/card/domain/game-schedule.ts";
import {
  participationIndex,
  resolveWeeklyGameView,
  skipGameIndex,
  weeklyGameFace,
  type GameFace,
  type GameFaceAction,
  type WeeklyGameView,
} from "@features/card/domain/weekly-game-view.ts";
import * as words from "@features/card/domain/weekly-game-words.ts";
import type { GamePhaseView } from "@humanity/shared/chain/game-phase.ts";
import { offersRegister, type CurrentGameResult, type NextGame } from "@features/card/domain/current-game.ts";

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

    it("keeps the running game while its time is still ahead", () => {
      const view = resolveWeeklyGameView(
        game({
          gameDateSeconds: now + 2 * MINUTE,
          registrationEndsSeconds: now - 1,
          nextGame: next,
          registered: false,
          phase: phase("registration"),
        }),
        false,
        false,
        now,
      );
      expect(view).toEqual({ mode: "closed", startAt: now + 2 * MINUTE, over: false });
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
  const date = formatCardDate(startAt);
  const iWillBeThere: GameFaceAction = { kind: "register", label: words.ILL_BE_THERE };
  const playAfterAll: GameFaceAction = { kind: "take-part", label: words.PLAY_AFTER_ALL };
  const optBackIn: GameFaceAction = { kind: "take-part", label: words.OPT_BACK_IN };

  it.each<[string, WeeklyGameView, Participation["state"] | undefined, GameFace | null]>([
    ["nothing while the game is unread", { mode: "loading" }, undefined, null],
    ["nothing when the read failed", { mode: "unavailable" }, "taking-part", null],
    ["no game listed", { mode: "no-game" }, "taking-part", { label: words.NEXT_GAME, main: words.NOT_SCHEDULED, action: null }],
    ["before sign-up opens", view("upcoming"), "taking-part", { label: words.NEXT_GAME, main: date, action: { kind: "opening-soon", label: words.OPENING_SOON } }],
    ["before sign-up opens, for a new player", view("upcoming"), "new", { label: words.NEXT_GAME, main: date, action: { kind: "opening-soon", label: words.OPENING_SOON } }],
    ["sign-up open, for a new player", view("registration-open"), "new", { label: words.NEXT_GAME, main: date, action: iWillBeThere }],
    ["sign-up open, with no standing", view("registration-open"), undefined, { label: words.NEXT_GAME, main: date, action: iWillBeThere }],
    ["sign-up open, for an unread standing", view("registration-open"), "unknown", { label: words.NEXT_GAME, main: date, action: iWillBeThere }],
    ["sign-up open, for a player the chat signs up", view("registration-open"), "taking-part", { label: words.NEXT_GAME, main: date, action: iWillBeThere }],
    ["sign-up open, for a player who skips", view("registration-open"), "skipping", { label: words.NEXT_GAME, main: words.SKIPPING, action: playAfterAll }],
    ["sign-up open, for a player who opted out", view("registration-open"), "opted-out", { label: words.NEXT_GAME, main: words.OPTED_OUT, action: optBackIn }],
    ["before sign-up opens, for a player who skips", view("upcoming"), "skipping", { label: words.NEXT_GAME, main: words.SKIPPING, action: playAfterAll }],
    ["before sign-up opens, for a player who opted out", view("upcoming"), "opted-out", { label: words.NEXT_GAME, main: words.OPTED_OUT, action: optBackIn }],
    ["no game listed, for a player who opted out", { mode: "no-game" }, "opted-out", { label: words.NEXT_GAME, main: words.OPTED_OUT, action: optBackIn }],
    ["in for the game", view("confirmed"), "taking-part", { label: words.SEE_YOU_SOON, labelTone: "success", main: formatSpokenTime(startAt, now), action: null }],
    ["in for the game, after sign-up closed", view("play-now"), undefined, { label: words.SEE_YOU_SOON, labelTone: "success", main: formatSpokenTime(startAt, now), action: null }],
    ["skipping while the chain holds them", view("confirmed"), "skipping-held", { label: words.NEXT_GAME, main: words.SKIPPING, action: playAfterAll }],
    ["opted out while the chain holds them", view("play-now"), "opted-out-held", { label: words.NEXT_GAME, main: words.OPTED_OUT, action: optBackIn }],
    ["results pending", view("results-pending"), "taking-part", { label: null, main: words.VOTES_COMING, action: null }],
    ["sign-up shut before the game", view("closed", { over: false }), "taking-part", { label: words.NEXT_GAME, main: words.REGISTRATION_CLOSED, action: null, notice: words.REGISTRATION_CLOSED_NOTICE }],
    ["a game played without them", view("closed", { over: true }), "new", { label: words.GAME_ENDED, main: formatCardEndedDate(startAt), action: null, notice: words.MISSED }],
    ["a cancelled game", view("cancelled"), "taking-part", { label: words.GAME_CANCELLED, main: formatCardEndedDate(startAt), action: null }],
    ["an unknown seat", view("unknown"), "taking-part", { label: words.NEXT_GAME, main: date, action: null }],
  ])("draws %s", (_case, gameView, standing, face) => {
    expect(weeklyGameFace(gameView, now, { standing })).toEqual(face);
  });

  it("counts down to the join in the last five minutes, then offers the way in", () => {
    const soon = now + 4 * MINUTE;
    for (const mode of ["confirmed", "play-now"] as const) {
      const gameView = { mode, startAt: soon } as WeeklyGameView;
      expect(weeklyGameFace(gameView, soon - 5 * MINUTE - 1)).toMatchObject({ label: words.SEE_YOU_SOON });
      expect(weeklyGameFace(gameView, soon - 5 * MINUTE)).toEqual({ label: words.LEFT_TO_JOIN, main: "4:00", action: null });
      expect(weeklyGameFace(gameView, soon - MINUTE - 154)).toEqual({ label: words.LEFT_TO_JOIN, main: formatJoinCountdown(soon, soon - MINUTE - 154), action: null });
      expect(weeklyGameFace(gameView, soon - MINUTE - 154)?.main).toBe("2:34");
      const live = { label: words.LIVE_NOW, labelTone: "live", main: formatCardDate(soon), mainTone: "game", action: { kind: "start-playing", label: words.START_PLAYING } };
      expect(weeklyGameFace(gameView, soon - MINUTE)).toEqual(live);
      expect(weeklyGameFace(gameView, soon + 10 * MINUTE)).toEqual(live);
    }
  });

  it("shows the face of a player who is in while a sign-up from here is on its way, as the chat card's busy one", () => {
    expect(weeklyGameFace(view("registration-open"), now, { standing: "new", registering: true })).toEqual({
      label: words.SEE_YOU_SOON,
      labelTone: "success",
      main: formatSpokenTime(startAt, now),
      action: null,
    });
    const soon = { mode: "registration-open", startAt: now + 3 * MINUTE } as WeeklyGameView;
    expect(weeklyGameFace(soon, now, { registering: true })).toMatchObject({ label: words.LEFT_TO_JOIN, action: null });
  });

  it("never says Register, Registered or a first game", () => {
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
      for (const at of [now, startAt - 3 * MINUTE, startAt]) {
        const drawn = JSON.stringify(weeklyGameFace(gameView, at, { standing: "new" }));
        expect(drawn).not.toMatch(/Register|first game|Play now/);
      }
    }
  });
});
