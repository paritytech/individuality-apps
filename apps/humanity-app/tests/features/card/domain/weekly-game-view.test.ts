// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/** What the block shows is decided by `nextGame` of `@individuality/standing`,
 *  whose own tests hold every decision. These hold what Humanity puts around
 *  it: the game read in the package's terms (`toGameRead`), this home's clock
 *  values (`NEXT_GAME_RULES`), the leaf and the chat card's words
 *  (`weeklyGameFace`), and, end to end through all three, the faces a player
 *  of this home has always seen. */
import { describe, expect, it } from "vitest";
import { nextGame, type NextGameBlock } from "@individuality/standing";
import type { Participation } from "@individuality/shared-records";
import { JOIN_LEAD_S } from "@individuality/sign-up/reminder";

import { formatCardEndedDate, formatCardLeaf } from "@features/card/domain/game-schedule.ts";
import {
  atRiskGameAt,
  NEXT_GAME_RULES,
  participationIndex,
  playersOf,
  skipGameIndex,
  toGameRead,
  weeklyGameFace,
  type AheadFace,
  type GameFace,
  type GameFaceAction,
} from "@features/card/domain/weekly-game-view.ts";
import * as words from "@features/card/domain/weekly-game-words.ts";
import type { HumanityCardState } from "@humanity/shared/card/humanity-card-state.ts";
import type { GamePhaseView } from "@humanity/shared/chain/game-phase.ts";
import { offersRegister, type CurrentGameResult, type NextGame } from "@features/card/domain/current-game.ts";
import { AUTO_SIGNUP_CLOSE_MARGIN_MS } from "../../../../../jollity-worker/src/auto-signup-window.ts";

import {
  CHOICE_UNKNOWN,
  NO_CHOICE,
  OPTED_OUT,
  OUT,
  read,
  SKIPPING,
  state,
  stateOf,
  TAKING_PART,
} from "../../../support/card-states.ts";

const now = 1_800_000_000;
const DAY = 86_400;
const HOUR = 3_600;
const MINUTE = 60;

type Running = Extract<CurrentGameResult, { kind: "game" }>;

/** A registration-phase game a week out with registration closing in 3h, numbered 7 with 558 in. */
function game(overrides: Partial<Running> = {}): Running {
  return {
    kind: "game",
    nextGame: null,
    gameIndex: 7,
    gameDateSeconds: now + 7 * DAY,
    registrationEndsSeconds: now + 3 * HOUR,
    playEndsSeconds: now + 7 * DAY + 300,
    airdropsScheduled: 1,
    phase: {
      label: "registration",
      nextDeadlineSeconds: now + 3 * HOUR,
      secondsRemaining: 3 * HOUR,
    },
    registered: false,
    liteSignUp: null,
    players: 558,
    ...overrides,
  };
}

const phase = (label: GamePhaseView["label"]): GamePhaseView => ({
  label,
  nextDeadlineSeconds: null,
  secondsRemaining: null,
});

const NEXT: NextGame = { gameDateSeconds: now + 14 * DAY, registrationStartsSeconds: now + 12 * DAY };
/** Its sign-up shut, the game not yet played. */
const shut = (overrides: Partial<Running> = {}) => game({ registrationEndsSeconds: now - 1, phase: phase("shuffle"), ...overrides });

describe("toGameRead", () => {
  it("is null for a read that has not answered, failed, or found no account", () => {
    expect(toGameRead(null)).toBeNull();
    expect(toGameRead(undefined)).toBeNull();
    expect(toGameRead({ kind: "account-unavailable" })).toBeNull();
  });

  it("hands over the last game's index and the next game's start between games", () => {
    expect(toGameRead({ kind: "no-game", gameIndex: 7, nextGame: null })).toEqual({ kind: "none", lastIndex: 7, next: null });
    expect(toGameRead({ kind: "no-game", gameIndex: 7, nextGame: NEXT })).toEqual({
      kind: "none",
      lastIndex: 7,
      next: { startAt: NEXT.gameDateSeconds },
    });
  });

  it("hands over the running game's index, phase, times and registration, and a sign-up from here on its way", () => {
    expect(toGameRead(game({ registered: null, nextGame: NEXT }), true)).toEqual({
      kind: "game",
      index: 7,
      phase: "registration",
      startAt: now + 7 * DAY,
      registrationEndsAt: now + 3 * HOUR,
      playEndsAt: now + 7 * DAY + 300,
      registered: null,
      next: { startAt: NEXT.gameDateSeconds },
      signingUp: true,
    });
    for (const label of ["registration", "shuffle", "reporting", "processing", "cancelling"] as const) {
      expect(toGameRead(game({ phase: phase(label) }))).toMatchObject({ phase: label, signingUp: false, next: null });
    }
  });
});

describe("NEXT_GAME_RULES", () => {
  it("holds the chat worker's close margin and the reminder's join lead, and offers no sign-up while the choice is unread", () => {
    expect(NEXT_GAME_RULES.closeMarginSeconds * 1000).toBe(AUTO_SIGNUP_CLOSE_MARGIN_MS);
    expect(NEXT_GAME_RULES.joinLeadSeconds).toBe(JOIN_LEAD_S);
    expect(NEXT_GAME_RULES.signUpWhileChoiceUnread).toBe(false);
  });
});

const iWillBeThere: GameFaceAction = { kind: "register", label: words.ILL_BE_THERE };
const iWillJoinAgain: GameFaceAction = { kind: "take-part", label: words.ILL_JOIN_AGAIN };
const playAfterAll: GameFaceAction = { kind: "take-part", label: words.PLAY_AFTER_ALL };
const startPlaying: GameFaceAction = { kind: "start-playing", label: words.START_PLAYING };

describe("weeklyGameFace, the words and the leaf of what nextGame decided", () => {
  const startAt = now + 7 * DAY;
  const block = (overrides: Partial<NextGameBlock>): NextGameBlock => ({
    mode: "registration-open",
    game: { index: 7, startAt, running: true },
    face: "ahead",
    status: null,
    action: null,
    playing: false,
    tone: null,
    note: null,
    shut: null,
    mustPlay: null,
    optOut: null,
    missSuspends: false,
    ...overrides,
  });

  it("draws nothing for a hidden block", () => {
    expect(weeklyGameFace(block({ face: "hidden", game: null }), now)).toBeNull();
  });

  it("draws a game ahead as its number, its leaf, the status and the count", () => {
    expect(weeklyGameFace(block({ status: "going", playing: true }), now, 558)).toEqual({
      kind: "ahead",
      number: 7,
      leaf: formatCardLeaf(startAt),
      today: false,
      status: "going",
      players: 558,
      playing: true,
      action: null,
    });
  });

  it("keeps the place of a number and a count it does not know", () => {
    expect(weeklyGameFace(block({ game: { index: null, startAt, running: false } }), now)).toMatchObject({ number: null, players: null });
  });

  it("words each action as the chat's card does", () => {
    const action = (does: NextGameBlock["action"]) => weeklyGameFace(block({ action: does }), now)?.action;
    expect(action({ does: "sign-up", reads: "be-there" })).toEqual(iWillBeThere);
    expect(action({ does: "start-playing", reads: "start-playing" })).toEqual(startPlaying);
    expect(action({ does: "take-part", reads: "play-after-all" })).toEqual(playAfterAll);
    expect(action({ does: "take-part", reads: "join-again" })).toEqual(iWillJoinAgain);
    expect(action(null)).toBeNull();
  });

  it("draws a game not scheduled, pending or called off as a label over a line", () => {
    const joinAgain = { does: "take-part", reads: "join-again" } as const;
    expect(weeklyGameFace(block({ face: "not-scheduled", game: null, action: joinAgain }), now)).toEqual({
      kind: "line",
      label: words.NEXT_GAME,
      main: words.NOT_SCHEDULED,
      action: iWillJoinAgain,
    });
    expect(weeklyGameFace(block({ face: "results-pending" }), now)).toEqual({ kind: "line", label: null, main: words.VOTES_COMING, action: null });
    expect(weeklyGameFace(block({ face: "cancelled" }), now)).toEqual({
      kind: "line",
      label: words.GAME_CANCELLED,
      main: formatCardEndedDate(startAt),
      action: null,
    });
  });

  it("says Today on the leaf on the day of the game, with the weekday and the day its label", () => {
    const tonight = new Date(2026, 11, 24, 20).getTime() / 1000;
    const morning = new Date(2026, 11, 24, 9).getTime() / 1000;
    const dayBefore = new Date(2026, 11, 23, 20).getTime() / 1000;
    const ahead = block({ game: { index: 7, startAt: tonight, running: true } });
    expect(weeklyGameFace(ahead, morning)).toMatchObject({ today: true, leaf: { weekday: "Thursday", day: "24" } });
    expect(weeklyGameFace(ahead, dayBefore)).toMatchObject({ today: false });
  });
});

describe("atRiskGameAt, the game an at-risk member's Membership rides on", () => {
  const blockAt = (played: CurrentGameResult, at = now, choice: Participation = TAKING_PART) =>
    nextGame(stateOf(read.atRisk(), choice), toGameRead(played), choice, at, NEXT_GAME_RULES);

  it("is the game the block shows while the player can still join it", () => {
    expect(atRiskGameAt(blockAt(game()))).toBe(now + 7 * DAY);
  });

  it("is the running game once its sign-up shut without them, though the block shows the one after it", () => {
    const block = blockAt(shut({ nextGame: NEXT }));
    expect(block).toMatchObject({ note: "missed-game-suspends", game: { startAt: NEXT.gameDateSeconds } });
    expect(atRiskGameAt(block)).toBe(now + 7 * DAY);
    // with no game after it too
    expect(atRiskGameAt(blockAt(shut()))).toBe(now + 7 * DAY);
  });

  it("moves on to the game after it once the shut game has been played", () => {
    const played = shut({ nextGame: NEXT, phase: phase("reporting"), playEndsSeconds: now - 1 });
    const block = blockAt(played);
    expect(block.note).toBe("play-this-game");
    expect(atRiskGameAt(block)).toBe(NEXT.gameDateSeconds);
    expect(atRiskGameAt(blockAt(shut({ nextGame: NEXT, phase: phase("processing") })))).toBe(NEXT.gameDateSeconds);
  });

  it("is none with no game ahead", () => {
    expect(atRiskGameAt(nextGame(stateOf(read.atRisk(), TAKING_PART), { kind: "none", lastIndex: 6, next: null }, TAKING_PART, now, NEXT_GAME_RULES))).toBeNull();
  });
});

describe("playersOf", () => {
  it("is the running game's count while the block shows that game, and none for the game after it", () => {
    expect(playersOf(game(), { game: { index: 7, startAt: 0, running: true } })).toBe(558);
    expect(playersOf(game(), { game: { index: 8, startAt: 0, running: false } })).toBeNull();
    expect(playersOf(game({ players: null }), { game: { index: 7, startAt: 0, running: true } })).toBeNull();
    expect(playersOf({ kind: "no-game", gameIndex: 7, nextGame: NEXT }, { game: { index: 8, startAt: 0, running: false } })).toBeNull();
    expect(playersOf(null, { game: null })).toBeNull();
  });
});

/** The face this home draws: the standing under the choice, the game, the clock, through `nextGame` and its words. */
function faceOf(
  played: CurrentGameResult | null,
  choice: Participation,
  { at = now, card = stateOf(read.member(), choice), signingUp = false }: { at?: number; card?: HumanityCardState; signingUp?: boolean } = {},
): GameFace | null {
  const block = nextGame(card, toGameRead(played, signingUp), choice, at, NEXT_GAME_RULES);
  return weeklyGameFace(block, at, playersOf(played, block));
}

describe("the block, end to end as the chat card", () => {
  const startAt = now + 7 * DAY;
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
  const notScheduled = (action: GameFaceAction | null): GameFace => ({ kind: "line", label: words.NEXT_GAME, main: words.NOT_SCHEDULED, action });
  const newcomer = { card: state.devicehood() };
  const gaveUp: Participation = { state: "taking-part", game: "gave-up" };
  const none: CurrentGameResult = { kind: "no-game", gameIndex: 7, nextGame: null };
  const before: CurrentGameResult = { kind: "no-game", gameIndex: 6, nextGame: { gameDateSeconds: startAt, registrationStartsSeconds: now + DAY } };
  /** The game after the last one, not created yet: its number, no count. */
  const upcoming = (status: AheadFace["status"], action: GameFaceAction | null): AheadFace => ({ ...ahead(status, action), players: null });

  it.each<[string, CurrentGameResult | null, Participation, Parameters<typeof faceOf>[2], GameFace | null]>([
    ["nothing while the game is unread", null, TAKING_PART, {}, null],
    ["nothing for an account that is not available", { kind: "account-unavailable" }, TAKING_PART, {}, null],
    ["Not scheduled yet with no game listed", none, TAKING_PART, {}, notScheduled(null)],
    ["the way back for a player who opted out, with no game listed", none, OPTED_OUT, {}, notScheduled(iWillJoinAgain)],
    ["the way back for a player who skips, with no game listed", none, SKIPPING, {}, notScheduled(playAfterAll)],
    ["You're going before sign-up opens, for a player who takes part", before, TAKING_PART, {}, upcoming("going", null)],
    // the standing offers a brand-new account Join here; it is the chat's tap, and Humanity draws none
    ["no way in before sign-up opens, for a newcomer", before, NO_CHOICE, newcomer, upcoming(null, null)],
    // a seat takes part with no act on record (the participation's `seated`): no way in to offer before sign-up opens
    ["no button before sign-up opens, for a player with no choice on record", before, NO_CHOICE, {}, upcoming(null, null)],
    ["I'll join again before sign-up opens, for a player who opted out", before, OPTED_OUT, {}, upcoming(null, iWillJoinAgain)],
    ["Skipping this game and Play after all, for a player who skips", before, SKIPPING, {}, upcoming("skipping", playAfterAll)],
    ["You're going while the chat signs a player who takes part up", game(), TAKING_PART, {}, ahead("going", null)],
    ["I'll be there for a newcomer once sign-up is open", game(), NO_CHOICE, newcomer, ahead(null, iWillBeThere)],
    ["I'll be there for a seated player with no choice on record, once sign-up is open", game(), NO_CHOICE, {}, ahead(null, iWillBeThere)],
    ["I'll be there once the chat gave up on the sign-up", game(), gaveUp, {}, ahead(null, iWillBeThere)],
    ["no button while the choice is unread: it may be a player the chat signs up", game(), CHOICE_UNKNOWN, {}, ahead(null, null)],
    ["I'll join again for a player who opted out, sign-up open", game(), OPTED_OUT, {}, ahead(null, iWillJoinAgain)],
    ["Skipping this game for a player who skips, sign-up open", game(), SKIPPING, {}, ahead("skipping", playAfterAll)],
    ["You're going while a sign-up from here is on its way", game(), NO_CHOICE, { ...newcomer, signingUp: true }, ahead("going", null)],
    ["You're going on a game the player is signed up for", game({ registered: true }), TAKING_PART, {}, ahead("going", null)],
    ["the game's sign-up shut and none after it: not scheduled", shut(), TAKING_PART, {}, notScheduled(null)],
    [
      "the votes line once the game is played and none is listed after it",
      game({ registered: true, gameDateSeconds: now - HOUR, registrationEndsSeconds: now - 2 * HOUR, playEndsSeconds: now - HOUR + 300, phase: phase("processing") }),
      TAKING_PART,
      {},
      { kind: "line", label: null, main: words.VOTES_COMING, action: null },
    ],
    [
      "Game cancelled, with its date",
      game({ registered: true, phase: phase("cancelling") }),
      TAKING_PART,
      {},
      { kind: "line", label: words.GAME_CANCELLED, main: formatCardEndedDate(startAt), action: null },
    ],
  ])("draws %s", (_, played, choice, options, expected) => {
    expect(faceOf(played, choice, options)).toEqual(expected);
  });

  it("points at the game after one the player is not in, once its sign-up has shut", () => {
    expect(faceOf(shut({ nextGame: NEXT }), TAKING_PART)).toMatchObject({
      kind: "ahead",
      number: 8,
      leaf: formatCardLeaf(NEXT.gameDateSeconds),
      players: null,
      status: "going",
    });
  });

  it("has no countdown: the last minutes read as the day did, then Live now and Start playing from the join", () => {
    // 20:00 local, so the half hour before it is the same day in any zone
    const soon = new Date(2026, 11, 24, 20).getTime() / 1000;
    const open = game({ registered: true, gameDateSeconds: soon, registrationEndsSeconds: soon + HOUR, playEndsSeconds: soon + 2 * HOUR });
    const closed = game({ registered: true, gameDateSeconds: soon, registrationEndsSeconds: soon - HOUR, playEndsSeconds: soon + 2 * HOUR, phase: phase("shuffle") });
    for (const played of [open, closed]) {
      const at = (seconds: number) => faceOf(played, TAKING_PART, { at: seconds }) as AheadFace;
      expect(at(soon - 5 * MINUTE)).toMatchObject({ status: "going", action: null, playing: false, today: true });
      expect(at(soon - 2 * MINUTE)).toMatchObject({ status: "going", action: null, playing: false });
      expect(at(soon - JOIN_LEAD_S)).toMatchObject({ status: "live", action: startPlaying, playing: true });
      expect(at(soon + 10 * MINUTE)).toMatchObject({ status: "live", action: startPlaying, playing: true });
      // the same face as half an hour before: nothing counts down
      expect(at(soon - 2 * MINUTE)).toEqual(at(soon - 30 * MINUTE));
    }
  });

  it("counts the players as playing while the game is on, for a player who sits it out too", () => {
    const soon = now + 4 * MINUTE;
    const held: Participation = { state: "skipping-held" };
    const played = game({ registered: true, gameDateSeconds: soon, registrationEndsSeconds: soon + HOUR, playEndsSeconds: soon + 2 * HOUR });
    expect(faceOf(played, held, { at: soon - 2 * MINUTE })).toMatchObject({ players: 558, playing: false });
    expect(faceOf(played, held, { at: soon })).toMatchObject({ players: 558, playing: true, status: "skipping" });
  });

  it("offers I'll be there to a player the chat has not signed up once the chat starts no sign-up, in the last minute", () => {
    const closesAt = now + 3 * HOUR;
    const margin = NEXT_GAME_RULES.closeMarginSeconds;
    expect(faceOf(game(), TAKING_PART, { at: closesAt - margin - 1 })).toMatchObject({ status: "going", action: null });
    expect(faceOf(game(), TAKING_PART, { at: closesAt - margin })).toMatchObject({ status: null, action: iWillBeThere });
  });

  it("draws no block once the Membership has ended", () => {
    expect(faceOf(game(), NO_CHOICE, { card: state.removed() })).toBeNull();
  });

  it("offers no way in to a player out of the games whose account cannot take a seat again", () => {
    const closed = stateOf(read.member({ row: { score: 0 }, seat: OUT, seatPath: "ineligible" }), NO_CHOICE);
    expect(faceOf(game(), NO_CHOICE, { card: closed })).toEqual(ahead(null, null));
    // One who can come back gets the same sign-up as anyone.
    const open = stateOf(read.member({ row: { score: 0 }, seat: OUT, seatPath: "free" }), NO_CHOICE);
    expect(faceOf(game(), NO_CHOICE, { card: open })).toEqual(ahead(null, iWillBeThere));
  });

  it("never says Register, Registered, a first game, or anything of an opt-out", () => {
    const next = { nextGame: NEXT };
    const games: (CurrentGameResult | null)[] = [
      none,
      before,
      game(),
      game({ registered: true }),
      game({ registered: null }),
      shut({ registered: true }),
      shut(),
      shut(next),
      game({ registered: true, phase: phase("processing") }),
      game({ phase: phase("cancelling") }),
    ];
    const choices: Participation[] = [NO_CHOICE, TAKING_PART, OPTED_OUT, { state: "opted-out-held" }, SKIPPING];
    for (const played of games) {
      for (const choice of choices) {
        for (const at of [now, startAt - 3 * MINUTE, startAt]) {
          const drawn = JSON.stringify(faceOf(played, choice, { at }));
          expect(drawn).not.toMatch(/Register|first game|Play now|opted out|Opt back in|Left to join|See you soon/);
        }
      }
    }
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
  const played = game({
    gameDateSeconds: now - HOUR,
    registrationEndsSeconds: now - 2 * HOUR,
    playEndsSeconds: now - HOUR + 300,
    phase: phase("processing"),
    nextGame: next,
  });

  it("is the game the block shows: the running one while the player can still play it, otherwise the one after it", () => {
    expect(skipGameIndex(game(), now)).toBe(7);
    // on its list, its sign-up shut: still theirs to miss
    expect(skipGameIndex(game({ registered: true, registrationEndsSeconds: now - HOUR, phase: phase("shuffle") }), now)).toBe(7);
    // not on its list, or unread, its sign-up shut: the block shows the next game, and the skip names it
    expect(skipGameIndex(game({ registrationEndsSeconds: now - HOUR, phase: phase("shuffle") }), now)).toBe(8);
    expect(skipGameIndex(shut({ nextGame: next }), now)).toBe(8);
    // unread whether they are on it, before its time: the block still shows it, and so does the skip
    expect(skipGameIndex(shut({ registered: null, nextGame: next }), now)).toBe(7);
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
    // A registered player's game stays theirs through its play; a game they are not in gives way once its sign-up shut.
    expect(participationIndex(shut({ registered: true, nextGame: next }), now)).toBe(7);
    expect(participationIndex(shut({ nextGame: next }), now)).toBe(8);
    // and the skip the block offers is never over as it is taken
    for (const read of [shut({ nextGame: next }), shut({ registered: null, nextGame: next }), shut({ registered: true, nextGame: next }), game(), played]) {
      expect(skipGameIndex(read, now)).toBeGreaterThanOrEqual(participationIndex(read, now) ?? 0);
    }
    expect(participationIndex(null, now)).toBeUndefined();
  });

  it("is read against the game to come between games, so a skip of one that is over stays over", () => {
    const between = { kind: "no-game", gameIndex: 6, nextGame: next } as const;
    expect(participationIndex(between, now)).toBe(7);
    expect(participationIndex(between, now)).toBe(skipGameIndex(between, now));
  });
});
