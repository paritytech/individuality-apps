// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/** MemberHomeScreen, per state: for a person new to the games, a word on
 *  Membership that points to the chat in place of the next-game block; the attendance row only for member-family cards, the dollar
 *  tile only while a ticket is open, the name row only while the claim is on
 *  offer, no play button without a card, and nothing anywhere about money
 *  won or the chain's words. Then the standing: what the home says of a
 *  member at risk, out of the games, suspended or removed, in the words of
 *  .claude/plans/standing/words-draft.md, and when the sheet comes up. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

const mocks = vi.hoisted(() => ({
  // `renderToStaticMarkup` reads a zustand store's *initial* state (the server
  // snapshot), so the toggle is mocked rather than set.
  cardHidden: true,
  /** The home's wall clock; the real one unless a test pins it. */
  nowSeconds: vi.fn(() => Math.floor(Date.now() / 1000)),
}));

vi.mock("@shared/hooks/use-now-seconds.ts", () => ({
  useNowSeconds: mocks.nowSeconds,
}));

vi.mock("@features/debug/debug-store.ts", () => ({
  useDebugStore: (select: (state: { cardHidden: boolean }) => unknown) =>
    select({ cardHidden: mocks.cardHidden }),
}));

import {
  MemberHomeScreen,
  type MemberHomeScreenProps,
} from "@features/card/components/MemberHomeScreen.tsx";
import type { Participation } from "@individuality/shared-records";
import type { HumanityCardState } from "@humanity/shared/card/humanity-card-state.ts";
import type { CurrentGameResult } from "@features/card/domain/current-game.ts";
import { formatAroundDate, formatCardClock } from "@features/card/domain/game-schedule.ts";
import type { ParticipationControl } from "@features/card/hooks/use-participation.ts";
import type { LeaveGameControl } from "@features/card/hooks/use-leave-game.ts";
import { LEAVE_GAME, LEAVE_GAME_FAILED, LEAVE_GAME_OWED, LEAVE_GAME_RETRY, OPT_OUT } from "@features/card/domain/take-a-break.ts";
import { GOING, ILL_BE_THERE, ILL_JOIN_AGAIN, PLAY_AFTER_ALL } from "@features/card/domain/weekly-game-words.ts";
import { TAKE_PART_AGAIN } from "@features/card/components/AtRiskSheet.tsx";
import { LEARN_MORE, MEMBERSHIP, MEMBERSHIP_LINE } from "@features/card/domain/become-member.ts";

import {
  NO_CHOICE,
  OPTED_OUT,
  OUT,
  REMOVABLE,
  RULES,
  SKIPPING,
  TAKING_PART,
  read,
  state as states,
  stateOf,
  type ReadOverrides,
} from "../../../support/card-states.ts";

const now = 1_800_000_000;
const DAY = 86_400;
const HOUR = 3_600;

function game(registered = true): CurrentGameResult {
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
    registered,
    liteSignUp: null,
  };
}

/** A window of eight games, so the row has eight marks to draw. */
const EIGHT = { rules: { ...RULES, absence: { allowedMisses: 2, window: 8 } } };
/** A member four games into a streak, one miss further back. */
const member = stateOf(read.member({ tenureGames: 4, row: { streak: { tag: "Attended", count: 4 }, attendanceHistory: 0b1110_1111 } }), TAKING_PART, EIGHT);
/** One game from the threshold. */
const candidate = states.candidate(4, 5);
/** At risk, the last game missed; `choice` moves the seat. */
const atRisk = (choice: Participation = TAKING_PART, overrides: ReadOverrides = {}) =>
  stateOf(read.atRisk({ tenureGames: 0, row: { streak: { tag: "Absent", count: 1 }, attendanceHistory: 0b1111_1110 }, ...overrides }), choice);
const suspended = states.suspended({ tenureGames: 0 });
const devicehood = states.devicehood();
const notEnrolled = states.notEnrolled();

/** The player's choice as the home is handed it, with an act to watch. */
function control(standing: Participation, overrides: Partial<ParticipationControl> = {}): ParticipationControl {
  return { standing, act: vi.fn(async () => true), acting: false, error: null, ...overrides };
}

function render(state: HumanityCardState, extra: Partial<MemberHomeScreenProps> = {}): string {
  return renderToStaticMarkup(
    createElement(MemberHomeScreen, {
      state,
      accountAddress: "5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY",
      displayName: "marlow",
      game: game(),
      gamePending: false,
      gameUnavailable: false,
      onOpenPrize: () => undefined,
      dailyPrizeAvailable: true,
      ...extra,
    }),
  );
}

describe("MemberHomeScreen, a person new to the games", () => {
  it("points a newcomer to the chat, with no next-game block and nothing to sign", () => {
    const html = render(devicehood, { game: game(false), displayName: "marlow.42" });
    expect(html).toContain("Become a member");
    expect(html).toContain('data-testid="become-member"');
    expect(html).toContain(MEMBERSHIP);
    expect(html).toContain(MEMBERSHIP_LINE);
    expect(html).toContain(LEARN_MORE);
    expect(html).not.toContain('aria-label="Next game"');
    expect(html).not.toContain(ILL_BE_THERE);
    expect(html).not.toContain(GOING);
    expect(html).not.toContain("How membership works");
    expect(html).not.toContain("marlow instead of marlow.42");
    expect(html).not.toContain("Attendance");
    expect(html).not.toContain("Win a dollar today");
  });

  it("hides the block for a newcomer whose choice is unread or new, before the window too", () => {
    for (const standing of [NO_CHOICE, { state: "unknown" } as Participation]) {
      for (const g of [game(false), { ...game(false), phase: { label: "registration" as const, nextDeadlineSeconds: now - 1, secondsRemaining: 0 }, registrationEndsSeconds: now - 1 }]) {
        const html = render(devicehood, { game: g, participation: control(standing) });
        expect(html, standing.state).toContain('data-testid="become-member"');
        expect(html, standing.state).not.toContain('aria-label="Next game"');
      }
    }
  });

  it("shows the block, and no advert, once the newcomer took part", () => {
    const html = render(devicehood, { game: game(false), participation: control(TAKING_PART) });
    expect(html).toContain('aria-label="Next game"');
    expect(html).toContain(GOING);
    expect(html).not.toContain('data-testid="become-member"');
  });

  it("shows the block, and no advert, once the chain holds the newcomer", () => {
    const html = render(devicehood);
    expect(html).toContain(GOING);
    expect(html).toContain("Your card updates after you play.");
    expect(html).not.toContain('data-testid="become-member"');
  });

  it("holds a not-enrolled card without the advert or a play button", () => {
    const html = render(notEnrolled);
    expect(html).toContain("Your card isn\u2019t ready yet");
    expect(html).not.toContain('data-testid="become-member"');
    expect(html).not.toContain('aria-label="Next game"');
    expect(html).not.toContain("cta-pill");
  });

  it("drops the advert and the old ladder for everyone past new", () => {
    for (const state of [candidate, member, atRisk(), states.finishingRing(), states.memberOut(), suspended, states.removed()]) {
      const html = render(state);
      expect(html, state.stage).not.toContain('data-testid="become-member"');
      expect(html, state.stage).not.toContain("How membership works");
    }
  });
});

describe("MemberHomeScreen, the member rows", () => {
  it("shows the recent games, the streak and the open ticket", () => {
    const html = render(member);
    expect(html).not.toContain("under-card");
    expect(html).toContain("Attendance");
    expect(html).toContain("4 in a row");
    expect(html).toContain("last 8 games");
    expect((html.match(/class="mark is-attended/g) ?? []).length).toBe(7);
    expect((html.match(/class="mark is-missed/g) ?? []).length).toBe(1);
    expect(html).toContain("Win a dollar today");
  });

  it("hides the ticket once it is consumed and never shows a total", () => {
    const html = render(member, { dailyPrizeAvailable: false });
    expect(html).not.toContain("Win a dollar today");
    expect(html).not.toMatch(/Your dollars|won so far|\$\d/);
  });

  it("offers the name upgrade only when it is on offer, and only to a member", () => {
    const usernameClaim = { currentUsername: "marlow.42", onOpen: () => undefined };
    expect(render(member)).not.toContain("Claim your member username");
    expect(render(member, { usernameClaim })).toContain("Choose a name to replace marlow.42");
    // A member at risk is a member: the name is theirs to choose too.
    expect(render(atRisk(), { usernameClaim })).toContain("Choose a name to replace marlow.42");
    for (const state of [devicehood, candidate, states.finishingRing(), suspended, states.removed()]) {
      expect(render(state, { usernameClaim }), state.stage).not.toContain("Choose a name to replace");
    }
  });

  it("shows the registration's quiet line, and no button for it", () => {
    const ready = states.finishingRegister();
    const line = "Your Polkadot app can't finish this yet. Update it and try again.";
    const html = render(ready, { membershipNote: line });
    expect(html).toContain("Your Polkadot app can&#x27;t finish this yet. Update it and try again.");
    expect(html).not.toContain("Finish becoming a member");
    expect(render(ready)).not.toContain("membership-note");
    // Above the next game, below the line under the card.
    expect(html.indexOf("membership-note")).toBeGreaterThan(html.indexOf("under-card"));
    expect(html.indexOf("membership-note")).toBeLessThan(html.indexOf("game-block"));
    // The name claim stays a member's: it appears once the card reads member.
    const usernameClaim = { currentUsername: "marlow.42", onOpen: () => undefined };
    expect(render(ready, { usernameClaim })).not.toContain("Claim your member username");
  });

  it("never renders the inline name claim form", () => {
    expect(render(member)).not.toContain("Claim this name");
    expect(render(devicehood)).not.toContain("Your new name");
  });
});

describe("MemberHomeScreen, at risk and suspended", () => {
  it("colours the next-game block and says what the game is for, for a member at risk who takes part", () => {
    const html = render(atRisk());
    expect(html).toContain("Membership at risk");
    // The fixture game sits far out from the real clock, so the line dates it.
    expect(html).toMatch(/Play (this|on) [^<]+ to keep it\./);
    expect(html).toContain("game-block is-at-risk");
    expect(html).toMatch(/data-testid="humanity-home" data-card-state="member" data-seat="playing" data-at-risk=""/);
    // the block names the game's date, as the chat card does, with no chip
    expect(html).not.toContain('class="chip');
    // the subtitle says which game keeps it, so the block draws no second line
    expect(html).not.toContain("to keep your Membership");
    expect(html).toContain("Missed the last game");
    expect(html).toContain("Win a dollar today");
    expect(html).not.toContain('class="home-sheet"');
  });

  it("offers a suspended member the way back", () => {
    const html = render(suspended, { game: game(false) });
    expect(html).toContain("Membership suspended");
    expect(html).toContain("Play games to rebuild your score. It can take more than one.");
    expect(html).toContain(ILL_BE_THERE);
    expect(html).not.toContain("Attendance");
    expect(html).not.toContain("Win a dollar today");
    expect(html).not.toContain("is-at-risk");
  });

  it("marks neither the block nor the home for a member in good standing", () => {
    const html = render(member);
    expect(html).not.toContain("is-at-risk");
    expect(html).not.toContain("data-at-risk");
    expect(html).not.toContain("to keep your Membership");
  });
});

describe("MemberHomeScreen, the standing in words", () => {
  const text = (html: string) => html.replace(/&#x27;/g, "'");
  /** The title and the line under the card. */
  const under = (state: HumanityCardState, extra: Partial<MemberHomeScreenProps> = {}) => {
    const html = text(render(state, extra));
    const strip = (part: string | undefined) => part?.replace(/<[^>]+>/g, "") ?? null;
    return [strip(html.match(/class="under-card-title"[^>]*>(.*?)<\/h1>/)?.[1]), strip(html.match(/class="under-card-sub"[^>]*>(.*?)<\/p>/)?.[1])];
  };

  it("tells a member who is out of the games that their Membership stands, and around when it can be removed", () => {
    const out = states.memberOut();
    if (!("seat" in out) || out.seat !== "out" || out.deadline?.aroundMs == null) throw new Error("fixture is out, with a date");
    expect(under(out)).toEqual([
      "You\u2019re out of the games",
      `Your Membership stands. Play a game before around ${formatAroundDate(out.deadline.aroundMs)} to keep it.`,
    ]);
    // No block time measured: no date, and none guessed.
    const undated = stateOf(read.member({ row: { score: 0 }, seat: OUT, seatPath: "free" }), TAKING_PART, { rules: { ...RULES, blockTimeMs: null } });
    expect(under(undated)).toEqual(["You\u2019re out of the games", "Your Membership stands. Play a game soon to keep it."]);
  });

  it("tells a member whose seat can be removed that anyone can now end it", () => {
    expect(under(states.memberRemovable())).toEqual([
      "Your Membership can be removed",
      "Anyone can now remove it. Play the next game to keep it.",
    ]);
  });

  it("says an account that cannot take a seat again cannot rejoin, and offers no sign-up", () => {
    const closed = states.memberOut({ seatPath: "ineligible" });
    expect(under(closed)).toEqual(["You can\u2019t rejoin the games on this account", "Your Membership stands until it is removed."]);
    const html = render(closed, { game: game(false) });
    expect(html).toContain("Next game");
    expect(html).not.toContain("cta-pill");
    const candidateClosed = stateOf(read.candidate({ row: { score: 0 }, seat: REMOVABLE, seatPath: "ineligible" }));
    expect(under(candidateClosed)).toEqual(["You can\u2019t rejoin the games on this account", null]);
    // a deposit route, or one not funded yet, is still a way back: the home does not close the door on it
    for (const seatPath of ["deposit", "unfunded"] as const) {
      expect(under(states.memberOut({ seatPath }))[0], seatPath).toBe("You\u2019re out of the games");
      expect(render(states.memberOut({ seatPath }), { game: game(false), participation: control(NO_CHOICE) })).toContain(ILL_BE_THERE);
    }
  });

  it("offers a member who is out the sign-up, the way back in, and no opt-out line", () => {
    // With no choice on record nothing signs for them: the button is theirs.
    const html = render(states.memberOut(), { game: game(false), participation: control(NO_CHOICE) });
    expect(html).toContain(ILL_BE_THERE);
    expect(html).toContain('data-seat="out"');
    expect(html).not.toContain("Opt out of Polkadot membership");
    expect(html).not.toContain("is-at-risk");
    // Their Membership stands: the ticket stays theirs.
    expect(html).toContain("Win a dollar today");
  });

  it("puts a candidate who is out of the games back at the start", () => {
    const out = stateOf(read.candidate({ row: { score: 0 }, seat: OUT, seatPath: "free" }));
    expect(under(out)).toEqual(["Back at the start", "Your progress reset. Play a game to start again."]);
  });

  it("says a suspended member whose score qualifies is being restored, and one out of the games plays first", () => {
    expect(under(states.restoring())).toEqual(["Restoring your Membership\u2026", "Your score already qualifies."]);
    // parked only at score 0: out of the games, it takes games first
    expect(under(states.restoring({ seat: OUT, seatPath: "free" }))).toEqual([
      "Membership suspended",
      "Play games to rebuild your score. It can take more than one.",
    ]);
    expect(under(suspended)).toEqual(["Membership suspended", "Play games to rebuild your score. It can take more than one."]);
  });

  it("tells a removed member their Membership has ended, with no game to show and no ticket", () => {
    const removed = states.removed();
    expect(under(removed)).toEqual([
      "Your Membership has ended",
      "This account was removed after a long time out of the games. It can\u2019t become a member again.",
    ]);
    // one who has stopped taking part: no game to show
    for (const choice of [OPTED_OUT, NO_CHOICE]) {
      const html = render(removed, { game: game(false), participation: control(choice) });
      expect(html).toContain('data-card-state="removed"');
      expect(html).not.toContain("game-block");
      expect(html).not.toContain("Next game");
      expect(html).not.toContain("cta-pill");
      expect(html).not.toContain("Opt out of");
      expect(html).not.toContain("Win a dollar today");
    }
  });

  it("shows a removed account no next game, whatever it chose: the line under the card explains the ending", () => {
    const removed = states.removed();
    const playing = { ...game(true), registrationEndsSeconds: now - 60, gameDateSeconds: now + 30, playEndsSeconds: now + 600 } as CurrentGameResult;
    mocks.nowSeconds.mockReturnValue(now);
    try {
      for (const [played, choice] of [[game(false), TAKING_PART], [game(true), TAKING_PART], [playing, TAKING_PART], [game(false), OPTED_OUT]] as const) {
        const html = render(removed, { game: played, participation: control(choice) });
        expect(html).toContain("Your Membership has ended");
        expect(html).not.toContain("game-block");
        expect(html).not.toContain("Next game");
        expect(html).not.toContain("Opt out of");
        expect(html).not.toContain("cta-pill");
        expect(html).not.toContain("Win a dollar today");
      }
    } finally {
      mocks.nowSeconds.mockImplementation(() => Math.floor(Date.now() / 1000));
    }
  });

  it("never says the words the standing retired", () => {
    const gone = /paused|on pause|pauses|Caution|Miss all|stays as it is|pick up where you left off|until you play again|until you pass a game/;
    const every = [notEnrolled, devicehood, candidate, states.finishingRegister(), states.finishingRing(), member, atRisk(), atRisk(SKIPPING),
      states.memberOut(), states.memberRemovable(), suspended, states.restoring(), states.removed()];
    for (const state of every) {
      expect(render(state, { participation: control(TAKING_PART) }).replace(/<[^>]+>/g, " "), state.stage).not.toMatch(gone);
    }
  });
});

describe("MemberHomeScreen card", () => {
  // The card is drawn only when the debug panel shows it.
  beforeEach(() => {
    mocks.cardHidden = false;
  });
  afterEach(() => {
    mocks.cardHidden = true;
  });

  it("renders the card interactive, with the glyph as the flip control", () => {
    const html = render(member, { qrPayload: "5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY" });
    // A member's card carries no stripe.
    expect(html).toMatch(/class="idcard [^"]*is-interactive/);
    expect(html).not.toMatch(/class="idcard [^"]*has-stripe/);
    expect(html).toContain("is-interactive");
    expect(html).toContain('aria-label="Flip the card"');
    expect(html).toContain("data-summon-ignore");
    expect(html).toContain("Scan from the Polkadot app to start a chat");
    expect(html).not.toContain("is-flipped");
  });

  it("marks every hint target and shows no hint until a visit picks one", () => {
    const usernameClaim = { currentUsername: "marlow.42", onOpen: () => undefined };
    const html = render(member, { usernameClaim, game: game(false), hints: { enabled: true } });
    expect(html).toContain('data-hint="card"');
    const person = render(candidate, { game: game(false), hints: { enabled: true } });
    expect(person).toContain('data-hint="register"');
    // a newcomer has no next-game block, so no tip points at its button
    expect(render(devicehood, { game: game(false), hints: { enabled: true } })).not.toContain('data-hint="register"');
    expect(render(candidate)).toContain('data-hint="stripe"');
    // The device card has no progress line (card-looks/README.md), so no tip points at one.
    expect(render(devicehood)).not.toContain('data-hint="stripe"');
    expect(html).not.toContain('role="tooltip"');
    expect(html).not.toContain("aria-describedby");
  });

  it("draws the back without a code when there is no payload", () => {
    const html = render(member, { qrPayload: null });
    expect(html).not.toContain("idcard-qr-relief");
    expect(html).not.toContain("Scan from the Polkadot app");
  });
});

describe("MemberHomeScreen, the sheet of a member at risk who sits the game out", () => {
  const SHEET = 'class="home-sheet"';
  const TITLE = "Missing this game suspends your Membership";
  const asked = { atRiskSheet: { enabled: true, persist: false } } as const;
  /** The home of a member at risk with this choice, their sign-up open. */
  const home = (choice: Participation, extra: Partial<MemberHomeScreenProps> = {}, overrides: ReadOverrides = {}) =>
    render(atRisk(choice, overrides), { game: game(false), participation: control(choice), ...asked, ...extra });

  it.each<[string, Participation, string]>([
    ["skips the game", SKIPPING, PLAY_AFTER_ALL],
    ["opted out", OPTED_OUT, ILL_JOIN_AGAIN],
  ])("lays the sheet over the home of a member at risk who %s, with one action and a way past", (_case, choice, button) => {
    const html = home(choice);
    expect(html).toContain(SHEET);
    const sheet = html.slice(html.indexOf(SHEET));
    expect(sheet).toContain(TITLE);
    expect(sheet).toContain("Play this game to keep your Membership.");
    expect((sheet.match(/<button[^>]*>[^<]*<\/button>/g) ?? []).map((b) => b.replace(/<[^>]+>/g, ""))).toEqual(["Take part again", "Not now"]);
    // The block keeps its own way back, and says nothing under it: the sheet says it.
    const block = html.slice(html.indexOf("game-block"), html.indexOf(SHEET));
    expect(block).toContain(button.replace(/'/g, "&#x27;"));
    expect(block).not.toContain("to keep your Membership");
    expect(html).toContain('data-seat="sitting-out"');
  });

  it("raises no sheet for a member at risk who takes part: the block's edge and its line say it", () => {
    const html = home(TAKING_PART);
    expect(html).not.toContain(SHEET);
    expect(html).not.toContain(TITLE);
    expect(html).toContain("game-block is-at-risk");
    expect(html).not.toContain("to keep your Membership");
  });

  it("raises no sheet for a member with no choice on record, and offers no I'll join again: a seat takes part", () => {
    const open = home(NO_CHOICE);
    expect(open).not.toContain(SHEET);
    expect(open).toContain(ILL_BE_THERE);
    const ahead = home(NO_CHOICE, { game: { kind: "no-game", gameIndex: 6, nextGame: { gameDateSeconds: now + DAY, registrationStartsSeconds: now + HOUR } } });
    expect(ahead).not.toContain(SHEET);
    expect(ahead).not.toContain(ILL_JOIN_AGAIN.replace(/'/g, "&#x27;"));
    expect(ahead).toContain("Membership at risk");
    // no act of theirs keeps them out: the subtitle says which game counts, and the block draws no second line
    expect(ahead).toMatch(/Play [^<]+ to keep it\./);
    expect(ahead).not.toContain("to keep your Membership");
  });

  it("raises no sheet for a member who is not at risk, whatever they chose", () => {
    for (const choice of [SKIPPING, OPTED_OUT]) {
      const html = render(states.member({}, choice), { game: game(false), participation: control(choice), ...asked });
      expect(html).not.toContain(SHEET);
    }
  });

  it("raises no sheet when not asked, with no choice to write to, or before a game they can act on", () => {
    expect(render(atRisk(SKIPPING), { game: game(false), participation: control(SKIPPING) })).not.toContain(SHEET);
    expect(render(atRisk(SKIPPING), { game: game(false), ...asked })).not.toContain(SHEET);
    expect(home(SKIPPING, { game: { kind: "no-game", gameIndex: 6, nextGame: { gameDateSeconds: now + DAY, registrationStartsSeconds: now + HOUR } } })).not.toContain(SHEET);
    expect(home(SKIPPING, { gamePending: true })).not.toContain(SHEET);
  });

  it("raises no sheet for a game taking part again cannot bring them into: they left it", () => {
    const left = { seat: { list: "players", registration: "Unregistered" } } as const;
    expect(home(TAKING_PART, {}, left)).not.toContain(SHEET);
  });

  it("raises no sheet for a member at risk who is out of the games: no miss is recorded there", () => {
    const html = home(SKIPPING, {}, { seat: OUT, seatPath: "free" });
    expect(html).not.toContain(SHEET);
    expect(html).not.toContain("is-at-risk");
  });

  it("says today on the day of the game, on the sheet and under the card", () => {
    // "Today" is wall-clock relative: pin midday so wall + 3h never crosses midnight.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 8, 17, 12));
    try {
      const wall = Math.floor(Date.now() / 1000);
      const today: CurrentGameResult = {
        ...(game(false) as Extract<CurrentGameResult, { kind: "game" }>),
        gameDateSeconds: wall + 3 * HOUR,
        registrationEndsSeconds: wall + HOUR,
        playEndsSeconds: wall + HOUR + 300,
        phase: { label: "registration", nextDeadlineSeconds: wall + HOUR, secondsRemaining: HOUR },
      };
      const html = home(SKIPPING, { game: today });
      expect(html.slice(html.indexOf(SHEET))).toContain("Play today to keep your Membership.");
      expect(html).toContain("Play today to keep it.");
      expect(home(TAKING_PART, { game: today })).toContain("Play today to keep it.");
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("MemberHomeScreen vocabulary", () => {
  it("keeps the chain's words off every state", () => {
    const every: HumanityCardState[] = [
      notEnrolled,
      devicehood,
      candidate,
      states.finishingRing(),
      member,
      atRisk(),
      states.memberOut(),
      states.memberRemovable(),
      suspended,
      states.restoring(),
      states.removed(),
    ];
    // "score" is the draft's own word for a suspended member (words-draft.md), and stays off everyone else.
    const banned = /devicehood|personhood|\blite\b|wallet|meet in person|prize draws|\u2014/i;
    const scoreless = (state: HumanityCardState) => state.stage !== "suspended";
    for (const state of every) {
      const html = render(state);
      const text = html.replace(/<[^>]+>/g, " ");
      expect(text, state.stage).not.toMatch(banned);
      if (scoreless(state)) expect(text, state.stage).not.toMatch(/score/i);
      // What a screen reader or a hover reads is copy too.
      const attributes = [...html.matchAll(/(?:aria-label|title)="([^"]*)"/g)].map((m) => m[1]).join(" | ");
      expect(attributes, state.stage).not.toMatch(banned);
    }
  });
});

describe("MemberHomeScreen, registering from here", () => {
  it("offers a candidate with no choice the registration, and promises no sign-up on open", () => {
    const signUp = { register: () => undefined, registering: false, registeringLabel: null, error: null };
    const html = render(candidate, { game: game(false), signUp });
    expect(html).not.toContain("when you open Humanity");
    expect(html).toContain(ILL_BE_THERE);
    expect(html).toContain('data-hint="register"');
    expect(html.replace(/<[^>]+>/g, " ")).not.toMatch(/Reserve|seat/i);
  });

  it("tells a seated member who takes part they are going, before any sign-up landed, with the opt-out under it, and no sign-up button", () => {
    const signUp = { register: () => undefined, registering: false, registeringLabel: null, error: null };
    // a seat with no act on record takes part; the worker has not tried this game yet
    const html = render(member, { game: game(false), signUp, participation: control({ state: "taking-part", game: "none" }) });
    expect(html).toContain(GOING);
    expect(html).not.toContain(ILL_BE_THERE);
    expect(html).toContain(OPT_OUT);
  });

  it("shows the chat card's busy face while the sign-up is in flight, whatever step it is on, a newcomer's too", () => {
    for (const registeringLabel of [null, "Getting your seat ready…"]) {
      const signUp = { register: () => undefined, registering: true, registeringLabel, error: null };
      const html = render(devicehood, { game: game(false), signUp });
      const block = html.slice(html.indexOf('class="card-block game-block'));
      expect(block).toContain(GOING);
      expect(block).not.toContain("Registering…");
      expect(block).not.toContain("Getting your seat ready…");
      expect(block.slice(0, block.indexOf("</section>"))).not.toContain("<button");
      expect(html).not.toContain('data-testid="become-member"');
    }
  });

  it("shows a failed sign-up under I'll be there", () => {
    const signUp = {
      register: () => undefined,
      registering: false,
      registeringLabel: null,
      error: "You cancelled the approval.",
    };
    const html = render(candidate, { game: game(false), signUp });
    expect(html).toContain("You cancelled the approval.");
  });
});

describe("MemberHomeScreen, the game a member at risk must play, in calendar days", () => {
  // Thursday 17 September 2026, 10:00 local.
  const thursday = new Date(2026, 8, 17, 10).getTime() / 1000;
  const openOn = (gameDateSeconds: number, registered = false): CurrentGameResult =>
    ({
      ...game(registered),
      gameDateSeconds,
      registrationEndsSeconds: gameDateSeconds - HOUR,
      playEndsSeconds: gameDateSeconds - HOUR + 300,
      phase: { label: "registration", nextDeadlineSeconds: gameDateSeconds - HOUR, secondsRemaining: HOUR },
    }) as CurrentGameResult;
  function renderAt(state: HumanityCardState, gameDateSeconds: number, registered = false): string {
    mocks.nowSeconds.mockReturnValue(thursday);
    try {
      return render(state, {
        game: openOn(gameDateSeconds, registered),
        atRiskSheet: { enabled: true, persist: false },
      });
    } finally {
      mocks.nowSeconds.mockImplementation(() => Math.floor(Date.now() / 1000));
    }
  }

  it("names the game's day by the calendar", () => {
    const saturday = new Date(2026, 8, 19, 19).getTime() / 1000;
    const weekday = new Date(saturday * 1000).toLocaleDateString(undefined, { weekday: "long" });
    const later = renderAt(atRisk(), saturday);
    expect(later).toContain(`Play this ${weekday} to keep it.`);
    // Tomorrow evening is 33 hours out, and still reads as tomorrow.
    const tomorrow = renderAt(atRisk(), new Date(2026, 8, 18, 19).getTime() / 1000);
    expect(tomorrow).toContain("Play tomorrow to keep it.");
  });

  it("says today on the game's day, under the card and only there", () => {
    const html = renderAt(atRisk(), new Date(2026, 8, 17, 19).getTime() / 1000);
    expect(html).toContain("Play today to keep it.");
    expect(html).not.toContain("to keep your Membership");
    expect(html).not.toContain('class="home-sheet"');
  });

  it("says the same to a member who is already on the game", () => {
    const html = renderAt(atRisk(), new Date(2026, 8, 17, 19).getTime() / 1000, true);
    expect(html).toContain("Play today to keep it.");
    expect(html).toContain(GOING.replace(/'/g, "&#x27;"));
  });

  it("says nothing of it to a member in good standing playing the same game", () => {
    const html = renderAt(member, new Date(2026, 8, 17, 19).getTime() / 1000);
    expect(html).not.toContain("home-sheet");
    expect(html).not.toContain("to keep");
  });

  it("dates a game a week out rather than naming this week's weekday", () => {
    const nextThursday = new Date(2026, 8, 24, 19).getTime() / 1000;
    const html = renderAt(atRisk(), nextThursday);
    expect(html).not.toMatch(/Play this [^g]/);
    expect(html).toMatch(/Play on [^<]+ to keep it\./);
  });

  it("names the game the chain runs, not the one after it, once its sign-up shut without them: that one is the miss", () => {
    mocks.nowSeconds.mockReturnValue(thursday);
    try {
      const shut = {
        ...openOn(new Date(2026, 8, 17, 19).getTime() / 1000),
        registrationEndsSeconds: thursday - HOUR,
        nextGame: { gameDateSeconds: new Date(2026, 8, 24, 19).getTime() / 1000, registrationStartsSeconds: new Date(2026, 8, 24, 18).getTime() / 1000 },
      } as CurrentGameResult;
      const html = render(atRisk(), { game: shut, atRiskSheet: { enabled: true, persist: false } });
      // the block has moved on to next week's game, the line under the card has not, and it can
      // no longer be joined: the line names it by its start, as the chat's card does, and says what missing it does
      expect(html).toContain(`You\u2019re not in the ${formatCardClock(new Date(2026, 8, 17, 19).getTime() / 1000)} game. Missing it suspends your Membership.`);
      expect(html).not.toMatch(/Play on [^<]+ to keep it\./);
    } finally {
      mocks.nowSeconds.mockImplementation(() => Math.floor(Date.now() / 1000));
    }
  });

  it("names no day once the chain runs no game and none is ahead", () => {
    const html = render(atRisk(), { game: { kind: "no-game", gameIndex: 6, nextGame: null } });
    expect(html).toContain("Play the next game to keep it.");
    expect(html).not.toContain("to keep your Membership");
  });

  it("names the running game's day once its sign-up shut without them, with no game after it", () => {
    mocks.nowSeconds.mockReturnValue(thursday);
    try {
      const closed = {
        ...openOn(new Date(2026, 8, 17, 19).getTime() / 1000),
        registrationEndsSeconds: thursday - HOUR,
        playEndsSeconds: new Date(2026, 8, 17, 19, 20).getTime() / 1000,
      } as CurrentGameResult;
      const html = render(atRisk(), { game: closed, atRiskSheet: { enabled: true, persist: false } });
      expect(html).toContain(`You\u2019re not in the ${formatCardClock(new Date(2026, 8, 17, 19).getTime() / 1000)} game. Missing it suspends your Membership.`);
      expect(html).not.toContain("to keep your Membership");
      expect(html).not.toContain("home-sheet");
    } finally {
      mocks.nowSeconds.mockImplementation(() => Math.floor(Date.now() / 1000));
    }
  });
});

describe("MemberHomeScreen, a game that shut without an at-risk member, once played", () => {
  it("names the game after it again: the miss is the chain's to record, and the line no longer names a day gone by", () => {
    const thursday = new Date(2026, 8, 17, 10).getTime() / 1000;
    const nextThursday = new Date(2026, 8, 24, 19).getTime() / 1000;
    mocks.nowSeconds.mockReturnValue(thursday);
    try {
      // played this morning, scoring still on: reporting past its last turn
      const played = {
        ...game(false),
        gameDateSeconds: thursday - 2 * HOUR,
        registrationEndsSeconds: thursday - 3 * HOUR,
        playEndsSeconds: thursday - HOUR,
        phase: { label: "reporting", nextDeadlineSeconds: thursday + HOUR, secondsRemaining: HOUR },
        nextGame: { gameDateSeconds: nextThursday, registrationStartsSeconds: nextThursday - HOUR },
      } as CurrentGameResult;
      const html = render(atRisk(), { game: played, atRiskSheet: { enabled: true, persist: false } });
      expect(html).not.toContain("Missing the game");
      expect(html).toMatch(/Play on [^<]+ to keep it\./);
    } finally {
      mocks.nowSeconds.mockImplementation(() => Math.floor(Date.now() / 1000));
    }
  });
});

describe("MemberHomeScreen, the suspended card", () => {
  it("punches the member's own card through, rather than fading it", () => {
    mocks.cardHidden = false;
    try {
      const html = render(suspended);
      expect(html).toMatch(/class="idcard [^"]*\bhas-cut\b/);
      expect(html).toContain("--punch-mask:");
      expect(html).toContain('data-rank="fresh"');
      expect(render(member)).not.toContain("has-cut");
      // A Membership that ended is cut the same way.
      expect(render(states.removed())).toMatch(/class="idcard [^"]*\bhas-cut\b/);
    } finally {
      mocks.cardHidden = true;
    }
  });
});

describe("MemberHomeScreen, the card toggle", () => {
  it("draws no card by default: the host's Pocket card is the card", () => {
    const html = render(candidate, { game: game(false) });
    expect(html).not.toContain("idcard");
    expect(html).not.toContain('data-hint="card"');
    expect(html).not.toContain('data-hint="stripe"');
    expect(html).toContain("Next game");
  });

  it("draws its own card, face up with its back hidden, when the panel shows it", () => {
    mocks.cardHidden = false;
    try {
      const html = render(member, { game: game(false) });
      expect(html).toContain('aria-label="Flip the card"');
      expect(html).toContain('class="idcard-back" aria-hidden="true"');
    } finally {
      mocks.cardHidden = true;
    }
  });
});

describe("MemberHomeScreen, end-to-end hooks", () => {
  it("marks the home column and the card with the card's state and owner", () => {
    mocks.cardHidden = false;
    try {
      const owner = "5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY";
      const html = render(candidate, { ownerAccount: owner });
      expect(html).toMatch(/class="body-col member-home-col"[^>]*data-testid="humanity-home" data-card-state="candidate"/);
      expect(html).toContain('data-testid="membership-card"');
      expect((html.match(/data-card-state="candidate"/g) ?? []).length).toBe(2);
      expect(html).toContain(`data-account="${owner}"`);
      expect(render(member)).not.toContain("data-account");
    } finally {
      mocks.cardHidden = true;
    }
  });
});

describe("MemberHomeScreen, leaving a game the chain holds the player for", () => {
  const leave = (overrides: Partial<LeaveGameControl> = {}): LeaveGameControl => ({ leave: vi.fn(), leaving: false, error: null, gameIndex: null, left: false, ...overrides });
  const COST = { stage: "member", suspends: false, missesLeft: 2, then: "suspended" } as const;
  const LEAVE_WORDS = "You can miss 2 more before your Membership is suspended.";

  it("words Take a break? as leaving the game while its sign-up is open and the player is on its list", () => {
    const html = render(member, { game: game(true), participation: control(TAKING_PART), leave: leave(), missCost: COST });
    expect(html).toContain(LEAVE_GAME);
    expect(html).toContain(LEAVE_WORDS);
  });

  it("keeps the plain words where there is nothing to leave: not on the list, or its sign-up shut", () => {
    const shut = { ...game(true), registrationEndsSeconds: now - 60, phase: { label: "shuffle", nextDeadlineSeconds: now + HOUR, secondsRemaining: HOUR } } as CurrentGameResult;
    for (const played of [game(false), shut]) {
      const html = render(member, { game: played, participation: control(TAKING_PART), leave: leave(), missCost: COST });
      expect(html).not.toContain(LEAVE_GAME);
    }
    // a fixture with no way to send it says nothing of leaving
    expect(render(member, { game: game(true), participation: control(TAKING_PART), missCost: COST })).not.toContain(LEAVE_GAME);
  });

  it("says when the chain did not take the player off the game, while it still holds them", () => {
    const failed = leave({ error: LEAVE_GAME_FAILED, gameIndex: 7 });
    expect(render(member, { game: game(true), participation: control({ state: "skipping-held" }), leave: failed })).toContain(LEAVE_GAME_FAILED);
    // off the list after all, or about another game: nothing to say
    expect(render(member, { game: game(false), participation: control({ state: "skipping" }), leave: failed })).not.toContain(LEAVE_GAME_FAILED);
    expect(render(member, { game: game(true), participation: control({ state: "skipping-held" }), leave: leave({ error: LEAVE_GAME_FAILED, gameIndex: 6 }) })).not.toContain(LEAVE_GAME_FAILED);
    // back in after all: the failure no longer stands
    expect(render(member, { game: game(true), participation: control(TAKING_PART), leave: failed })).not.toContain(LEAVE_GAME_FAILED);
  });

  it("warns a member restored a moment ago, the key still waiting on the ring, as a member at risk: the pallet suspends them the same way", () => {
    const restored = stateOf(read.atRisk({ ring: "onboarding" }), TAKING_PART);
    expect(restored).toMatchObject({ stage: "finishing", step: "ring", atRisk: true });
    const html = render(restored, { game: game(false), participation: control(TAKING_PART) });
    expect(html).toMatch(/under-card-sub">Play [^<]+ to keep it\./);
    expect(html).toMatch(/game-block is-at-risk/);
    // what a miss costs is a member's
    expect(render(restored, { game: game(true), participation: control(TAKING_PART), leave: leave(), missCost: { stage: "member", suspends: true } })).toContain(
      "Missing this game suspends your Membership.",
    );
  });

  it("offers an at-risk member no way back into a game they are leaving, while the leave is on its way and once it landed", () => {
    const held = { state: "skipping-held" } as const;
    const sheet = { atRiskSheet: { enabled: true, persist: false } } as const;
    // no leave of theirs: the sheet and Play after all ask them back in
    const asked = render(atRisk(held), { game: game(true), participation: control(held), leave: leave(), ...sheet });
    expect(asked).toContain(TAKE_PART_AGAIN);
    expect(asked).toContain(PLAY_AFTER_ALL);
    // on its way, landed with the game read before it, and landed with the game read after it and the card not yet
    for (const [read, standing, leaving] of [
      [game(true), held, leave({ leaving: true, gameIndex: 7 })],
      [game(true), held, leave({ left: true, gameIndex: 7 })],
      [game(false), { state: "skipping" }, leave({ left: true, gameIndex: 7 })],
    ] as const) {
      const html = render(atRisk(standing), { game: read, participation: control(standing), leave: leaving, ...sheet });
      expect(html).not.toContain(TAKE_PART_AGAIN);
      expect(html).not.toContain(PLAY_AFTER_ALL);
    }
  });

  it("offers the leave again under the failure, and under a sit-out the chain still holds", () => {
    const failed = render(member, { game: game(true), participation: control({ state: "opted-out-held" }), leave: leave({ error: LEAVE_GAME_FAILED, gameIndex: 7 }) });
    expect(failed).toContain(LEAVE_GAME_FAILED);
    expect(failed).toContain(LEAVE_GAME_RETRY);
    // a skip with no leave of its own (a sign-up that landed after it): still on the list
    for (const state of ["skipping-held", "opted-out-held"] as const) {
      const owed = render(member, { game: game(true), participation: control({ state }), leave: leave() });
      expect(owed).toContain(LEAVE_GAME_OWED);
      expect(owed).toContain(LEAVE_GAME_RETRY);
    }
    // nothing while the leave is on its way or done, off the list, the sign-up shut, or taking part
    const shut = { ...game(true), registrationEndsSeconds: now - 60, phase: { label: "shuffle", nextDeadlineSeconds: now + HOUR, secondsRemaining: HOUR } } as CurrentGameResult;
    for (const [played, standing, control_] of [
      [game(true), { state: "skipping-held" }, leave({ leaving: true, gameIndex: 7 })],
      [game(true), { state: "skipping-held" }, leave({ left: true, gameIndex: 7 })],
      [game(false), { state: "skipping" }, leave()],
      [shut, { state: "skipping-held" }, leave()],
      [game(true), TAKING_PART, leave()],
    ] as const) {
      const html = render(member, { game: played, participation: control(standing), leave: control_ });
      expect(html).not.toContain(LEAVE_GAME_OWED);
      expect(html).not.toContain(LEAVE_GAME_RETRY);
    }
  });
});
