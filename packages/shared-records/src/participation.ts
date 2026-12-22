// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * TAKING PART IN THE WEEKLY GAMES: where a player stands, defined once for
 * Jollity and Humanity, so neither works it out on its own.
 *
 * Jollity's chat worker signs a player up for every game by itself once they
 * signed up for one by hand. Humanity is where they opt out of that, and back
 * in. The standing is derived from three inputs and nothing else:
 *
 * - Jollity's record (`JOLLITY_PARTICIPATION_KEY`, in Jollity's storage): when
 *   the player last took part from Jollity, which is first set when the worker
 *   sees a sign-up of their own (so its presence says one was seen on this
 *   build), and again on every later sign-up by hand that lands, or a tap that
 *   says take part again;
 * - Humanity's record (`HUMANITY_PARTICIPATION_KEY`, in Humanity's storage):
 *   the player's last word in Humanity, out, back in, or skip one game (by
 *   its index), and when;
 * - the chain: the index of the game it runs, whether it holds the player
 *   for it, and whether it seats them among its players (`Game.Players`).
 *
 * Each product writes only its own record and reads the other's through a
 * storage grant, so neither can overwrite the other's word. The newest act
 * wins: the player is out when their opt-out is newer than every act of
 * taking part, in either product, and sits a game out when their skip of it
 * is. Both stamps come from the same phone's clock. An equal stamp goes to the
 * opt-out or the skip, the side that signs nothing.
 * A surface stamps a new act after every act it was shown (`actAt`), so a
 * clock set back between two acts never puts the newer one behind. A record
 * without its stamp does not parse.
 *
 *     state            derived from                                  automatic sign-up  reminders
 *     new              no act in either record, and no seat          no                 as the chain says
 *     taking-part      an act of taking part, newer than any out,    yes                as the chain says
 *                      or no act in either record and a seat in
 *                      Game.Players (`seated`)
 *     opted-out        an out newer than every act, chain not holding no                 none
 *     opted-out-held   the same, and the chain holds them            no                 none
 *     skipping         a skip newer than every act, of the game the  no                 none
 *                      chain runs or a later one (or the chain read
 *                      unread), chain not holding them
 *     skipping-held    the same, and the chain holds them            no                 none
 *     unknown          a record unread, or not parsed (see below)   no                 hold: book and cancel nothing
 *
 *     new            --sign-up of their own lands (Jollity)-->   taking-part
 *     taking-part    --opt out (Humanity)-->                     opted-out | opted-out-held
 *     taking-part    --skip the next game (Humanity)-->          skipping | skipping-held
 *     opted-out(-held), skipping(-held)
 *                    --take part (Humanity, or the chat)-->      taking-part
 *     opted-out, skipping
 *                    --sign-up by hand lands (any surface)-->    taking-part
 *     skipping(-held) --the chain runs a later game-->           taking-part, with no write
 *
 * Jollity's record unread is unknown. Humanity's unread is unknown only for a
 * player Jollity saw take part: one it saw no act of is new, seated or not,
 * since Humanity offers the opt-out to a player who takes part, and only a
 * wiped Jollity storage could hide one. A seat then signs nothing, and the
 * reminders still follow the chain. So a host
 * whose Humanity storage never answers still reminds a new player as before,
 * and a taking-part player's standing waits for the answer.
 *
 * A seat with no act on record is taking part (the owner's call of 22 Dec):
 * a player the chain seats in `Game.Players` signed up for a game once, from
 * before either record existed, so the automatic sign-up covers them, as it
 * would had the worker seen that sign-up. It is derived, never written: a
 * product hands the seat in (`seated`), and an opt-out or a skip in either
 * record still wins over it as over any act. Until Jollity's record holds a
 * try of the worker's for the game the chain runs, such a standing is marked
 * `bySeat`: nothing yet shows a worker will sign them up, so the surfaces
 * keep their sign-up button. A seat that is unread is no
 * seat, and a parked one (`Game.ArchivedPlayers`) is none either: coming back
 * restarts the misses, so that stays the player's own tap.
 *
 * An automatic sign-up never changes the standing: it is the worker's, not an
 * act of the player's. The chain cannot take a sign-up back, so a player who
 * opts out or skips while signed up for the game the chain runs stays on its
 * list: `opted-out-held` or `skipping-held`, treated as not coming.
 *
 * A skip names the one game sat out. It holds while the chain runs that game
 * or an earlier one, and while the chain read is unread; once the chain runs
 * a later game it is over and the player takes part, though nobody wrote a
 * word. A skip signs nothing and takes nothing off the chain.
 *
 * Everything here is pure and depends on no product and no SDK.
 */

/** Jollity's record, under this key in Jollity's host storage. */
export const JOLLITY_PARTICIPATION_KEY = "jollity.participation"

/** Humanity's record, under this key in Humanity's host storage. */
export const HUMANITY_PARTICIPATION_KEY = "humanity.participation"

/**
 * The value of the `open` parameter of a link to Humanity's card that brings
 * the weekly games, and the opt-out, into view: the chat's Opt out sends it.
 */
export const HUMANITY_OPEN_GAMES = "games"

/**
 * Jollity's record as far as the standing reads it. The worker keeps more on
 * the same record (the tries of its automatic sign-up, what the host held).
 */
export interface JollityParticipation {
  /**
   * When the player last took part from Jollity, in device-clock
   * milliseconds: set when the worker first sees a sign-up of their own, and
   * again on a sign-up by hand that lands or a tap on Take part again. Absent
   * while Jollity saw no act of the player's (the worker keeps its tries for
   * a player who took part from Humanity alone).
   */
  tookPartAt?: number
  /** The worker's automatic sign-up for one game, as far as the standing reads it. */
  game?: { index: number; signedUp?: boolean; stopped?: string }
}

/** Humanity's record: the player's last word there on the weekly games. */
export type HumanityParticipation =
  | {
      /** Opted out of the weekly games, or back in. */
      choice: "out" | "in"
      /** Device-clock milliseconds. */
      at: number
    }
  | {
      /** Sits one game out, and takes part again from the game after it. */
      choice: "skip"
      at: number
      /** The index of the game sat out. */
      game: number
    }

/** The game the chain runs, while the player can still be in it: from its registration until its play ends. */
export interface ParticipationGame {
  index: number
  /** Whether the chain holds the player for it; null while the read cannot say. */
  registered: boolean | null
  /** Whether its registration takes sign-ups now. */
  open: boolean
}

export interface ParticipationInput {
  /** Jollity's record: null for none, undefined when it could not be read or did not parse. */
  jollity: JollityParticipation | null | undefined
  /** Humanity's record: null for none, undefined when it could not be read or did not parse. */
  humanity: HumanityParticipation | null | undefined
  /** Null while the chain runs no game the player could still be in. */
  game: ParticipationGame | null
  /**
   * The index of the game the chain runs, whatever its phase, which ends a
   * skip of an earlier one; undefined while it is unread or the chain runs
   * none. A surface drawing a later game passes that game's index.
   */
  runningIndex: number | undefined
  /**
   * Whether the chain seats the player in `Game.Players` (not archived): with
   * no act in either record, a seat is taking part. Absent, null or false is
   * no seat (unread, archived, or none).
   */
  seated?: boolean | null
}

/**
 * Where a taking-part player stands with the game the chain runs: none to
 * speak of, the worker signing them up, registered (by hand, or by the
 * worker), or the worker gave up on this game.
 */
export type TakingPartGame = "none" | "signing" | "registered" | "signed-up-automatically" | "gave-up"

export type Participation =
  | { state: "unknown" }
  | { state: "new" }
  /**
   * `bySeat`: taking part by the seat alone (no act in either record), while
   * Jollity's record holds no try of the worker's for the game the chain
   * runs. Nothing yet shows that a worker will sign them up (a host may run
   * none, or give it no storage), so a surface keeps its own sign-up on
   * offer; the worker still signs them up.
   */
  | { state: "taking-part"; game: TakingPartGame; bySeat?: true }
  | { state: "opted-out" }
  | { state: "opted-out-held" }
  | { state: "skipping" }
  | { state: "skipping-held" }

export type ParticipationState = Participation["state"]

/** What a standing does: whether the worker signs the player up, and which reminders they get. */
export interface ParticipationEffects {
  autoSignUp: boolean
  /**
   * `follow-chain`: the reminders of a registered or signing-up player, as
   * the chain says; `none`: no host reminder and no notification of the
   * worker's, whatever the chain says; `hold`: book nothing and cancel
   * nothing until the standing is known again.
   */
  reminders: "follow-chain" | "none" | "hold"
}

/** The acts that change the standing: `skip` names the game sat out. Jollity records only `take-part`. */
export type ParticipationAct = "take-part" | "opt-out" | { skip: number }

/** The newest act in either record, or -Infinity for none. */
function newestIn(jollity: JollityParticipation | null | undefined, humanity: HumanityParticipation | null | undefined): number {
  return Math.max(jollity?.tookPartAt ?? -Infinity, humanity?.choice === "in" ? humanity.at : -Infinity)
}

/** The standing the inputs say. */
export function participation({ jollity, humanity, game, runningIndex, seated }: ParticipationInput): Participation {
  if (jollity === undefined) return { state: "unknown" }
  // With Humanity unread, a player Jollity saw no act of is new, seat or none:
  // the reminders follow the chain, and the seat signs nothing until
  // Humanity's answer says no opt-out stands against it.
  if (humanity === undefined) return newestIn(jollity, null) === -Infinity ? { state: "new" } : { state: "unknown" }
  const inAt = newestIn(jollity, humanity)
  // an equal stamp goes to the opt-out or the skip, which sign nothing in the player's name
  const out = humanity !== null && humanity.choice !== "in" && humanity.at >= inAt ? humanity : null
  const held = game?.registered === true
  if (out?.choice === "out") return { state: held ? "opted-out-held" : "opted-out" }
  if (out?.choice === "skip" && !(runningIndex !== undefined && runningIndex > out.game)) return { state: held ? "skipping-held" : "skipping" }
  // a skip that is over is an act of taking part
  if (inAt === -Infinity && out === null && seated !== true) return { state: "new" }
  const taking: Participation = { state: "taking-part", game: takingPartGame(jollity, game) }
  // by the seat alone, and no try of the worker's for this game on record yet
  return inAt === -Infinity && out === null && (game === null || jollity?.game?.index !== game.index) ? { ...taking, bySeat: true } : taking
}

/**
 * Whether the standing sits the player out of the game the chain runs,
 * opted out or skipping it: `held` while the chain holds them for it all the
 * same, `off` while it does not; null for any other standing.
 */
export function sittingOut(standing: Participation): "off" | "held" | null {
  switch (standing.state) {
    case "opted-out":
    case "skipping":
      return "off"
    case "opted-out-held":
    case "skipping-held":
      return "held"
    default:
      return null
  }
}

function takingPartGame(jollity: JollityParticipation | null, game: ParticipationGame | null): TakingPartGame {
  if (game === null) return "none"
  const tries = jollity?.game?.index === game.index ? jollity.game : undefined
  if (game.registered === true) return tries?.signedUp ? "signed-up-automatically" : "registered"
  if (tries?.stopped !== undefined) return "gave-up"
  return game.registered === false && game.open ? "signing" : "none"
}

export function participationEffects(standing: Participation): ParticipationEffects {
  switch (standing.state) {
    case "unknown":
      return { autoSignUp: false, reminders: "hold" }
    case "new":
      return { autoSignUp: false, reminders: "follow-chain" }
    case "taking-part":
      return { autoSignUp: true, reminders: "follow-chain" }
    case "opted-out":
    case "opted-out-held":
    case "skipping":
    case "skipping-held":
      return { autoSignUp: false, reminders: "none" }
  }
}

/**
 * The stamp of an act made now: after every act in either record, so a clock
 * set back since the last one never puts the new act behind it.
 */
export function actAt(nowMs: number, jollity: JollityParticipation | null | undefined, humanity: HumanityParticipation | null | undefined): number {
  const newest = Math.max(jollity?.tookPartAt ?? -Infinity, humanity?.at ?? -Infinity)
  return Math.max(nowMs, newest + 1)
}

/** Humanity's record after the player's act there. */
export function humanityAct(act: ParticipationAct, nowMs: number, jollity: JollityParticipation | null | undefined, humanity: HumanityParticipation | null | undefined): HumanityParticipation {
  const at = actAt(nowMs, jollity, humanity)
  if (typeof act === "object") return { choice: "skip", at, game: act.skip }
  return { choice: act === "opt-out" ? "out" : "in", at }
}

const finite = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value)

/** Jollity's record as the standing reads it: null for none, undefined for one that does not parse. */
export function parseJollityParticipation(stored: unknown): JollityParticipation | null | undefined {
  if (stored === null) return null
  if (typeof stored !== "object" || stored === undefined) return undefined
  const { tookPartAt, game } = stored as Record<string, unknown>
  if (tookPartAt !== undefined && !finite(tookPartAt)) return undefined
  const stamp = tookPartAt === undefined ? {} : { tookPartAt }
  if (game === undefined) return stamp
  if (typeof game !== "object" || game === null) return undefined
  const { index, signedUp, stopped } = game as Record<string, unknown>
  if (typeof index !== "number" || !Number.isInteger(index)) return undefined
  return {
    ...stamp,
    game: { index, ...(signedUp === true ? { signedUp: true } : {}), ...(typeof stopped === "string" ? { stopped } : {}) },
  }
}

/**
 * Humanity's record: null for none, undefined for one that does not parse. A
 * choice this build does not know does not parse, so it is unknown and signs
 * nothing, never taken for back in.
 */
export function parseHumanityParticipation(stored: unknown): HumanityParticipation | null | undefined {
  if (stored === null) return null
  if (typeof stored !== "object" || stored === undefined) return undefined
  const { choice, at, game } = stored as Record<string, unknown>
  if (!finite(at)) return undefined
  if (choice === "skip") return typeof game === "number" && Number.isInteger(game) ? { choice, at, game } : undefined
  if (choice !== "out" && choice !== "in") return undefined
  return { choice, at }
}
