// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/** The line under the card, per standing: the ladder's words, never the
 *  chain's. Members in good standing get no line at all; the card and the
 *  rows say it. The standing words are the draft's
 *  (.claude/plans/standing/words-draft.md, "Humanity home"), letter for
 *  letter, which the Jollity chat says for the same thing. */
import { describe, expect, it } from "vitest";

import {
  atRiskGameNote,
  cardStatusLabel,
  firstGameConfirmedNote,
  homeAmbient,
  homeSub,
  homeTitle,
  mayClaimDaily,
} from "@features/card/domain/card-journey-hints.ts";
import { restoring } from "@individuality/standing";
import { cardStateTag, type HumanityCardState } from "@humanity/shared/card/humanity-card-state.ts";

import { OPTED_OUT, OUT, read, REMOVABLE, RULES, SKIPPING, state, stateOf, TAKING_PART } from "../../../support/card-states.ts";

/** Out of the games on an account that cannot take a seat again. */
const CLOSED = { seat: OUT, seatPath: "ineligible" } as const;
const candidateOut = (seatPath: "free" | "ineligible") => stateOf(read.candidate({ row: { score: 0 }, seat: OUT, seatPath }));
/** Suspended with a score at the threshold, but out of the games: unreachable on the runtime (a seat is parked only at score 0), read as needing games. */
const readyButOut = () => stateOf(read.suspended({ row: { score: 10 }, seat: OUT, seatPath: "free" }));
/** Recognized by the score, the key suspended in the ring: not the score's doing. */
const administrative = () => stateOf(read.member({ ring: "suspended" }));

const line = (card: HumanityCardState, context?: Parameters<typeof homeSub>[1]) => [homeTitle(card), homeSub(card, context)];

describe("homeTitle and homeSub", () => {
  it("tells a person what to do and what it brings, in one line each", () => {
    expect(line(state.devicehood())).toEqual(["Become a member", "Play the weekly game to become a member."]);
  });

  it("holds a not-enrolled card as a wait, not a task", () => {
    expect(homeTitle(state.notEnrolled())).toBe("Your card isn\u2019t ready yet");
    expect(homeSub(state.notEnrolled())).toContain("Polkadot app");
  });

  it("gives members in good standing no title or subtitle, whatever their streak or their choice", () => {
    const quiet = [
      state.member(),
      state.member({ row: { streak: { tag: "Absent", count: 1 } } }),
      state.member({}, SKIPPING),
      state.member({}, OPTED_OUT),
      state.finishingRegister(),
      state.finishingRing(),
    ];
    for (const card of quiet) expect(line(card), cardStateTag(card)).toEqual([null, null]);
  });

  it("names the day a member at risk can keep it, when there is one", () => {
    const atRisk = state.atRisk();
    expect(homeTitle(atRisk)).toBe("Membership at risk");
    expect(homeSub(atRisk, { when: "this Saturday" })).toBe("Play this Saturday to keep it.");
    // the game the chain runs shut without them: named by its start, as the chat's card names it
    expect(homeSub(atRisk, { when: "today", shutAt: "23:00" })).toBe("You\u2019re not in the 23:00 game. Missing it suspends your Membership.");
    expect(homeSub(atRisk, { shutAt: "11:00 PM" })).toBe("You\u2019re not in the 11:00 PM game. Missing it suspends your Membership.");
    expect(homeSub(atRisk, { when: "today" })).toBe("Play today to keep it.");
    expect(homeSub(atRisk, { when: "tomorrow" })).toBe("Play tomorrow to keep it.");
    expect(homeSub(atRisk)).toBe("Play the next game to keep it.");
    // off the game's list: only a miss is left, as the chat says it
    expect(homeSub(atRisk, { when: "today", left: true })).toBe("Missing this game suspends your Membership.");
    // The same for one who sits the game out: the sheet, not the line, asks them.
    expect(line(state.atRisk({}, SKIPPING))).toEqual(["Membership at risk", "Play the next game to keep it."]);
  });

  it("tells a member who is out of the games that the Membership stands, and around when it can end", () => {
    const out = state.memberOut();
    expect(homeTitle(out)).toBe("You\u2019re out of the games");
    expect(homeSub(out, { removalDate: "12 March" })).toBe("Your Membership stands. Play a game before around 12 March to keep it.");
    // No date from the chain: never a guessed one.
    expect(homeSub(out)).toBe("Your Membership stands. Play a game soon to keep it.");
    // Out says it, whether or not the next miss would suspend.
    expect(homeTitle(stateOf(read.atRisk({ seat: OUT, seatPath: "free" })))).toBe("You\u2019re out of the games");
  });

  it("tells a member who can be removed that anyone can end it now", () => {
    expect(line(state.memberRemovable(), { removalDate: "12 March" })).toEqual([
      "Your Membership can be removed",
      "Anyone can now remove it. Play the next game to keep it.",
    ]);
  });

  it("says so when the account cannot take a seat again, and offers no way back", () => {
    const title = "You can\u2019t rejoin the games on this account";
    expect(line(state.memberOut(CLOSED))).toEqual([title, "Your Membership stands until it is removed."]);
    expect(line(state.memberRemovable({ seatPath: "ineligible" }))).toEqual([title, "Your Membership stands until it is removed."]);
    expect(line(candidateOut("ineligible"))).toEqual([title, null]);
    expect(line(stateOf(read.suspended(CLOSED)))).toEqual([title, "Your Membership stays suspended."]);
  });

  it("tells a suspended member the way back: games, or the restore on its way", () => {
    expect(line(state.suspended())).toEqual(["Membership suspended", "Play games to rebuild your score. It can take more than one."]);
    expect(line(state.restoring())).toEqual(["Restoring your Membership\u2026", "Your score already qualifies."]);
    // a parked suspended member takes games first, whatever the row says: no line waits on a sign-up
    expect(line(readyButOut())).toEqual(["Membership suspended", "Play games to rebuild your score. It can take more than one."]);
    // Sitting out is still a seat among the players: the restore goes all the same.
    expect(homeTitle(stateOf(read.suspended({ row: { score: 10 } }), OPTED_OUT))).toBe("Restoring your Membership\u2026");
  });

  it("promises a suspension the score did not cause neither games nor a restore", () => {
    expect(administrative()).toMatchObject({ stage: "suspended", cause: "administrative" });
    expect(line(administrative())).toEqual(["Membership suspended", null]);
  });

  it("tells a removed person it is over on this account, without saying how", () => {
    expect(line(state.removed())).toEqual([
      "Your Membership has ended",
      "This account was removed after a long time out of the games. It can\u2019t become a member again.",
    ]);
  });

  it("sends a candidate who is out of the games back to the start", () => {
    expect(line(candidateOut("free"))).toEqual(["Back at the start", "Your progress reset. Play a game to start again."]);
  });

  const everyone = (): HumanityCardState[] => [
    state.notEnrolled(),
    state.devicehood(),
    state.candidate(1, 8),
    candidateOut("free"),
    state.finishingRegister(),
    state.member(),
    state.atRisk(),
    state.memberOut(),
    state.memberOut(CLOSED),
    state.memberRemovable(),
    state.suspended(),
    state.restoring(),
    readyButOut(),
    administrative(),
    state.removed(),
  ];

  it("never uses the chain's words or the sales pitch", () => {
    for (const card of everyone()) {
      const text = `${homeTitle(card) ?? ""} ${homeSub(card, { when: "Saturday", removalDate: "12 March" }) ?? ""}`;
      expect(text, cardStateTag(card)).not.toMatch(/devicehood|personhood|lite|chain|wallet|silver|warm|free|minutes|archiv|kick/i);
    }
  });

  it("never says a word the standing retired", () => {
    for (const card of everyone()) {
      const text = [homeTitle(card), homeSub(card, { when: "Saturday", removalDate: "12 March" }), cardStatusLabel(card)].join(" ");
      expect(text, cardStateTag(card)).not.toMatch(/paus|caution|miss all|stays as it is|pick up where you left off|until you play again|until you pass a game/i);
    }
  });
});

describe("the candidate line", () => {
  /** A candidate on a streak of `streak`, whose next game adds `streak + 1` points. */
  const candidate = (score: number, streak: number) =>
    stateOf(read.candidate({ row: { score, streak: { tag: "Attended", count: streak } } }), TAKING_PART, {
      rules: { ...RULES, personhoodThreshold: 5 },
    });

  it("counts down only when one game is left", () => {
    const one = candidate(4, 0);
    expect(one).toMatchObject({ stage: "candidate", gamesToMembership: 1 });
    expect(line(one)).toEqual(["Almost a member", "One more game to go."]);
    const more = candidate(0, 0);
    expect((more as { gamesToMembership: number }).gamesToMembership).toBeGreaterThan(1);
    expect(line(more)).toEqual(["On your way", "Each game counts toward membership."]);
  });

  it("counts by the streak, not one point a game", () => {
    // Score 1 of 5 on a streak of 3: the next game adds 4, not 1, so this
    // person is one game away. Asking whether `score + 1` cleared the
    // threshold said otherwise and told them to keep playing.
    expect(homeSub(candidate(1, 3))).toBe("One more game to go.");
  });
});

describe("the lines under the game block", () => {
  it("promises a first-timer the change and nothing more", () => {
    expect(firstGameConfirmedNote()).toBe("Your card updates after you play.");
  });

  it("tells a member at risk who takes part what this game keeps, and says today on the day", () => {
    expect(atRiskGameNote(false)).toBe("Play this game to keep your Membership.");
    expect(atRiskGameNote(true)).toBe("Play today to keep your Membership.");
  });
});

describe("restoring", () => {
  it("is a suspended member whose restore is sent: the score qualifies and the seat is among the players", () => {
    expect(restoring(state.restoring())).toBe(true);
    expect(restoring(state.suspended())).toBe(false);
    expect(restoring(readyButOut())).toBe(false);
    expect(restoring(administrative())).toBe(false);
    expect(restoring(state.member())).toBe(false);
  });
});

describe("mayClaimDaily", () => {
  it("lets whoever still holds Membership claim, whatever their seat", () => {
    const holders = [
      state.member(),
      state.member({}, SKIPPING),
      state.member({}, OPTED_OUT),
      state.atRisk(),
      state.memberOut(),
      state.memberOut(CLOSED),
      state.memberRemovable(),
      stateOf(read.member({ row: null, seat: { list: "none" } })),
    ];
    for (const card of holders) expect(mayClaimDaily(card), JSON.stringify(card)).toBe(true);
  });

  it("keeps finishing in, both steps, as before", () => {
    expect(mayClaimDaily(state.finishingRegister())).toBe(true);
    expect(mayClaimDaily(state.finishingRing())).toBe(true);
  });

  it("refuses a suspended or removed person, and everyone before Membership", () => {
    const refused = [
      state.suspended(),
      state.restoring(),
      readyButOut(),
      administrative(),
      state.removed(),
      state.candidate(),
      candidateOut("free"),
      state.devicehood(),
      state.notEnrolled(),
    ];
    for (const card of refused) expect(mayClaimDaily(card), JSON.stringify(card)).toBe(false);
  });
});

describe("homeAmbient", () => {
  it("warms the home for a member at risk who still plays, and greys it once the Membership is suspended or over", () => {
    expect(homeAmbient(state.atRisk())).not.toBe(homeAmbient(state.member()));
    // Out of the games no miss is recorded: the member's own light.
    expect(homeAmbient(stateOf(read.atRisk({ seat: OUT })))).toBe(homeAmbient(state.member()));
    expect(homeAmbient(state.suspended())).toBe(homeAmbient(state.removed()));
    expect(homeAmbient(state.finishingRing())).toBe(homeAmbient(state.member()));
  });
});

describe("cardStatusLabel", () => {
  it("names every standing in the ladder's words, for assistive tech only", () => {
    const cases: [HumanityCardState, string][] = [
      [state.notEnrolled(), "Not ready yet"],
      [state.devicehood(), "Person"],
      [state.candidate(1, 8), "Candidate"],
      [candidateOut("free"), "Candidate"],
      [state.finishingRegister(), "Member"],
      [state.finishingRing(), "Member"],
      [state.member(), "Member"],
      [state.atRisk(), "Member, at risk"],
      [state.memberOut(), "Member, not playing"],
      [stateOf(read.atRisk({ seat: OUT })), "Member, not playing"],
      [state.memberRemovable(), "Member, can be removed"],
      [stateOf(read.member({ seat: REMOVABLE })), "Member, can be removed"],
      [state.suspended(), "Member, suspended"],
      [state.restoring(), "Member, restoring"],
      [readyButOut(), "Member, suspended"],
      [state.removed(), "Membership ended"],
    ];
    for (const [card, label] of cases) expect(cardStatusLabel(card), JSON.stringify(card)).toBe(label);
  });
});
