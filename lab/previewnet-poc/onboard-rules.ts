// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

// When onboard-android.mts gives a stalled app one restart. Paseo game 407 (7 Dec 2026, def7fdc on a GitHub runner):
// the username was claimed and the identity backend listed it ASSIGNED, but the app sat on "Creating new account" for
// the whole eight minutes and the run failed before its sign-up. One restart is what a person does with an app that
// hangs; the time it may take is bounded so the sign-up keeps its window.

/** The same screen this long after the claim is a hang: a healthy onboarding moves on within a minute or two. */
export const STALL_MS = 3 * 60_000;
/** After the restart, the app has this long to reach its tabs. */
export const AFTER_RESTART_MS = 4 * 60_000;
/** The whole onboarding, the restart included, never takes longer than this. */
export const ONBOARDING_CAP_MS = 12 * 60_000;
/** The first try's limit, as before the restart existed. */
export const FIRST_TRY_MS = 8 * 60_000;

export type StallState = { claimed: boolean; restarted: boolean; sameScreenSinceMs: number; startedMs: number; nowMs: number };

/** Restart the app now, or go on waiting. Only after the claim (before it, a slow screen is the network or the
 *  queue, which a restart does not help), only once, and only when the restart still has its time under the cap. */
export function stallAction(state: StallState): 'restart' | 'wait' {
  if (!state.claimed || state.restarted) return 'wait';
  if (state.nowMs - state.sameScreenSinceMs < STALL_MS) return 'wait';
  return state.nowMs + 60_000 <= state.startedMs + ONBOARDING_CAP_MS ? 'restart' : 'wait';
}

/** The deadline after a restart at `nowMs`: four more minutes, never past the cap, never earlier than it was. */
export function deadlineAfterRestart(deadlineMs: number, startedMs: number, nowMs: number): number {
  return Math.max(deadlineMs, Math.min(nowMs + AFTER_RESTART_MS, startedMs + ONBOARDING_CAP_MS));
}

// The recovery phrase, new in the nightly of 9 December 2026 (86347c6, build 1098; Paseo game 415 failed on it). After
// the username, "Account Recovery" offers a passkey ("Great, continue") or "I'll use a 12-word recovery phrase". A
// passkey needs a Google account the emulator does not have, so she takes the words. The app shows them once ("Your 12
// words": nodes "1 <word>" to "12 <word>", then "I've written them down") and asks for them back: twelve slots ("1 ",
// filled "1 <word>") fill in the order she taps the shuffled words below them, a placed word tapped again goes back and
// the later ones close up behind it, and the twelfth right word lets her through by itself. Her words never reach a log.

const SHOWN_WORD = /^(\d{1,2}) ([a-z]+)$/;
const SLOT = /^(\d{1,2}) ?([a-z]*)$/;
/** The title of the screen that shows them: "Your 12 words" until the nightly of 10 Dec, "Write these words down" from
 *  11 Dec (39b916f). */
const SHOWN_TITLES = ['Your 12 words', 'Write these words down'];

/** The 12 words, in their order, from the screen that shows them once; none on any other screen. */
export function phraseShown(texts: readonly string[]): string[] | undefined {
  if (!SHOWN_TITLES.some(title => texts.includes(title))) return undefined;
  const words: string[] = [];
  for (const text of texts) { const match = SHOWN_WORD.exec(text.trim()); if (match) words[Number(match[1]) - 1] = match[2]!; }
  const phrase = Array.from({ length: 12 }, (_, index) => words[index]);
  return phrase.every(Boolean) ? phrase as string[] : undefined;
}

export type PhraseMove = { kind: 'put back'; slot: number } | { kind: 'place'; word: string } | { kind: 'done' } | { kind: 'unreadable' };

/** The next tap of the check. A wrong word goes back first, and from the last filled slot, since the later words close
 *  up behind an earlier one taken out; then the next word of the phrase. A tap that lands on the wrong word while the
 *  words below still move is undone the same way. */
export function phraseMove(texts: readonly string[], phrase: readonly string[]): PhraseMove {
  const slots: string[] = [];
  for (const text of texts) { const match = SLOT.exec(text); if (match && Number(match[1]) >= 1 && Number(match[1]) <= 12) slots[Number(match[1]) - 1] = match[2]!; }
  if (slots.length !== 12 || Array.from({ length: 12 }, (_, index) => slots[index]).some(slot => slot === undefined)) return { kind: 'unreadable' };
  const filled = slots.findIndex(slot => !slot) === -1 ? 12 : slots.findIndex(slot => !slot);
  if (slots.slice(0, filled).some((word, index) => word !== phrase[index])) return { kind: 'put back', slot: filled };
  return filled === 12 ? { kind: 'done' } : { kind: 'place', word: phrase[filled]! };
}

/** The screen as the log prints it: on the recovery phrase's screens every word of the phrase is hidden. */
export function loggedTexts(texts: readonly string[]): string[] {
  if (!texts.includes('Recovery phrase')) return [...texts];
  return texts.map(text => text.replace(SHOWN_WORD, '$1 ▒').replace(/^[a-z]+$/, '▒'));
}

/** A line the onboarding prints once it holds her phrase: any of its words, wherever it stands, is blanked. */
export function withoutPhrase(line: string, phrase: readonly string[]): string {
  const words = new Set(phrase);
  return line.replace(/[A-Za-z]+/g, token => words.has(token.toLowerCase()) ? '▒' : token);
}
