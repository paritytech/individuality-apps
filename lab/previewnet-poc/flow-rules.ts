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
 * Her book against the chain: one piece per credit the game awarded her, up to the ten the screen lays out. Never
 * the "Found N" line under the bubble, which is a running count (game 383: "Found 2" with four credits on chain).
 */
export function judgePieces(pieces: number, credits: readonly Credit[], game: number): string[] {
  const due = Math.min(credits.length, PIECES_SHOWN_AT_MOST);
  if (pieces === due) return [];
  return [`her book shows ${pieces} piece${pieces === 1 ? '' : 's'} for game ${game}, the chain awarded her ${credits.length} credit${credits.length === 1 ? '' : 's'}${credits.length > due ? ` (the screen lays out ${due})` : ''} (${credits.map(credit => `${credit.awardedAt ?? credit.awardBlock}: ${credit.state}`).join(', ') || 'none'})`];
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
 * Scarcity against her book: every item her book held is a piece in Scarcity's list. Several of one item are one piece
 * there, so names are compared, not counts; pieces from other games may be listed too.
 */
export function judgeScarcity(book: readonly string[], shown: readonly string[], listRead: boolean): string[] {
  if (!listRead) return ['Scarcity showed no list of pieces ("Your pieces") in the time the lab waited'];
  const missing = [...new Set(book)].filter(item => !shown.includes(item));
  return missing.length ? [`${missing.length} of the ${new Set(book).size} item${new Set(book).size === 1 ? '' : 's'} her book held ${missing.length === 1 ? 'is' : 'are'} not in Scarcity's list of ${shown.length}: ${missing.join(', ')}`] : [];
}

/**
 * Humanity's card state for the SDK's personhood state (apps' humanity-shared card/humanity-card-state.ts, asCardState).
 * The Membership ring can move a member-family state to another member-family one (a key queued, a key included), so
 * for those any of the four is the chain's; a Candidate, a Lite person and a person not enrolled have one each.
 */
const CARD_STATES: Readonly<Record<string, readonly string[]>> = {
  NotEnrolled: ['not-enrolled'], Lite: ['devicehood'], Candidate: ['candidate'],
  MembershipReady: ['membership-ready', 'member', 'caution', 'suspended'], Member: ['membership-ready', 'member', 'caution', 'suspended'],
  Caution: ['membership-ready', 'member', 'caution', 'suspended'], Suspended: ['membership-ready', 'member', 'caution', 'suspended'],
};

/** What Humanity's page shows on a phone, where its card is hidden (the host draws it in its Pocket). */
export type HumanityView = { cardState: string | null; notice: string | null; nextGame: { mode: string; value: string } | null };

/** What the chain holds for her at one block: her personhood state (the SDK's), and the game in registration, if one is. */
export type HumanityChain = { state: string; game: { index: number; state: string; hours: number; minutes: number } | null; registered: boolean };

/** The clock times a page may write for a game at `hours`:`minutes` on the phone's clock: 2:00 PM, 14:00. */
const clockTimes = (hours: number, minutes: number) => {
  const mm = String(minutes).padStart(2, '0');
  return [`${hours % 12 || 12}:${mm}`, `${hours}:${mm}`, `${String(hours).padStart(2, '0')}:${mm}`];
};

/**
 * Humanity's page against the chain: the card state is her personhood state, there is a line under the card, and
 * while a game takes sign-ups the next-game block offers Register, or says she is registered, as the chain has it, for
 * the game the chain has at the time it names.
 */
export function judgeHumanityPage(view: HumanityView, chain: HumanityChain): string[] {
  const wrong: string[] = [];
  const states = CARD_STATES[chain.state];
  if (!states) wrong.push(`the chain's personhood state ${chain.state} is one the lab knows no card state for`);
  else if (!view.cardState || !states.includes(view.cardState)) wrong.push(`Humanity's page says she is ${view.cardState ? `"${view.cardState}"` : 'nothing'} (data-card-state), the chain says ${chain.state} (${states.join(' or ')})`);
  if (!view.notice) wrong.push('Humanity shows no line under the card');
  if (chain.game?.state === 'Registration') {
    const due = chain.registered ? 'confirmed' : 'registration-open';
    const shown = view.nextGame ? `${view.nextGame.mode} ("${view.nextGame.value}")` : 'no next game';
    if (view.nextGame?.mode !== due) wrong.push(`game ${chain.game.index} takes sign-ups and the chain has her ${chain.registered ? '' : 'not '}registered, so Humanity should ${chain.registered ? 'say she is registered' : 'offer Register'}; it shows ${shown}`);
    else if (!clockTimes(chain.game.hours, chain.game.minutes).some(time => view.nextGame!.value.includes(time))) wrong.push(`Humanity names the next game "${view.nextGame.value}"; the chain's game ${chain.game.index} plays at ${clockTimes(chain.game.hours, chain.game.minutes)[0]} on this phone's clock`);
  }
  return wrong;
}

/**
 * What a person's screens and Jollity's debug log said about meeting the others in her game (play-steps.ts). Read
 * from what the app itself says: the waiting room's "Connected to N of M" (lib/waiting-room.ts), the health notice's
 * headline (lib/health/copy.ts), and the debug log's seat lines (`seat <peer>: … → live`, lib/webrtc/seat-state.ts) and
 * "first video after". The debug sheet keeps its last 250 entries only, so the screens are read all game long.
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

/** Jollity's debug log lines, added to what is known: a seat whose video came through is a player she met. */
export function noteDebugLog(meeting: Meeting, lines: readonly string[]): void {
  const live = new Set<string>();
  for (const line of lines) {
    const seat = /\[jollity-rtc\] seat (\S+): \S+ → (?:live|weak)\b/.exec(line);
    if (seat) live.add(seat[1]!);
    if (/\[jollity-rtc\] first video after/.test(line)) meeting.firstVideo++;
  }
  meeting.seatsLive = Math.max(meeting.seatsLive, live.size);
}

/**
 * Whether anyone reached her in the game: a player connected in the waiting room, or a co-player's video in the game.
 * Nobody at all is its own outcome (reason `no-co-player`), apart from a bot that failed among people it reached: in
 * Paseo game 388 (1,513 players) no bot of ours met anybody, and an Android bot passed on one tap all the same.
 */
export function judgeMeeting(meeting: Meeting): string[] {
  if (meeting.connectedMost > 0 || meeting.everyone || meeting.seatsLive > 0 || meeting.firstVideo > 0) return [];
  const room = meeting.expected === null ? 'the waiting room never said how many she reached' : `the waiting room said "Connected to 0 of ${meeting.expected}" at most`;
  return [`nobody reached her: ${room}, no co-player's video came through${meeting.troubles.length ? `, and Jollity said ${meeting.troubles.join('; ')}` : ''}`];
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
