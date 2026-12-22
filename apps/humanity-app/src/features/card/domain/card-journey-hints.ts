// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/** Copy and tint for the Humanity card home screen, switched on the card's
 *  state: the stage and seat of `@individuality/standing`, with the card's
 *  own split of a new person. Every line is chain-truthful: no score, no
 *  promised game count, and a date only where the chain gives one, worded
 *  "around". The ladder a person reads is person, candidate, member, never
 *  the chain's words (`CONTEXT.md` keeps those for code).
 *
 *  The standing words are the ones the Jollity chat says for the same thing
 *  (`.claude/plans/standing/words-draft.md` until the owner reviews them). */
import { holdsMembership, restoring, type NextGameNote } from "@individuality/standing";
import type { HumanityCardState } from "@humanity/shared/card/humanity-card-state.ts";
import { heatRankForScore } from "./card-heat.ts";

/**
 * Daily-dollar and prize eligibility: a person who still holds Membership may
 * claim, whatever their seat (playing, sitting out, out of the games, or out
 * long enough to be removed). Suspended and removed may not.
 *
 * Finishing is in, both steps, as before the stages had these names. The
 * `ring` step holds Membership by the package's own rule (`holdsMembership`).
 * The `register` step is included because it always was, not because the
 * runtime is known to allow it: the claim needs a ring-VRF key in the
 * Membership ring, which is the one thing this step lacks. If a claim from
 * there is refused on chain, this predicate is the line to change.
 */
export function mayClaimDaily(state: HumanityCardState): boolean {
  return state.stage === "finishing" || holdsMembership(state);
}

/** Whether the seat is in `Game.ArchivedPlayers`: out of the games, or out long enough to be removed. */
function archived(state: HumanityCardState): state is Extract<HumanityCardState, { seat: "out" | "removable" }> {
  return "seat" in state && (state.seat === "out" || state.seat === "removable");
}

/** The card's accessible name. Rank is material only, so nothing prints on
 *  the face; a screen reader still hears where the card stands, in the
 *  ladder's own words. Finishing reads as member: the person earned it, and
 *  the wait for the ring is not theirs to act on. */
export function cardStatusLabel(state: HumanityCardState): string {
  switch (state.stage) {
    case "new":
      return state.devicehood ? "Person" : "Not ready yet";
    case "candidate":
      return "Candidate";
    case "finishing":
    case "member":
      if (state.seat === "removable") return "Member, can be removed";
      if (state.seat === "out") return "Member, not playing";
      return state.stage === "member" && state.atRisk === true ? "Member, at risk" : "Member";
    case "suspended":
      return restoring(state) ? "Member, restoring" : "Member, suspended";
    case "removed":
      return "Membership ended";
  }
}

const CANNOT_REJOIN = "You can\u2019t rejoin the games on this account";

/** Home screen title copy, truthful per state. Members in good standing get
 *  none: the card and the rows under it say it all. */
export function homeTitle(state: HumanityCardState): string | null {
  switch (state.stage) {
    case "new":
      return state.devicehood ? "Become a member" : "Your card isn\u2019t ready yet";
    case "candidate":
      if (archived(state)) return state.comeBack === "closed" ? CANNOT_REJOIN : "Back at the start";
      return state.gamesToMembership === 1 ? "Almost a member" : "On your way";
    case "finishing":
    case "member":
      if (archived(state)) {
        if (state.comeBack === "closed") return CANNOT_REJOIN;
        return state.seat === "removable" ? "Your Membership can be removed" : "You\u2019re out of the games";
      }
      return state.stage === "member" && state.atRisk === true ? "Membership at risk" : null;
    case "suspended":
      if (archived(state) && state.comeBack === "closed") return CANNOT_REJOIN;
      return restoring(state) ? "Restoring your Membership\u2026" : "Membership suspended";
    case "removed":
      return "Your Membership has ended";
  }
}

/** What the subtitle is said with, beside the state. */
export interface HomeSubContext {
  /** The game an at-risk member must play, as the line says its day ("today", "tomorrow", "this Saturday"); null names none. */
  when?: string | null;
  /** The day from which a seat that is out can be removed, as "12 March"; null when the chain gives no date. */
  removalDate?: string | null;
  /**
   * The start of the game the chain runs, as the wall clock says it ("23:00",
   * or "11:00 PM"), when it has shut its sign-up without an at-risk member:
   * it can no longer be played, only missed (`nextGame`'s note
   * `missed-game-suspends`). Null when no such game.
   */
  shutAt?: string | null;
  /** The player left the game an at-risk member must play (`Game.unregister`): it can only be missed now. */
  left?: boolean;
}

/** Home screen subtitle copy, truthful per state. */
export function homeSub(state: HumanityCardState, { when = null, removalDate = null, shutAt = null, left = false }: HomeSubContext = {}): string | null {
  switch (state.stage) {
    case "new":
      return state.devicehood
        ? "Play the weekly game to become a member."
        : "The Polkadot app sets it up. Reopen the app if this doesn\u2019t change.";
    case "candidate":
      if (archived(state)) return state.comeBack === "closed" ? null : "Your progress reset. Play a game to start again.";
      return candidateSub(state.gamesToMembership);
    case "finishing":
    case "member":
      if (archived(state)) return memberOutSub(state, removalDate);
      // a key waiting on the ring after a restore is suspended by a miss as a member is
      if (state.atRisk === true) {
        // the chat's card says the same of the same game
        if (shutAt !== null) return `You\u2019re not in the ${shutAt} game. Missing it suspends your Membership.`;
        // off the game's list: it can no longer be played, only missed (the chat's MISSING_SUSPENDS)
        if (left) return "Missing this game suspends your Membership.";
        return when == null ? "Play the next game to keep it." : `Play ${when} to keep it.`;
      }
      return null;
    case "suspended":
      return suspendedSub(state);
    case "removed":
      return "This account was removed after a long time out of the games. It can\u2019t become a member again.";
  }
}

/** Candidate subtitle: name silver when the next game reaches it, and keep
 *  playing otherwise.
 *
 *  The count is the SDK's (through the standing), which counts the way the
 *  runtime scores: a game adds the *streak*, and the streak grows every
 *  week. Null while the rules are unread: the general line. */
function candidateSub(gamesToMembership: number | null): string {
  return gamesToMembership === 1
    ? "One more game to go."
    : "Each game counts toward membership.";
}

/** A member who is out of the games: their Membership stands, and what keeps it. */
function memberOutSub(state: Extract<HumanityCardState, { seat: "out" | "removable" }>, removalDate: string | null): string {
  if (state.comeBack === "closed") return "Your Membership stands until it is removed.";
  // the chat's word: "Anyone can now remove your Membership."
  if (state.seat === "removable") return "Anyone can now remove it. Play the next game to keep it.";
  return removalDate == null
    ? "Your Membership stands. Play a game soon to keep it."
    : `Your Membership stands. Play a game before around ${removalDate} to keep it.`;
}

/**
 * Suspended subtitle: the restore on its way, or the games it takes first.
 * None for a suspension the score did not cause (`administrative`): no game
 * and no restore of ours undoes it, so the home promises neither. A parked
 * suspended member always needs games (restore `play`, see `parked` in
 * `@individuality/standing`), so no line waits on a sign-up.
 */
function suspendedSub(state: Extract<HumanityCardState, { stage: "suspended" }>): string | null {
  if (archived(state) && state.comeBack === "closed") return "Your Membership stays suspended.";
  if (state.cause === "administrative") return null;
  if (restoring(state)) return "Your score already qualifies.";
  return "Play games to rebuild your score. It can take more than one.";
}

/** What a first-timer reads under a registered seat. */
export function firstGameConfirmedNote(): string {
  return "Your card updates after you play.";
}

/**
 * The line under the game block for the note `nextGame` picks. Only a member
 * at risk who sits the game out (a skip or an opt-out) reads one here: what
 * missing it does. Which game keeps the Membership is the subtitle's to say
 * on this home ("Play today to keep it."), and the other notes (out of the
 * games, suspended, ended) the title's and the subtitle's, so they draw no
 * second line. A game the chain runs that shut without an at-risk member
 * (`missed-game-suspends`) is the subtitle's too ("You're not in the 23:00
 * game. Missing it suspends your Membership.").
 */
export function gameNote(note: NextGameNote): string | null {
  return note === "missing-suspends" ? "Missing this game suspends your Membership" : null;
}

/** Which game keeps an at-risk member's Membership: the block's line, and the sheet's; `today` on the day of the game. */
export function atRiskGameNote(today: boolean): string {
  return today ? "Play today to keep your Membership." : "Play this game to keep your Membership.";
}

/** Ambient color for the home screen per state. */
export function homeAmbient(state: HumanityCardState): string {
  switch (state.stage) {
    case "finishing":
    case "member":
      return state.stage === "member" && state.atRisk === true && !archived(state)
        ? "rgba(200,140,40,0.14)"
        : "rgba(244,114,182,0.14)";
    case "candidate": {
      const rank = state.progress === null ? null : heatRankForScore(state.progress.score, state.progress.threshold);
      return rank?.ambient ?? "rgba(255,255,255,0.08)";
    }
    case "suspended":
    case "removed":
      return "rgba(160,160,160,0.12)";
    case "new":
      return "rgba(180,190,210,0.10)";
  }
}
