// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * WHERE THE PLAYER IS AFTER A GAME, kept over a closed app.
 *
 * No host brings a killed app back to the page it was on: iOS keeps its tabs in
 * memory, and Android saves the address of the last full page load, which the
 * app's own moves between screens never are. Both open home. So the step the
 * player has reached (the draw, the collectables screen, done) is one record in
 * host storage (lib/checkpoint-store), and home reads it back.
 *
 * It holds a place, never a result: both screens read the chain again. One game
 * is kept, the newest. What an older one earned is minted by the chat worker a
 * day after its award, whether or not the player came back for it.
 *
 * THE NEXT GAME COMES FIRST (`returnPlan`). A plain open goes straight back
 * only when home has nothing to ask of the player: no sign-up to press, no
 * cancelled game to tell of, and no seat in a game within NEXT_GAME_SOON_S.
 * Otherwise home shows, with a way back on it. The waiting room and a game to
 * go into show nothing of it, and it is offered again after them.
 *
 * Pure: the clock and the storage are the callers'.
 */
import type { GameStatus } from "./game-source"
import { homeSituation } from "./home-screen"

export type CheckpointStep = "draw" | "collectables" | "done"

export interface Checkpoint {
  game: number
  step: CheckpointStep
  /** when the record was made, device unix seconds */
  at: number
  /** the game's kickoff: tells the game /game would open on, and a chain whose count started over */
  gameAt?: number
  /** the player went on without closing the collectables: offered, never opened for them */
  left?: true
}

/** a plain open goes straight back for this long, as lib/post-game remembers its game */
export const RESUME_MAX_AGE_S = 3 * 60 * 60
/** the way back is offered for this long: the worker mints what is left after a day */
export const OFFER_MAX_AGE_S = 24 * 60 * 60
/** with a seat in a game this close, home's countdown is not skipped */
export const NEXT_GAME_SOON_S = 10 * 60

const RANK: Record<CheckpointStep, number> = { draw: 0, collectables: 1, done: 2 }

const expired = (checkpoint: Checkpoint, now: number) => Math.abs(now - checkpoint.at) >= OFFER_MAX_AGE_S

/** what storage held, or null for anything that is not a checkpoint */
export function parseCheckpoint(raw: string | null): Checkpoint | null {
  if (!raw) return null
  try {
    const value = JSON.parse(raw) as Partial<Checkpoint> | null
    if (!value || !Number.isInteger(value.game) || (value.game as number) < 0) return null
    if (typeof value.step !== "string" || !Object.hasOwn(RANK, value.step) || !Number.isFinite(value.at)) return null
    return {
      game: value.game as number,
      step: value.step,
      at: value.at as number,
      ...(Number.isFinite(value.gameAt) ? { gameAt: value.gameAt } : {}),
      ...(value.left === true ? { left: true as const } : {}),
    }
  } catch {
    return null
  }
}

/**
 * The record after the player reached `next`. A game only moves forward, so a
 * draw opened again never undoes the collectables after it, and an older game
 * never replaces a newer one. An expired record, or one whose game kicked off
 * earlier under a higher index (a test chain that was reset), holds nothing back.
 */
export function advance(previous: Checkpoint | null, next: Checkpoint): Checkpoint {
  if (!previous || expired(previous, next.at)) return next
  if (previous.game === next.game) return RANK[next.step] > RANK[previous.step] ? { ...previous, step: next.step } : previous
  if (previous.game < next.game) return next
  const startedOver = previous.gameAt !== undefined && next.gameAt !== undefined && next.gameAt > previous.gameAt
  return startedOver ? next : previous
}

/** The player went on from this game's collectables without closing them. */
export function leave(previous: Checkpoint | null, game: number): Checkpoint | null {
  return previous?.game === game && previous.step !== "done" ? { ...previous, left: true } : previous
}

export function checkpointHref({ game, step }: Checkpoint): string {
  return `${step === "draw" ? "/prize-draw" : "/collectables"}?game=${game}`
}

/** Is there nothing on home the player should see first? */
function homeIsIdle(status: GameStatus, now: number): boolean {
  switch (status.kind) {
    case "none":
    case "scheduled":
    case "processing":
      return true
    case "registration":
      return status.registered && status.gameAt - now > NEXT_GAME_SOON_S
    case "starting":
      // unregistered: a game they can no longer join
      return !status.registered || status.gameAt - now > NEXT_GAME_SOON_S
    case "live":
      return true // one to go into never gets here (returnPlan)
    default:
      return false
  }
}

export type ReturnPlan =
  /** not known yet */
  | { kind: "wait" }
  /** on to this page, once home's gates have run (lib/front-door arrivalStep) */
  | { kind: "go"; href: string }
  /** home stays, with a way back to `offer` when there is one */
  | { kind: "home"; offer: Checkpoint | null }

const HOME: ReturnPlan = { kind: "home", offer: null }

/**
 * What a page load on home does about the game before.
 *
 * `arrival` is the game page the load came in on, if any (lib/front-door): a
 * reload or a crash on that page, so it goes back to it whatever the next
 * sign-up is doing, on the step the record says. `checkpoint` is undefined
 * while it is being read. `joinedAt` is the kickoff of the game this device
 * last went into (lib/joined). `auto` is whether this load may still go back by
 * itself: once, and not for a player sent here for the tutorial.
 */
export function returnPlan({
  arrival,
  checkpoint,
  status,
  now,
  hostOnly,
  joinedAt,
  auto,
}: {
  arrival: string | null
  checkpoint: Checkpoint | null | undefined
  status: GameStatus
  now: number
  hostOnly: boolean
  joinedAt: number | null
  auto: boolean
}): ReturnPlan {
  const asToday: ReturnPlan = arrival === null ? HOME : { kind: "go", href: arrival }
  if (hostOnly) return asToday
  if (status.kind === "loading") return { kind: "wait" }
  const [path, query] = (arrival ?? "").split("?")
  const toGame = path?.replace(/\/$/, "") === "/game"
  const { inWaiting, goesIn } = homeSituation(status, now)
  // the game wins. /game is arrivalStep's to judge: this device may be in it
  if (inWaiting || goesIn) return toGame ? asToday : HOME
  if (checkpoint === undefined) return { kind: "wait" }
  if (checkpoint === null || expired(checkpoint, now)) return asToday

  if (arrival !== null) {
    if (toGame) {
      // /game for a game whose report has landed has nothing left but to replay its draw
      if (checkpoint.gameAt === undefined || checkpoint.gameAt !== joinedAt) return asToday
    } else {
      const game = new URLSearchParams(query).get("game")
      // a newer game than the record: its write was lost
      if (game && Number(game) > checkpoint.game) return asToday
    }
    return checkpoint.step === "done" ? HOME : { kind: "go", href: checkpointHref(checkpoint) }
  }

  if (checkpoint.step === "done") return HOME
  const fresh = Math.abs(now - checkpoint.at) < RESUME_MAX_AGE_S
  if (auto && !checkpoint.left && fresh && homeIsIdle(status, now)) return { kind: "go", href: checkpointHref(checkpoint) }
  return { kind: "home", offer: checkpoint }
}

/**
 * What the next game asks of the screens after the last one.
 *  - "now": its waiting room is open, or it runs, and this device is not in it: home takes the player in
 *  - "soon": a seat in a game within NEXT_GAME_SOON_S: the way out is home, not Humanity
 */
export function nextGameCall(status: GameStatus, now: number, joinedAt: number | null): "now" | "soon" | null {
  const { inWaiting, goesIn, registered, gameAt } = homeSituation(status, now)
  // the game just played can still read as live as its report lands
  if ((status.kind === "waiting" || status.kind === "live") && status.gameAt === joinedAt) return null
  if (inWaiting || goesIn) return "now"
  return registered && gameAt !== undefined && gameAt - now <= NEXT_GAME_SOON_S ? "soon" : null
}
