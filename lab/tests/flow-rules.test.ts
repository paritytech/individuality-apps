// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import { describe, expect, it } from 'vitest';
import { bookWaitSaid, judgeAttendance, judgeDrawWalk, judgeLoneGames, judgeMeeting, judgeMinted, judgePieces, judgeScarcity, lateCredits, scarcityRenames, lastWhere, newMeeting, rowStands, noteDebugLog, noteScreen, scarcityNames, type Credit, type DrawPart, type Standing } from '../previewnet-poc/flow-rules.ts';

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

  // Paseo games 455 and 456 (23 December 2026, 2,005 and 2,500 players): the chain went on awarding credits for
  // minutes after the first ones. The times are the games'; the books were last read as their covers were taken.
  const at = (time: string, state: Credit['state'] = 'claimable') => credit(`2026-12-23T${time}.000Z`, state);
  it("does not hold a book to credits awarded as it was read or after (game 456, the iOS bot: 4 pieces, 6 credits)", () => {
    const credits = [...[1, 2, 3, 4].map(() => at('17:02:24', 'claimed')), at('17:04:48'), at('17:06:24')], readAt = '2026-12-23T17:05:10.011Z';
    expect(judgePieces(4, credits, 456, readAt)).toEqual([]);
    expect(lateCredits(4, credits, 456, readAt)).toBe('her book held 4 pieces for game 456 when it was last read at 17:05:10; the chain awarded her 6 credits, 2 of them too late for that book (17:04:48 claimable, 22 s before; 17:06:24 claimable, 74 s after)');
  });
  it('fails a book without credits awarded a minute before it was read (game 455, the notified bot: 4 pieces, 6 credits)', () => {
    const credits = [...[1, 2, 3, 4].map(() => at('14:02:24', 'claimed')), at('14:04:00'), at('14:04:24')], readAt = '2026-12-23T14:05:22.466Z';
    expect(judgePieces(4, credits, 455, readAt)[0]).toContain('her book shows 4 pieces for game 455, the chain awarded her 6 credits (');
  });
  it('fails a book without a credit claimed 42 s before it was read (game 456, the notified bot: 5 pieces, 6 credits)', () => {
    const credits = [at('17:02:24', 'claimed'), at('17:02:24', 'claimed'), at('17:02:24', 'claimed'), at('17:02:48', 'claimed'), at('17:04:00', 'claimed'), at('17:06:00', 'claimed')];
    expect(judgePieces(5, credits, 456, '2026-12-23T17:06:41.563Z')).toHaveLength(1);
  });
  it('passes a book that caught a late credit too, with nothing to warn of', () => {
    const credits = [at('17:02:24'), at('17:02:24'), at('17:04:48')], readAt = '2026-12-23T17:05:10.011Z';
    expect(judgePieces(3, credits, 456, readAt)).toEqual([]);
    expect(lateCredits(3, credits, 456, readAt)).toBeNull();
  });
  it('names the owed credits when a late one is missing as well', () => {
    const credits = [at('17:02:24'), at('17:02:24'), at('17:04:48')], wrong = judgePieces(1, credits, 456, '2026-12-23T17:05:10.011Z');
    expect(wrong[0]).toContain('the chain awarded her 3 credits, 2 of them at least 30 s before her book was last read at 17:05:10');
  });
  it('owes a piece for a credit without a time, and fails a book with more pieces than credits', () => {
    const untimed: Credit = { hash: '0x7d922e35', awardBlock: 4784230, awardedAt: null, state: 'claimable' };
    expect(judgePieces(1, [at('17:02:24'), untimed], 456, '2026-12-23T17:05:10.011Z')).toHaveLength(1);
    expect(judgePieces(3, [at('17:02:24'), at('17:02:24')], 456, '2026-12-23T17:05:10.011Z')).toHaveLength(1);
  });
  it('negative control: without the read time every credit is owed, as before (game 456, the iOS bot fails)', () => {
    const credits = [...[1, 2, 3, 4].map(() => at('17:02:24', 'claimed')), at('17:04:48'), at('17:06:24')];
    expect(judgePieces(4, credits, 456)).toHaveLength(1);
    expect(lateCredits(4, credits, 456, null)).toBeNull();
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

describe('the last block with her row in her game', () => {
  // Paseo game 404, 6 December 2026, as the People chain held it: her row up to 4053357, the rows cleared in 4053358
  // while Game.Game still named game 404 until 4053359, no game in 4053360, game 405 by 4053519 (the step's head).
  const row = { sent_report: true, yes_person: 2, no_not_person: 4, early_attendance_enactment: { attendance: false } };
  const chain = (at: number) => ({ game: at <= 4053359 ? { index: 404 } : at === 4053360 ? null : { index: 405 }, row: at <= 4053357 ? row : null });
  const fromBlock = 4052679, head = 4053519;

  it('is the last block that held her row, not the last that named her game', async () => {
    const last = await lastWhere(fromBlock, head, async at => rowStands(chain(at), 404));
    expect(last).toBe(4053357);
    expect(chain(last).row).toEqual(row);
  });

  it('negative control: the last block that named her game holds no row for her (the red record step of game 404)', async () => {
    const last = await lastWhere(fromBlock, head, async at => chain(at).game?.index === 404);
    expect(last).toBe(4053359);
    expect(chain(last).row).toBeNull();
  });

  it('stands only in her game with her row there', () => {
    expect(rowStands({ game: { index: 404 }, row }, 404)).toBe(true);
    expect(rowStands({ game: { index: 404 }, row: null }, 404)).toBe(false);
    expect(rowStands({ game: { index: 405 }, row }, 404)).toBe(false);
    expect(rowStands({ game: null, row }, 404)).toBe(false);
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

  // The GitHub iOS bot of Paseo game 404 (6 December 2026, three players): both co-players' video came, in Jollity's
  // words of today, twice each; the lab counted none.
  const game404 = [
    '13:00:00.255 [role] presented first frame { "peer": "player-e71df39d", "round": 0, "turn": 0 }',
    '13:00:00.288 [role] presented first frame { "peer": "player-8db46976", "round": 0, "turn": 0 }',
    '13:01:13.164 [rtc] [jollity-rtc] round-link stage=first-video round=2 peer=player-e71df39d',
    '13:01:13.165 [rtc] [jollity-rtc] round-link stage=first-video round=2 peer=player-8db46976',
    '13:01:12.357 [rtc] [jollity-rtc] round-link stage=channel-open round=2 peer=player-e71df39d',
  ];
  it("counts each co-player whose video came once, in today's words (game 404: two co-players)", () => {
    const meeting = seen([], game404);
    expect(meeting.firstVideo).toBe(2);
    noteDebugLog(meeting, game404.slice(0, 1));
    expect(meeting.firstVideo).toBe(2);
  });
  it('a player reached by video alone is someone, with no waiting-room count at all', () => {
    expect(judgeMeeting(seen([], game404))).toEqual([]);
  });
  // The Android bot of Paseo game 454 (23 December 2026, 1,500 load bots): the waiting room said "Blocked" until the
  // start and the debug sheet had lost the game's first lines, so the lab counted nobody; the page's console, as the
  // lab now keeps it (play-steps.ts, tapConsole), had first video from five co-players in round 1 and four in round 2.
  // The aliases are made up; the times and the words are the game's.
  const console454 = [
    ['11:00:01.431', 1, 'a1000001'], ['11:00:03.587', 1, 'a1000002'], ['11:00:13.746', 1, 'a1000003'], ['11:00:14.296', 1, 'a1000004'],
    ['11:00:16.613', 1, 'a1000005'], ['11:01:15.959', 2, 'a1000006'], ['11:01:19.058', 2, 'a1000007'], ['11:01:19.059', 2, 'a1000008'],
    ['11:01:23.624', 2, 'a1000009'],
  ].map(([at, round, peer]) => `2026-12-23T${String(at)}Z log [jollity-rtc] round-link stage=first-video round=${String(round)} peer=player-${String(peer)}`);
  it("counts first video from the page's console when the sheet has lost it (game 454: nine co-players)", () => {
    const sheet = ['11:02:40.101 rtc [jollity-rtc] round-link stage=channel-open round=3 peer=player-a1000001'];
    const meeting = seen(['Game starting at # AM 10 Blocked'], [...sheet, ...console454]);
    expect(meeting).toMatchObject({ connectedMost: 0, firstVideo: 9 });
    expect(judgeMeeting(meeting)).toEqual([]);
  });
  it('counts a co-player named by both the sheet and the console once', () => {
    const sheet = ['11:01:23.700 rtc [jollity-rtc] round-link stage=first-video round=2 peer=player-a1000009'];
    expect(seen([], [...sheet, ...console454]).firstVideo).toBe(9);
  });
  it('negative control: the sheet alone of game 454 counts nobody, as the lab did', () => {
    const meeting = seen(['Game starting at # AM 10 Blocked'], ['11:02:40.101 rtc [jollity-rtc] round-link stage=channel-open round=3 peer=player-a1000001']);
    expect(meeting.firstVideo).toBe(0);
    expect(judgeMeeting(meeting)[0]).toContain("no co-player's video came through");
  });
  it("negative control: the old rule's words are not in game 404's log, so it counted no video", () => {
    expect(game404.filter(line => /\[jollity-rtc\] first video after/.test(line))).toEqual([]);
    expect(judgeMeeting(seen([], game404.slice(4)))[0]).toContain("no co-player's video came through");
  });
});

// Nobody reached her: amber, not red, for a lone bot of ours (Reinhard, 7 December 2026). Her play loop's own failure
// is part of the warning; a person who was reached keeps hers.
describe('what a game where nobody reached her makes of the run', () => {
  const alone = ['nobody reached her: the waiting room said "Connected to 0 of 10" at most, no co-player\'s video came through'];
  const passed: PromiseSettledResult<unknown> = { status: 'fulfilled', value: { taps: 1 } };
  const noTile = Error('no tile to vote on within 90 s'), lostPage = Error('the page stopped answering');
  const threw = (reason: Error): PromiseSettledResult<unknown> => ({ status: 'rejected', reason });
  it('warns and does not fail when nobody reached her and her play loop passed (game 388, Android)', () => {
    expect(judgeLoneGames([{ name: 'Pat', alone, loop: passed }], 388)).toEqual({
      warnings: [`No co-player reached Pat in game 388: ${alone[0]}. Her play loop passed all the same`], noCoPlayer: null, failed: undefined });
  });
  it('warns with her play loop failure in it, and does not fail, when nobody reached her and her loop failed', () => {
    const judged = judgeLoneGames([{ name: 'Pat', alone, loop: threw(noTile) }], 388);
    expect(judged).toMatchObject({ noCoPlayer: null, failed: undefined });
    expect(judged.warnings).toEqual([`No co-player reached Pat in game 388: ${alone[0]}. Her play loop: no tile to vote on within 90 s`]);
  });
  it('fails with her own play loop failure when somebody reached her', () => {
    expect(judgeLoneGames([{ name: 'Pat', alone: [], loop: threw(lostPage) }], 404)).toEqual({ warnings: [], noCoPlayer: null, failed: { status: 'rejected', reason: lostPage } });
  });
  it('control: neither warns nor fails when somebody reached her and her loop passed (game 405)', () => {
    expect(judgeLoneGames([{ name: 'Pat', alone: [], loop: passed }], 405)).toEqual({ warnings: [], noCoPlayer: null, failed: undefined });
  });

  // Two of our own bots who play each other and never meet stay red ("2bot red", 7 December 2026).
  it('fails, and does not warn, when one of two of our bots was reached by nobody, even with both loops passed', () => {
    const judged = judgeLoneGames([{ name: 'Ada', alone, loop: passed }, { name: 'Bob', alone: [], loop: passed }], 390);
    expect(judged.warnings).toEqual([]);
    expect(judged.noCoPlayer).toBe(`No co-player reached Ada in game 390: ${alone[0]}. Her play loop passed all the same`);
  });
  it('names both of two bots that never reached each other, with each play loop', () => {
    const judged = judgeLoneGames([{ name: 'Ada', alone, loop: threw(noTile) }, { name: 'Bob', alone, loop: passed }], 390);
    expect(judged.noCoPlayer).toMatch(/^No co-player reached Ada in game 390: .*Her play loop: no tile to vote on within 90 s \| No co-player reached Bob in game 390: .*passed all the same$/);
    expect(judged).toMatchObject({ warnings: [], failed: undefined });
  });
  it('control: the same lone person is amber when she is the only one of ours (one bot), red with a second bot', () => {
    expect(judgeLoneGames([{ name: 'Ada', alone, loop: passed }], 390)).toMatchObject({ noCoPlayer: null, warnings: [expect.stringMatching(/^No co-player reached Ada/)] });
    expect(judgeLoneGames([{ name: 'Ada', alone, loop: passed }, { name: 'Bob', alone: [], loop: passed }], 390)).toMatchObject({ noCoPlayer: expect.stringMatching(/^No co-player reached Ada/), warnings: [] });
  });
  it('control: two of our bots that reached each other neither warn nor fail', () => {
    expect(judgeLoneGames([{ name: 'Ada', alone: [], loop: passed }, { name: 'Bob', alone: [], loop: passed }], 390)).toEqual({ warnings: [], noCoPlayer: null, failed: undefined });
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

// Game 450 (21 Dec 2026): the books and Scarcity's lists of the iOS bot, the newest Android bot and the notified one.
describe("her book's items in Scarcity under #262's other names, and a list still filling", () => {
  const label = (name: string) => `${name}, Jobs · Common, found Dec 21`;
  const iosBook = ['Tennis', 'Cortadito', 'Electrician', 'Oboist', 'Field Hockey', 'Locksmith', 'Mathematician', 'Matcha Latte', 'Rock Climbing', 'Rugby'];
  const iosShown = scarcityNames(['Cortadito', 'Matcha Latte', 'Installation Electrician', 'Locksmith', 'Mathematician', 'Oboist', 'Field Hockey', 'Rock Climbing', 'Rugby', 'Tennis'].map(label));
  const newestBook = ['Lungo', 'Janitor', 'Rugby', 'Chai Latte', 'Doctor', 'Teh Tarik', 'Volleyball', 'Padel', 'Illustrator', 'Dj'];
  const newestShown = scarcityNames(['Chai Latte', 'Lungo', 'Teh Tarik', 'Illustrator', 'Janitor', 'Family Doctor', 'DJ', 'Volleyball', 'Rugby', 'Padel'].map(label));
  it('passes an item Scarcity lists under the name #262 says Collectibles gives it, and says which', () => {
    expect(judgeScarcity(iosBook, iosShown, true)).toEqual([]);
    expect(scarcityRenames(iosBook, iosShown)).toEqual(['Electrician is Installation Electrician']);
    expect(judgeScarcity(newestBook, newestShown, true)).toEqual([]);
    expect(scarcityRenames(newestBook, newestShown)).toEqual(['Doctor is Family Doctor', 'Dj is DJ']);
  });
  it("still fails a #262 item that is listed under none of its names, and warns of nothing for it", () => {
    const shown = newestShown.filter(name => name !== 'Family Doctor');
    expect(judgeScarcity(newestBook, shown, true)).toEqual(["1 of the 10 items her book held is not in Scarcity's list of 9: Doctor"]);
    expect(scarcityRenames(newestBook, shown)).toEqual(['Dj is DJ']);
  });
  it('warns of nothing when the book and the list use the same names', () => {
    expect(scarcityRenames(['Locksmith', 'Doctor'], ['Locksmith', 'Doctor'])).toEqual([]);
  });
  it("fails the notified bot's first list, one piece of eight, so the step reads it again", () => {
    const book = ['Squash', 'Bubble Tea', 'Mixologist', 'Audio Engineer', 'Hibiscus', 'Hong Kong Style Milk Tea', 'Hibiscus', 'Rowing', 'Doctor'];
    expect(judgeScarcity(book, scarcityNames([label('Audio Engineer')]), true)).toEqual(["7 of the 8 items her book held are not in Scarcity's list of 1: Squash, Bubble Tea, Mixologist, Hibiscus, Hong Kong Style Milk Tea, Rowing, Doctor"]);
  });
});
