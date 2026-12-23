// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

// The whole-flow scenarios' rules: what a person's pages must have shown, given what the chain holds (paseo-facts.ts).
// Pure, so that each can be tested against games whose answers are known. Each returns what is wrong, in words a
// failed step can show; an empty list is a pass.

/** One collectable's credit: awarded on the People chain, spent on Asset Hub. */
export type Credit = { hash: string | null; awardBlock: number; awardedAt: string | null; state: 'earned' | 'claimable' | 'claimed' | 'unprovable' };

/** Her part in one draw of a game, as the chain holds it. */
export type DrawPart = {
  game: number; airdropIndex: number; eventId: string; drawExists: boolean; phase: string | null;
  tickets: number; winnersListed: number;
  /** The ticket her sign-up entered, or null: she watches the draw and takes no part in it. */
  ticket: string | null;
  /** Her ticket is in the winners' list now. A claim takes it out again. */
  listedWinner: boolean;
  /** The SDK's answer about a claim of hers, with its reason when there is none to make. */
  claim: Record<string, unknown>;
};

/** Her score record. `lastAttendedGame` is the game the chain last counted her present in. */
export type Standing = {
  at: number; state: string;
  participant: { score?: number; streak?: { tag: string; count: number }; attendanceHistory?: number; reachedPersonhood?: boolean; hasEverReachedPersonhood?: boolean; recognition?: string; lastAttendedGame?: number | null } | null;
};

/** What the walk after a game did at the draw (after-game.ts). */
export type DrawWalk = { coin: 'not-asked' | 'went-in' | 'stayed'; hold: string };

/**
 * The draw's page against the chain. The coin is for a person whose sign-up entered the draw: with a ticket she is
 * asked for it, without one she is not (game 382: a first-game person with a ticket was asked; the people without
 * one never were). The chain decides, not her standing.
 */
export function judgeDrawWalk(part: DrawPart, walk: DrawWalk): string[] {
  const wrong: string[] = [];
  if (!part.drawExists) {
    if (walk.coin !== 'not-asked') wrong.push(`game ${part.game} has no draw on chain, but the page asked for her coin (${walk.coin})`);
    return wrong;
  }
  if (part.ticket && walk.coin === 'not-asked') wrong.push(`she holds ticket ${part.ticket.slice(0, 14)} in game ${part.game}'s draw, but the page never asked for her coin`);
  if (!part.ticket && walk.coin !== 'not-asked') wrong.push(`she holds no ticket in game ${part.game}'s draw (${part.tickets} tickets), but the page asked for her coin (${walk.coin})`);
  return wrong;
}

/** The collectables screen lays out ten pieces at most (collectables-scene.tsx, pocket-claim.tsx: `slice(0, 10)`). */
export const PIECES_SHOWN_AT_MOST = 10;

/**
 * How long before her book was last read a credit must have been awarded for the book to owe it a piece: the chain's
 * finality and the page's own read come between the award and the screen. The book is live until its cover is taken
 * (Jollity's collectables-screen.ts, C7: claims that come while the game settles fly in), but under a load test the
 * chain went on awarding credits for minutes: in Paseo game 456 (23 December 2026, 2,500 load bots) the iOS bot's
 * book was read last at 17:05:10 with 4 pieces, and the chain awarded a fifth credit at 17:04:48 and a sixth at
 * 17:06:24. In game 455 a credit stamped 6 s before Jollity began collecting was not in its book either.
 */
export const BOOK_OWES_AFTER_MS = 30_000;

/** The credits her book owes a piece for: those awarded at least BOOK_OWES_AFTER_MS before it was last read. A credit
 *  without a time is owed, so that no missing time can hide a missing piece; without the read's time, all are. */
function creditsOwed(credits: readonly Credit[], readAt: string | null): readonly Credit[] {
  if (readAt === null) return credits;
  const cut = Date.parse(readAt) - BOOK_OWES_AFTER_MS;
  return credits.filter(credit => credit.awardedAt === null || Date.parse(credit.awardedAt) <= cut);
}

const clock = (iso: string) => iso.slice(11, 19);

/**
 * Her book against the chain: one piece per credit the game awarded her, up to the ten the screen lays out. Never
 * the "Found N" line under the bubble, which is a running count (game 383: "Found 2" with four credits on chain).
 * With the time her book was last read (`readAt`), a credit awarded in the last BOOK_OWES_AFTER_MS before it or after
 * it is not owed: the book passes holding it or not, and lateCredits says so.
 */
export function judgePieces(pieces: number, credits: readonly Credit[], game: number, readAt: string | null = null): string[] {
  const owed = creditsOwed(credits, readAt);
  const due = Math.min(owed.length, PIECES_SHOWN_AT_MOST), most = Math.min(credits.length, PIECES_SHOWN_AT_MOST);
  if (pieces >= due && pieces <= most) return [];
  const before = owed.length < credits.length && readAt !== null ? `, ${owed.length} of them at least ${BOOK_OWES_AFTER_MS / 1000} s before her book was last read at ${clock(readAt)}` : '';
  return [`her book shows ${pieces} piece${pieces === 1 ? '' : 's'} for game ${game}, the chain awarded her ${credits.length} credit${credits.length === 1 ? '' : 's'}${before}${credits.length > most ? ` (the screen lays out ${most})` : ''} (${credits.map(credit => `${credit.awardedAt ?? credit.awardBlock}: ${credit.state}`).join(', ') || 'none'})`];
}

/**
 * The credits her book could not have held, when it holds fewer pieces than the chain awarded: those awarded in the
 * last BOOK_OWES_AFTER_MS before it was last read or after it, each with its time and its distance from that read.
 * A warning for the run, never a failure; null when there is nothing to say.
 */
export function lateCredits(pieces: number, credits: readonly Credit[], game: number, readAt: string | null): string | null {
  if (readAt === null || pieces >= Math.min(credits.length, PIECES_SHOWN_AT_MOST)) return null;
  const owed = new Set(creditsOwed(credits, readAt)), read = Date.parse(readAt);
  const late = credits.filter(credit => !owed.has(credit) && credit.awardedAt !== null).map(credit => {
    const s = Math.round((Date.parse(credit.awardedAt!) - read) / 1000);
    return `${clock(credit.awardedAt!)} ${credit.state}, ${s < 0 ? `${-s} s before` : `${s} s after`}`;
  });
  if (!late.length) return null;
  return `her book held ${pieces} piece${pieces === 1 ? '' : 's'} for game ${game} when it was last read at ${clock(readAt)}; the chain awarded her ${credits.length} credit${credits.length === 1 ? '' : 's'}, ${late.length} of them too late for that book (${late.join('; ')})`;
}

/** What the walk read of her book while it lay open (after-game.ts), for the evidence and for a failure's words. */
export type BookWait = { pieces: number | null; piecesAtOpen: number | null; found: number | null; bookOpenMs: number };

/**
 * The open book in words. The numbers are the screen's list of pieces, which is what the page knows of: a piece in
 * it may still be flying in. "Found N" is the bubble's running count from before the book came, never a total.
 */
export function bookWaitSaid(wait: BookWait): string {
  const n = (count: number | null) => count === null ? 'pieces not counted' : `${count} piece${count === 1 ? '' : 's'}`;
  const line = wait.found === null ? 'the bubble\'s line was not read' : wait.found === 0 ? 'the bubble\'s line last said "Finding your collectables"' : `the bubble's line last said "Found ${wait.found}"`;
  if (wait.bookOpenMs <= 0) return `the book's cover was taken as soon as it lay still, with ${n(wait.pieces)} in the screen's list; ${line}`;
  const came = wait.pieces !== null && wait.piecesAtOpen !== null && wait.pieces !== wait.piecesAtOpen ? `${n(wait.piecesAtOpen)} in the screen's list at first, ${n(wait.pieces)} at the end` : `${n(wait.pieces)} in the screen's list from first to last`;
  return `the book lay open ${Math.round(wait.bookOpenMs / 1000)} s: ${came}; ${line}`;
}

/** Whether the chain counted her present in the game: the score's last attended game is this one. */
export function judgeAttendance(standing: Standing, game: number): string[] {
  const participant = standing.participant;
  if (!participant) return [`she has no score record on chain (standing: ${standing.state})`];
  if (participant.lastAttendedGame === game) return [];
  return [`the chain does not count her present in game ${game}: her last attended game is ${participant.lastAttendedGame ?? 'none'}, her streak ${participant.streak?.tag ?? '?'} ${participant.streak?.count ?? ''}`.trim()];
}

/** Whether a collectable has reached Asset Hub: its credit is spent. */
export function judgeMinted(credits: readonly Credit[], game: number): string[] {
  const open = credits.filter(credit => credit.state !== 'claimed');
  if (!credits.length) return [`the chain awarded her no credit for game ${game}: there is nothing to mint`];
  return open.length ? [`${open.length} of her ${credits.length} credits for game ${game} are not spent on Asset Hub (${open.map(credit => credit.state).join(', ')})`] : [];
}

/** The piece names in Scarcity's list: each button reads "<name>, <collection> · <rarity>, found <date>". */
export function scarcityNames(labels: readonly string[]): string[] {
  return [...new Set(labels.map(label => label.split(',')[0]!.trim()).filter(Boolean))];
}

/**
 * The 16 items Jollity's book names differently from Collectibles (individuality-apps#262): the book takes the item's
 * art family, title-cased, where Collectibles takes the item's own name. Book name to the names Collectibles may show.
 * Delete this table when the book names pieces as Collectibles does (individuality-apps#273).
 */
export const BOOK_RENAMES_262: Readonly<Record<string, readonly string[]>> = {
  'Dj': ['DJ'],
  'Qa Tester': ['QA Tester'],
  'Ui Designer': ['UI Designer'],
  'Youtuber': ['YouTuber'],
  'Actor': ['Stage Actor', 'Period Drama Actor'],
  'Carpenter': ['Bench Carpenter', 'Framing Carpenter'],
  'Doctor': ['Family Doctor', 'Hospital Doctor'],
  'Electrician': ['Installation Electrician', 'Maintenance Electrician'],
  'Scientist': ['Research Scientist', 'Chemist'],
  'Ice Hockey': ['Ice Hockey Breakaway', 'Ice Hockey Scramble'],
};

/** Collectibles' name for an item of her book, when the list shows it under one of #262's other names. */
function renamedAs(item: string, shown: readonly string[]): string | undefined {
  return BOOK_RENAMES_262[item]?.find(name => shown.includes(name));
}

/**
 * Scarcity against her book: every item her book held is a piece in Scarcity's list. Several of one item are one piece
 * there, so names are compared, not counts; pieces from other games may be listed too. An item listed under the name
 * #262 says Collectibles gives it is not missing: scarcityRenames says which, for a warning.
 */
export function judgeScarcity(book: readonly string[], shown: readonly string[], listRead: boolean): string[] {
  if (!listRead) return ['Scarcity showed no list of pieces ("Your pieces") within a minute and a half'];
  const missing = [...new Set(book)].filter(item => !shown.includes(item) && !renamedAs(item, shown));
  return missing.length ? [`${missing.length} of the ${new Set(book).size} item${new Set(book).size === 1 ? '' : 's'} her book held ${missing.length === 1 ? 'is' : 'are'} not in Scarcity's list of ${shown.length}: ${missing.join(', ')}`] : [];
}

/** The items of her book that Scarcity lists under another name, as individuality-apps#262 says: "Doctor is Family Doctor". */
export function scarcityRenames(book: readonly string[], shown: readonly string[]): string[] {
  return [...new Set(book)].flatMap(item => {
    const name = shown.includes(item) ? undefined : renamedAs(item, shown);
    return name ? [`${item} is ${name}`] : [];
  });
}

/**
 * What a person's screens and Jollity's debug log said about meeting the others in her game (play-steps.ts). Read
 * from what the app itself says: the waiting room's "Connected to N of M" (lib/waiting-room.ts), the health notice's
 * headline (lib/health/copy.ts), and the debug log's seat lines (`seat <peer>: … → live`, lib/webrtc/seat-state.ts) and
 * "first video after". The debug sheet keeps its last 250 entries only, so the screens are read all game long, and the
 * page's console lines, collected every ten seconds, are read with the sheet (play-steps.ts, tapConsole): under a load
 * test the sheet lost the game's first video lines, and the waiting room said "Blocked" until the start (Paseo game 454).
 */
export type Meeting = { connectedMost: number; expected: number | null; everyone: boolean; seatsLive: number; firstVideo: number; troubles: string[] };

export const newMeeting = (): Meeting => ({ connectedMost: 0, expected: null, everyone: false, seatsLive: 0, firstVideo: 0, troubles: [] });

/** The health notice's headlines, and what each says went wrong (Jollity's lib/health/copy.ts). */
const TROUBLES: readonly (readonly [RegExp, string])[] = [
  [/Nobody else has turned up yet/, 'nobody turned up (signalling)'],
  [/We couldn.t connect you to anyone/, 'she could connect to nobody (ICE)'],
  [/The other players can.t see you/, 'her moves were not published (statement store write)'],
  [/Can.t hear the other players/, 'she heard nobody (statement store read)'],
  [/You can.t reach the other players/, 'the network blocks the others'],
];

/** One read of her screen's text, added to what is known. */
export function noteScreen(meeting: Meeting, text: string): void {
  for (const found of text.matchAll(/Connected to (\d+) of (\d+)/g)) {
    meeting.connectedMost = Math.max(meeting.connectedMost, Number(found[1]));
    meeting.expected = Number(found[2]);
  }
  if (/You.re connected to everyone/.test(text)) meeting.everyone = true;
  for (const [headline, said] of TROUBLES) if (headline.test(text) && !meeting.troubles.includes(said)) meeting.troubles.push(said);
}

/**
 * The co-player whose first video frame a debug log line reports, or the line itself when it names none. Jollity says
 * so as `[role] presented first frame { "peer": … }` and `[jollity-rtc] round-link stage=first-video … peer=…` (Paseo
 * game 404, 6 December 2026: both for each co-player, while the older "first video after" line was gone, so the lab
 * counted no video at all); "first video after" is kept for older builds.
 */
function firstVideoOf(line: string): string | undefined {
  const peer = /\[role\] presented first frame \{ "peer": "([^"]+)"/.exec(line) ?? /\[jollity-rtc\] round-link stage=first-video\b.*\bpeer=(\S+)/.exec(line);
  if (peer) return peer[1]!;
  return /\[jollity-rtc\] first video after/.test(line) ? line : undefined;
}

/** Jollity's debug log lines, added to what is known: a seat whose video came through is a player she met. */
export function noteDebugLog(meeting: Meeting, lines: readonly string[]): void {
  const live = new Set<string>(), video = new Set<string>();
  for (const line of lines) {
    const seat = /\[jollity-rtc\] seat (\S+): \S+ → (?:live|weak)\b/.exec(line);
    if (seat) live.add(seat[1]!);
    const from = firstVideoOf(line);
    if (from !== undefined) video.add(from);
  }
  meeting.seatsLive = Math.max(meeting.seatsLive, live.size);
  meeting.firstVideo = Math.max(meeting.firstVideo, video.size);
}

/**
 * Whether anyone reached her in the game: a player connected in the waiting room, or a co-player's video in the game.
 * Nobody at all is a warning, not a failure (judgeLoneGames): in Paseo game 388 (1,513 players) no bot of ours met
 * anybody, and an Android bot passed on one tap all the same.
 */
export function judgeMeeting(meeting: Meeting): string[] {
  if (meeting.connectedMost > 0 || meeting.everyone || meeting.seatsLive > 0 || meeting.firstVideo > 0) return [];
  const room = meeting.expected === null ? 'the waiting room never said how many she reached' : `the waiting room said "Connected to 0 of ${meeting.expected}" at most`;
  return [`nobody reached her: ${room}, no co-player's video came through${meeting.troubles.length ? `, and Jollity said ${meeting.troubles.join('; ')}` : ''}`];
}

/** One person of a game: what judgeMeeting said of her (empty when somebody reached her) and how her play loop ended. */
export type PlayedGame = { name: string; alone: readonly string[]; loop: PromiseSettledResult<unknown> };

/**
 * What a game makes of the run, given whom each of the lab's people met (Reinhard, 7 December 2026).
 * - One person of the lab's, alone among strangers, whom nobody reached: a warning, not a failure ("nobody reached
 *   her" is amber). A game without anybody to play with says nothing about her app, so her play loop's failure (no
 *   tile to vote on) goes into the warning with it.
 * - Two or more of the lab's people, and one of them reached by nobody: a failure, `noCoPlayer` ("2bot red"). Our own
 *   people who play each other and never meet are the app's failure, whoever else was in the game.
 * - A person who was reached and whose play loop failed fails the step with her loop's own failure, the first such one.
 */
export function judgeLoneGames(people: readonly PlayedGame[], game: number): { warnings: string[]; noCoPlayer: string | null; failed: PromiseRejectedResult | undefined } {
  const alone = people.filter(person => person.alone.length).map(({ name, alone, loop }) => `No co-player reached ${name} in game ${game}: ${alone.join('; ')}${loop.status === 'rejected'
    ? `. Her play loop: ${String((loop.reason as Error)?.message ?? loop.reason).slice(0, 300)}` : '. Her play loop passed all the same'}`);
  const failed = people.map(person => person.alone.length ? undefined : person.loop).find((loop): loop is PromiseRejectedResult => loop?.status === 'rejected');
  if (people.length > 1) return { warnings: [], noCoPlayer: alone.length ? alone.join(' | ') : null, failed };
  return { warnings: alone, noCoPlayer: null, failed };
}

/**
 * The last number from `from` to `to` for which `holds`, where it holds for `from` and, once it stops, never again:
 * the last block of a game, found in a few reads. `from` itself when it holds for nothing after it.
 */
export async function lastWhere(from: number, to: number, holds: (at: number) => Promise<boolean>): Promise<number> {
  let low = from, high = to;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (await holds(middle)) low = middle; else high = middle - 1;
  }
  return low;
}

/**
 * Whether a block still holds her row in her game. Her row goes before her game does: the chain processes the
 * players, and drops their rows, while the game is still the running one (Paseo game 404, 6 December 2026: her report
 * in block 4053354, no row in 4053359, which still named game 404). So her row's last block is the last one where
 * both hold, from a block where they did.
 */
export function rowStands(seen: { game: { index?: number } | null; row: object | null }, index: number): boolean {
  return seen.game?.index === index && seen.row !== null;
}
