// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import { describe, expect, it } from 'vitest';
import { bookWaitSaid, judgeAttendance, judgeHumanityPage, judgeDrawWalk, judgeMeeting, judgeMinted, judgePieces, judgeScarcity, lastWhere, newMeeting, noteDebugLog, noteScreen, scarcityNames, type Credit, type DrawPart, type Standing } from '../previewnet-poc/flow-rules.ts';

// Facts as Paseo Next V2 held them on 30 November 2026 (ci/paseo-facts.mts), for games the bots played.
const credit = (awardedAt: string, state: Credit['state'] = 'claimable'): Credit => ({ hash: '0x7d922e35', awardBlock: 3758361, awardedAt, state });
const draw = (over: Partial<DrawPart>): DrawPart => ({ game: 384, airdropIndex: 0, eventId: '0x706f703a', drawExists: true, phase: null, tickets: 3, winnersListed: 2, ticket: null, listedWinner: false, claim: {}, ...over });

describe("the book's pieces against the chain's credits", () => {
  it('passes when each credit of the game is a piece (game 385, the Android bot: 2 and 2)', () => {
    expect(judgePieces(2, [credit('2026-11-30T10:02:24.000Z'), credit('2026-11-30T10:02:24.000Z')], 385)).toEqual([]);
  });
  it('fails on a book with fewer pieces than credits (game 383: the page said 2, the chain holds 4)', () => {
    const wrong = judgePieces(2, [1, 2, 3, 4].map(() => credit('2026-11-29T14:02:24.000Z')), 383);
    expect(wrong).toHaveLength(1);
    expect(wrong[0]).toContain('shows 2 pieces for game 383, the chain awarded her 4 credits');
  });
  it('takes ten pieces for a game that earned more (the screen lays out ten at most)', () => {
    const twelve = Array.from({ length: 12 }, () => credit('2026-11-27T11:02:24.000Z'));
    expect(judgePieces(10, twelve, 376)).toEqual([]);
    expect(judgePieces(9, twelve, 376)[0]).toContain('the screen lays out 10');
  });
  it('passes on an empty book for a game that earned nothing (game 378)', () => {
    expect(judgePieces(0, [], 378)).toEqual([]);
  });
});

describe('the open book in words', () => {
  it('says what came while the book lay open, and what the bubble had counted', () => {
    expect(bookWaitSaid({ pieces: 4, piecesAtOpen: 2, found: 2, bookOpenMs: 45_300 })).toBe('the book lay open 45 s: 2 pieces in the screen\'s list at first, 4 pieces at the end; the bubble\'s line last said "Found 2"');
  });
  it('says so when nothing changed, and when the line was never read', () => {
    expect(bookWaitSaid({ pieces: 1, piecesAtOpen: 1, found: null, bookOpenMs: 45_000 })).toBe('the book lay open 45 s: 1 piece in the screen\'s list from first to last; the bubble\'s line was not read');
    expect(bookWaitSaid({ pieces: 3, piecesAtOpen: 3, found: 0, bookOpenMs: 44_600 })).toContain('last said "Finding your collectables"');
  });
  it('says that the cover was taken at once when the book was not kept open (the walk before 30 November 2026)', () => {
    expect(bookWaitSaid({ pieces: 2, piecesAtOpen: 2, found: 2, bookOpenMs: 0 })).toBe('the book\'s cover was taken as soon as it lay still, with 2 pieces in the screen\'s list; the bubble\'s line last said "Found 2"');
  });
});

describe("the draw's page against her ticket on chain", () => {
  it('wants the coin from a person with a ticket (game 384, a runner\'s new person)', () => {
    const part = draw({ ticket: '0x224d5b2cb86b90923ac2f32c717389d96a71556c18d413967f49137188ee5aa7', listedWinner: true });
    expect(judgeDrawWalk(part, { coin: 'went-in', hold: 'not-offered' })).toEqual([]);
    expect(judgeDrawWalk(part, { coin: 'not-asked', hold: 'went-on' })[0]).toContain('never asked for her coin');
  });
  it('wants no coin from a person without one (game 385, both local bots: 6 tickets, none hers)', () => {
    const part = draw({ game: 385, tickets: 6, winnersListed: 3 });
    expect(judgeDrawWalk(part, { coin: 'not-asked', hold: 'went-on' })).toEqual([]);
    expect(judgeDrawWalk(part, { coin: 'went-in', hold: 'not-offered' })[0]).toContain('holds no ticket');
  });
  it('wants no coin in a game without a draw', () => {
    expect(judgeDrawWalk(draw({ drawExists: false, tickets: 0, winnersListed: 0 }), { coin: 'not-asked', hold: 'not-offered' })).toEqual([]);
    expect(judgeDrawWalk(draw({ drawExists: false, tickets: 0, winnersListed: 0 }), { coin: 'stayed', hold: 'not-offered' })[0]).toContain('has no draw on chain');
  });
});

describe('her attendance as the score keeps it', () => {
  const standing = (participant: Standing['participant']): Standing => ({ at: 3792351, state: 'Candidate', participant });
  it('fails for a bot the others voted out (game 385, the Android bot: never counted present)', () => {
    const wrong = judgeAttendance(standing({ score: 0, streak: { tag: 'Absent', count: 14 }, lastAttendedGame: null }), 385);
    expect(wrong[0]).toContain('does not count her present in game 385: her last attended game is none, her streak Absent 14');
  });
  it('passes for a player counted present in this game (game 385, a real player)', () => {
    expect(judgeAttendance(standing({ score: 1, streak: { tag: 'Attended', count: 1 }, lastAttendedGame: 385 }), 385)).toEqual([]);
  });
  it('fails without a score record', () => {
    expect(judgeAttendance({ at: 1, state: 'Lite', participant: null }, 385)[0]).toContain('no score record');
  });
});

describe('her collectables on Asset Hub', () => {
  it('fails while a credit is unspent (the Android bot: 23 credits since game 363, none claimed)', () => {
    expect(judgeMinted([credit('2026-11-30T10:02:24.000Z'), credit('2026-11-30T10:02:24.000Z', 'claimed')], 385)[0]).toContain('1 of her 2 credits for game 385 are not spent');
  });
  it('passes when every credit is spent, and fails when there was nothing to mint', () => {
    expect(judgeMinted([credit('2026-11-30T10:02:24.000Z', 'claimed')], 385)).toEqual([]);
    expect(judgeMinted([], 385)[0]).toContain('nothing to mint');
  });
});

describe("the last block of a game", () => {
  it('is found in a few reads between a block of the game and the head', async () => {
    let reads = 0;
    const last = await lastWhere(3795400, 3796016, async at => { reads++; return at <= 3795990; });
    expect(last).toBe(3795990);
    expect(reads).toBeLessThanOrEqual(11);
  });
  it('is the head while the game still runs, and the first block when the game ended right after it', async () => {
    expect(await lastWhere(10, 20, async () => true)).toBe(20);
    expect(await lastWhere(10, 20, async at => at === 10)).toBe(10);
  });
});

// What the bots' screens and debug logs said in Paseo games 387 (real groups) and 388 (1,513 players).
describe('whether anyone reached her in the game', () => {
  const seen = (texts: readonly string[], log: readonly string[] = []) => {
    const meeting = newMeeting();
    for (const text of texts) noteScreen(meeting, text);
    noteDebugLog(meeting, log);
    return meeting;
  };
  it('passes the local iOS bot of game 387: the waiting room reached six of eight, and their videos came', () => {
    const meeting = seen(['Game starting at # AM 40 Connected to 4 of 8 Connecting to the others…', 'Game starting at # AM 20 Connected to 6 of 8 Connecting to the others…'],
      ['13:59:58.120 rtc [jollity-rtc] seat 5CiD1kg6fdN2fvZmt3brb3rBxNoX8L3NwC7XW8knFbnzUZH4: connecting → live', '13:59:58.300 rtc [jollity-rtc] first video after 812ms']);
    expect(meeting).toMatchObject({ connectedMost: 6, expected: 8, seatsLive: 1, firstVideo: 1 });
    expect(judgeMeeting(meeting)).toEqual([]);
  });
  it('passes the Android bot of game 388: one player on a relay, for a moment, is someone', () => {
    expect(judgeMeeting(seen(['Game starting at # AM 50 Connected to 0 of 10 Connecting to the others…', 'Game starting at # AM 00 Connected to 1 of 10 On a relay: this network blocks direct connection',
      "The other players can't see you — your moves aren't being published. What's wrong?"]))).toEqual([]);
  });
  it("fails the iOS bots of game 388 for nobody: 0 of 10, no video, and Jollity's own words why", () => {
    const meeting = seen(['Game starting at # AM 30 Connected to 0 of 10 Connecting to the others…', "Nobody else has turned up yet. What's wrong? Meet new host Can't connect Can't connect"],
      ['11:01:56.019 rtc [jollity-rtc] seat 5CFpXVfzxxuuNJDbMpKYP1JYpt9SKHem1Z5vT7XuqRP8gstv: connecting → cant-connect signalingState=have-local-offer']);
    expect(judgeMeeting(meeting)).toEqual(['nobody reached her: the waiting room said "Connected to 0 of 10" at most, no co-player\'s video came through, and Jollity said nobody turned up (signalling)']);
  });
  it('fails a bot that never saw the waiting room count either', () => {
    expect(judgeMeeting(seen(["CONNECTION TROUBLE Nobody else has turned up yet. Give it a few more seconds."]))[0]).toContain('the waiting room never said how many she reached');
  });
  it('passes when the waiting room says she is connected to everyone', () => {
    expect(judgeMeeting(seen(['You’re connected to everyone']))).toEqual([]);
  });
});

// Scarcity's list and Jollity's book as the emulator's person (jollityphone.01) showed them on 1 December 2026.
describe("her book's items in Scarcity", () => {
  const listed = ['Agent, Jobs · Common, found Dec 1', 'Locksmith, Jobs · Common, found Dec 1', 'Racquetball, Sports · Common, found Dec 1', 'Cafe Au Lait, Coffee and Tea · Common, found Nov 30'];
  it("reads each piece's name from its label", () => {
    expect(scarcityNames(listed)).toEqual(['Agent', 'Locksmith', 'Racquetball', 'Cafe Au Lait']);
  });
  it('passes when every item of the book is a piece, two of one item being one piece there', () => {
    expect(judgeScarcity(['Locksmith', 'Agent', 'Racquetball', 'Locksmith'], scarcityNames(listed), true)).toEqual([]);
  });
  it('names the items Scarcity does not list', () => {
    expect(judgeScarcity(['Agent', 'Unicorn Tamer'], scarcityNames(listed), true)).toEqual(["1 of the 2 items her book held is not in Scarcity's list of 4: Unicorn Tamer"]);
  });
  it('fails when Scarcity showed no list at all, and passes an empty book against any list', () => {
    expect(judgeScarcity([], [], false)[0]).toContain('no list of pieces');
    expect(judgeScarcity([], scarcityNames(listed), true)).toEqual([]);
  });
});

describe("Humanity's page on a phone against the chain", () => {
  // The probe of 2 Dec 2026, 12:02 UTC: jollityphone.01 on emulator-5590, a Candidate, game 392 in registration at
  // 13:00 UTC, which a phone in Berlin shows as 2:00 PM.
  const seen = { cardState: 'candidate', notice: 'On your wayEach game counts toward membership.', nextGame: { mode: 'registration-open', value: 'Wednesday 2:00 PM' } };
  const chain = { state: 'Candidate', game: { index: 392, state: 'Registration', hours: 14, minutes: 0 }, registered: false };
  it('passes the probe: a candidate offered Register for the game at the time the chain has', () => {
    expect(judgeHumanityPage(seen, chain)).toEqual([]);
    expect(judgeHumanityPage({ ...seen, nextGame: { mode: 'registration-open', value: 'Wednesday 14:00' } }, chain)).toEqual([]);
  });
  it('fails a card state that is not the chain\'s, and a missing line under the card', () => {
    expect(judgeHumanityPage({ ...seen, cardState: 'member' }, chain)[0]).toContain('"member"');
    expect(judgeHumanityPage({ ...seen, notice: null }, chain)[0]).toContain('no line under the card');
    expect(judgeHumanityPage(seen, { ...chain, state: 'Member' })[0]).toContain('Member');
    expect(judgeHumanityPage({ ...seen, cardState: 'membership-ready' }, { ...chain, state: 'Member' })).toEqual([]);
  });
  it('wants Register before her sign-up, "Registered" after it, at the chain\'s time', () => {
    expect(judgeHumanityPage(seen, { ...chain, registered: true })[0]).toContain('say she is registered');
    expect(judgeHumanityPage({ ...seen, nextGame: { mode: 'confirmed', value: 'Wednesday 2:00 PM' } }, { ...chain, registered: true })).toEqual([]);
    expect(judgeHumanityPage({ ...seen, nextGame: null }, chain)[0]).toContain('no next game');
    expect(judgeHumanityPage(seen, { ...chain, game: { ...chain.game, hours: 17 } })[0]).toContain('5:00');
  });
  it('does not judge the next game while no game takes sign-ups', () => {
    expect(judgeHumanityPage({ ...seen, nextGame: { mode: 'results-pending', value: '' } }, { ...chain, game: { ...chain.game, state: 'Reporting' } })).toEqual([]);
    expect(judgeHumanityPage({ ...seen, nextGame: null }, { ...chain, game: null })).toEqual([]);
  });
});
