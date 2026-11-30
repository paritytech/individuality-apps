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
