// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * The Membership news in the Weekly Game room: one line per change of where
 * the player stands (@individuality/standing), each said once.
 *
 * `announced` is the whole of the dedupe: a line whose kind is in it is not
 * planned again until the player leaves the state it is about, which arms it
 * for the next time. `membership` and `claim` are said once and never armed
 * again. Nothing here is about the player's own skip or opt-out: the choice
 * only moves the seat between playing and sitting out, which no line reads.
 *
 * The record also remembers the last stage it saw, on which chain. That is
 * how the chat learns a Membership was removed: the worker holds no key of
 * the person, so a member whose score row is gone would read as a new player
 * (`removedBefore`). Humanity's removed record says the same where Humanity
 * saw it first. A chain that started over under the same genesis is another
 * chain: nothing seen before it says anything of the player now. It shows as
 * a block below the oldest the record saw, or as one below the newest that
 * was made later than it, which on one chain cannot be.
 *
 * The first observation on a chain is a quiet baseline: what it finds already
 * so is marked without a line, except that a member who is out of the games
 * or can be removed is told once (the owner's call: those two alone). A record of the
 * version before keeps all it announced and starts from that baseline.
 *
 * Pure module: types, parsing of untrusted storage, the fold and the tree.
 */
import { rowClearsRemoved } from "@individuality/shared-records"
import { holdsMembership, type BlockSample, type PlayerStanding } from "@individuality/standing"
import { ACTION_OPEN_HUMANITY, ACTION_USERNAME, DARK_THEME_ART_WELL, artCard, button, doneButton, formatDay, spacer, type ColorToken, type RenderNode } from "../card"

export const MESSAGE_MEMBERSHIP = "jollity.membership"

export type MembershipMessageKind =
  | "membership"
  | "claim"
  | "suspended"
  | "restored"
  | "at-risk"
  | "out"
  | "removable"
  | "restore-ready"
  | "removed"
  | "candidate-reset"

/** What one posted line says, and the picture it is drawn with. */
export interface MembershipLine {
  text: string
  /** `notice` is a line with no picture. */
  status: "ready" | "claim" | "suspended" | "back" | "notice"
  /** The line carries Claim username. */
  claim?: boolean
  /** The line carries Open Humanity: what it asks for only Humanity may sign. */
  humanity?: boolean
}

export interface MembershipObservation {
  /** The People chain the standing was read from. */
  genesis: string
  /** Where the player stands. An unread one (`unknown`) changes nothing. */
  standing: PlayerStanding
  /** The member still wears a numbered name, so the username is there to claim. */
  claimable: boolean
  /** The block the standing was read at: a later run measures the block time from the oldest, and a lower one is a chain that started over. */
  block?: BlockSample
  /** The score row's attendance byte; absent or null with no row. A game recorded changes it, a tier change does not. */
  history?: number | null
}

type SeenStage = Exclude<PlayerStanding["stage"], "unknown">

const MEMBERSHIP_RECORD_VERSION = 2 as const

export interface MembershipRecord {
  version: typeof MEMBERSHIP_RECORD_VERSION
  /** The chain `stage` was seen on; null before the first observation of this version. */
  genesis: string | null
  /** Null until the first observation: the baseline the rest is diffed against. */
  stage: SeenStage | null
  /** The game recognised the player when last seen, so a score row gone since means the Membership was removed. */
  held: boolean
  claimable: boolean
  /** Set on the step from suspended back to holding Membership, until the `restored` line goes out. */
  restoredPending: boolean
  /** Set when a candidate's score row is gone and they are new again, until the `candidate-reset` line goes out. */
  resetPending: boolean
  /** The oldest block seen on `genesis`, from which a later run measures the block time. */
  block: BlockSample | null
  /** The newest block seen on `genesis`: a lower one made later is a chain that started over. Null on a record from before it was kept. */
  newest: BlockSample | null
  /**
   * The attendance byte when the `at-risk` line was said: the line is armed
   * again only once a game is recorded since, so a tier change alone never
   * says it twice. Null when unknown, or the line is not said.
   */
  atRiskHistory: number | null
  announced: MembershipMessageKind[]
}

const KINDS: readonly MembershipMessageKind[] = ["membership", "claim", "suspended", "restored", "at-risk", "out", "removable", "restore-ready", "removed", "candidate-reset"]
const STAGES: readonly SeenStage[] = ["new", "candidate", "finishing", "member", "suspended", "removed"]

export function emptyMembershipRecord(): MembershipRecord {
  return { version: MEMBERSHIP_RECORD_VERSION, genesis: null, stage: null, held: false, claimable: false, restoredPending: false, resetPending: false, block: null, newest: null, atRiskHistory: null, announced: [] }
}

const count = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value)

function blockOf(raw: unknown): BlockSample | null {
  if (typeof raw !== "object" || raw === null) return null
  const { number, timestampMs } = raw as Record<string, unknown>
  return count(number) && count(timestampMs) ? { number, timestampMs } : null
}

/**
 * Parse untrusted storage. Anything unreadable starts over from no baseline.
 * Never throws.
 *
 * A version 1 record keeps all it announced, so no `membership` or `claim`
 * line is said twice, and nothing else: it names no chain and no stage this
 * version knows, so the next observation is its baseline. A stage this build
 * does not know is read the same way.
 */
export function sanitizeMembershipRecord(raw: unknown): MembershipRecord {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return emptyMembershipRecord()
  const value = raw as Record<string, unknown>
  if (value.version !== 1 && value.version !== MEMBERSHIP_RECORD_VERSION) return emptyMembershipRecord()
  const stage = value.version !== 1 && STAGES.includes(value.stage as SeenStage) ? (value.stage as SeenStage) : null
  return {
    version: MEMBERSHIP_RECORD_VERSION,
    genesis: stage !== null && typeof value.genesis === "string" ? value.genesis : null,
    stage,
    held: stage !== null && value.held === true,
    claimable: value.claimable === true,
    restoredPending: value.restoredPending === true && (stage === "member" || stage === "finishing"),
    resetPending: value.resetPending === true && stage === "new",
    block: stage === null ? null : blockOf(value.block),
    newest: stage === null ? null : blockOf(value.newest),
    atRiskHistory: count(value.atRiskHistory) && Array.isArray(value.announced) && value.announced.includes("at-risk") ? value.atRiskHistory : null,
    announced: Array.isArray(value.announced) ? KINDS.filter((kind) => (value.announced as unknown[]).includes(kind)) : [],
  }
}

/**
 * Whether a read at block `at` of `genesis` is of the chain the record saw:
 * the same genesis, no block below the oldest it saw there, and no block
 * below the newest it saw that was made after it. Either is a chain that
 * started over. A lower block made earlier is the same chain read behind
 * its tip (another node, a reorg), and stays so.
 */
function sameChain(record: MembershipRecord, genesis: string, at: BlockSample | undefined): boolean {
  if (record.genesis !== genesis) return false
  if (at === undefined) return true
  if (record.block !== null && at.number < record.block.number) return false
  return record.newest === null || at.number >= record.newest.number || at.timestampMs < record.newest.timestampMs
}

/**
 * Whether the record says this account's Membership was removed, for a chain
 * read that cannot: the worker holds no key of the person, so it cannot ask
 * the ring. True when the game recognised the player when last seen on this
 * chain and the score row is gone now, and from then on until a row with a
 * recognition is seen again (`rowClearsRemoved`): a seat taken again as a
 * candidate does not bring the Membership back. `recognition` is the row's,
 * null for none, and `block` the block the row was read at. The answer goes
 * into the read as `removedOnRecord`.
 */
export function removedBefore(record: MembershipRecord, genesis: string, recognition: string | null, block?: BlockSample): boolean {
  if (!sameChain(record, genesis, block)) return false
  if (record.stage === "removed") return !rowClearsRemoved(recognition)
  return record.held && recognition === null
}

/**
 * The block a run starts its block-time measure from, on the chain it reads
 * at `at`; null for none, and for a chain that started over, whose blocks
 * measure nothing against the old one's.
 */
export function blockBefore(record: MembershipRecord, genesis: string, at?: BlockSample): BlockSample | null {
  return sameChain(record, genesis, at) ? record.block : null
}

type Line = { kind: MembershipMessageKind; line: MembershipLine }

const withKind = (announced: readonly MembershipMessageKind[], kind: MembershipMessageKind) =>
  announced.includes(kind) ? [...announced] : [...announced, kind]

const seatOf = (standing: PlayerStanding) => ("seat" in standing ? standing.seat : null)

/**
 * Whether each line's state holds now: true, false, or null where the read
 * cannot say, which neither plans the line nor arms it again.
 */
function holding(standing: PlayerStanding, resetPending: boolean): Partial<Record<MembershipMessageKind, boolean | null>> {
  const seat = seatOf(standing)
  const seated = seat === "playing" || seat === "sitting-out"
  const archived = seat === "out" || seat === "removable"
  const member = holdsMembership(standing)
  // the restore of a suspension by another road is not the player's to send
  const ready = standing.stage === "suspended" && standing.cause === "missed-games" ? (standing.restore === null ? null : standing.restore === "ready") : false
  return {
    // only a seat the chain records misses for: an out member hears of it once they play again
    // a key waiting on the ring after a restore is suspended by a miss as a member is
    "at-risk": standing.stage === "member" || standing.stage === "finishing" ? (seated ? standing.atRisk : archived ? false : null) : false,
    out: member ? (seat === "out" ? true : seated ? false : null) : false,
    removable: member ? (seat === "removable" ? true : seated || seat === "out" ? false : null) : false,
    suspended: standing.stage === "suspended",
    // Humanity restores only a member who holds a seat; a parked one reads "play" (the standing's `parked`)
    "restore-ready": ready !== true ? ready : seat === "unread" ? null : seated,
    removed: standing.stage === "removed",
    // archived at score 0, or kicked out as a candidate and so new again
    "candidate-reset": (standing.stage === "candidate" && archived) || (standing.stage === "new" && resetPending),
  }
}

/** What the baseline marks without a line where it already holds: every state but a member's out and removable. */
const QUIET_AT_BASELINE: readonly MembershipMessageKind[] = ["suspended", "at-risk", "restore-ready", "removed", "candidate-reset"]

/**
 * The lines owed for the record as it stands, in posting order. A
 * `membership` line while the name is claimable carries the button, so it
 * also settles `claim`. A member who can be removed hears that alone, not
 * also that they are out. The out line waits only while its date is on its
 * way: the chain gives a block to count to, and the block time is not
 * measured yet. With no date to come (a seat nobody can kick out, a kickout
 * delay that cannot be read) it goes without one.
 */
function owedLines(record: MembershipRecord, standing: PlayerStanding, holds: ReturnType<typeof holding>): Line[] {
  const out: Line[] = []
  const owed = (kind: MembershipMessageKind) => !record.announced.includes(kind)
  const say = (kind: MembershipMessageKind, line: MembershipLine) => void (owed(kind) && out.push({ kind, line }))

  if (holds.removed === true) say("removed", MEMBERSHIP_COPY.removed)
  // back means a member again: one whose key still waits on the ring hears it then
  if (record.restoredPending && standing.stage === "member") say("restored", MEMBERSHIP_COPY.restored)
  if (standing.stage === "suspended") say("suspended", standing.cause === "missed-games" ? MEMBERSHIP_COPY.suspended : MEMBERSHIP_COPY.suspendedOtherwise)
  if (holds["restore-ready"] === true) say("restore-ready", MEMBERSHIP_COPY.restoreReady)
  if (standing.stage === "member") {
    if (owed("membership")) say("membership", MEMBERSHIP_COPY.member(record.claimable))
    else if (record.claimable) say("claim", MEMBERSHIP_COPY.claim)
  }
  if (holds["at-risk"] === true) say("at-risk", MEMBERSHIP_COPY.atRisk)
  const deadline = "seat" in standing && standing.seat === "out" ? standing.deadline : null
  if (holds.removable === true && owed("removable")) say("removable", MEMBERSHIP_COPY.removable)
  else if (holds.out === true && !(deadline !== null && deadline.aroundMs === null)) say("out", MEMBERSHIP_COPY.out(deadline?.aroundMs ?? null))
  if (holds["candidate-reset"] === true) say("candidate-reset", MEMBERSHIP_COPY.candidateReset)
  return out
}

/** Remember that a line went out. */
function sent(record: MembershipRecord, kind: MembershipMessageKind): MembershipRecord {
  let announced = withKind(record.announced, kind)
  if (kind === "membership" && record.claimable) announced = withKind(announced, "claim")
  // the removable line says all the out line would
  if (kind === "removable") announced = withKind(announced, "out")
  return {
    ...record,
    restoredPending: kind === "restored" ? false : record.restoredPending,
    resetPending: kind === "candidate-reset" ? false : record.resetPending,
    announced,
  }
}

/**
 * Fold one read into the record: what it says of the player now, and the
 * lines owed for it, already marked as said (the caller stores the record
 * before it posts, so a post that fails is not said twice).
 *
 * The first observation on a chain is a baseline: a standing member (stage
 * `member`: a key still waiting on the ring is congratulated once it is in)
 * gets `membership` marked without a line, so nobody hears stale news on the
 * worker's first boot (the username claim stays owed), and what it finds
 * already so is marked too (`QUIET_AT_BASELINE`). A return from suspension is
 * marked the same way, which `restored` announces instead.
 *
 * A state that no longer holds arms its line again. Entering suspended arms
 * `restored`. A read on another chain than the last, or on one that started
 * over, starts from no stage, and keeps what was announced.
 */
export function foldMembership(record: MembershipRecord, observed: MembershipObservation): { record: MembershipRecord; owed: Line[] } {
  const { standing } = observed
  if (standing.stage === "unknown") return { record, owed: [] }
  const before: MembershipRecord =
    record.genesis === null || sameChain(record, observed.genesis, observed.block)
      ? record
      : { ...record, stage: null, held: false, restoredPending: false, resetPending: false, block: null, newest: null }
  const previous = before.stage
  const member = holdsMembership(standing)
  // a candidate, or one about to register, whose row is gone: kicked out, and new again
  const resetPending = standing.stage === "new" && (before.resetPending || ((previous === "candidate" || previous === "finishing") && !before.held))
  const holds = holding(standing, resetPending)

  let announced = [...before.announced]
  // at the baseline only a member is met as one: a key still waiting on the ring hears the congratulation once it is in
  if ((previous === null && standing.stage === "member") || (member && previous === "suspended")) announced = withKind(announced, "membership")
  const history = observed.history ?? null
  // at risk no longer by a tier change alone, no game recorded since it was said: not said again
  const tierOnly = (kind: MembershipMessageKind) => kind === "at-risk" && history !== null && before.atRiskHistory === history
  for (const kind of KINDS) if (holds[kind] === false && !tierOnly(kind)) announced = announced.filter((each) => each !== kind)
  if (previous !== null && previous !== "suspended" && standing.stage === "suspended") announced = announced.filter((kind) => kind !== "restored")
  if (previous === null) for (const kind of QUIET_AT_BASELINE) if (holds[kind] === true) announced = withKind(announced, kind)

  const older = before.block === null || (observed.block !== undefined && observed.block.number < before.block.number) ? (observed.block ?? null) : before.block
  const newer = before.newest === null || (observed.block !== undefined && observed.block.number > before.newest.number) ? (observed.block ?? before.newest) : before.newest
  let next: MembershipRecord = {
    version: MEMBERSHIP_RECORD_VERSION,
    genesis: observed.genesis,
    stage: standing.stage,
    // a Membership of the game's own: one recognised by another road does not end with the score row
    held:
      (standing.stage === "member" && standing.origin === "games") ||
      (standing.stage === "finishing" && standing.step === "ring") ||
      standing.stage === "suspended" ||
      standing.stage === "removed",
    claimable: observed.claimable,
    restoredPending: member && (previous === "suspended" || before.restoredPending),
    resetPending,
    block: older,
    newest: newer,
    atRiskHistory: before.atRiskHistory,
    announced,
  }
  const owed = owedLines(next, standing, holds)
  for (const { kind } of owed) next = sent(next, kind)
  const saidBefore = before.announced.includes("at-risk") && before.atRiskHistory !== null && next.announced.includes("at-risk")
  next = { ...next, atRiskHistory: next.announced.includes("at-risk") ? (saidBefore ? before.atRiskHistory : history) : null }
  return { record: next, owed }
}

/** ASCII only: the host reads the worker bundle as Latin-1. The words are Humanity's, so both say one thing. */
export const MEMBERSHIP_COPY = {
  member: (claimable: boolean): MembershipLine =>
    claimable
      ? { text: "Congratulations, you are a Polkadot Member! Claim your username.", status: "ready", claim: true }
      : { text: "Congratulations, you are a Polkadot Member!", status: "ready" },
  claim: { text: "Your username is ready to claim.", status: "claim", claim: true } as MembershipLine,
  atRisk: { text: "Your Membership is at risk. Play the next game to keep it.", status: "notice" } as MembershipLine,
  /** `aroundMs` is an estimate from the block time, so the date is always "around"; null says it without one. */
  out: (aroundMs: number | null): MembershipLine => ({
    text:
      aroundMs === null
        ? "You're out of the games. Your Membership stands. Play a game soon to keep it."
        : `You're out of the games. Your Membership stands until around ${formatDay(Math.floor(aroundMs / 1000))}. Play a game before then to keep it.`,
    status: "notice",
  }),
  removable: { text: "Anyone can now remove your Membership. Play the next game to keep it.", status: "notice" } as MembershipLine,
  suspended: { text: "Your Membership is suspended. Play games to rebuild your score and it comes back.", status: "suspended" } as MembershipLine,
  /** Suspended by another road than missed games, which no game undoes: the line says only that it is so. */
  suspendedOtherwise: { text: "Your Membership is suspended.", status: "suspended" } as MembershipLine,
  /** Only Humanity may sign for the person (the host's personhood-product gate), so the chat cannot restore it itself: it opens Humanity. */
  restoreReady: { text: "Your Membership is ready to come back. Open Humanity to restore it.", status: "suspended", humanity: true } as MembershipLine,
  restored: { text: "Your Membership is back.", status: "back" } as MembershipLine,
  // The same line for a person root suspended who never had a score row, so it says nothing of how.
  removed: {
    text: "Your Membership has ended. This account was removed after a long time out of the games, so it can't become a member again. To come back you would start over as a new person.",
    status: "suspended",
  } as MembershipLine,
  candidateReset: { text: "Your progress went back to the start. Play a game to begin again.", status: "notice" } as MembershipLine,
}

// The file of the suspended picture keeps the name it shipped under.
const ART: Record<MembershipLine["status"], string | null> = {
  ready: "chat-card/member-ready.png",
  claim: "chat-card/member-ready.png",
  suspended: "chat-card/member-paused.png",
  back: "chat-card/member-back.png",
  notice: null,
}

const CLAIM_USERNAME = "Claim username"
const CLAIMED = "Claimed"
const OPEN_HUMANITY = "Open Humanity"

/** The tree of one posted line. `nameSet` greys Claim username once the name is claimed. */
export function membershipTree(line: MembershipLine, nameSet = false, well: ColorToken = DARK_THEME_ART_WELL): RenderNode {
  const rest = line.claim
    ? [spacer(12), nameSet ? doneButton(CLAIMED) : button(CLAIM_USERNAME, ACTION_USERNAME)]
    : line.humanity
      ? [spacer(12), button(OPEN_HUMANITY, ACTION_OPEN_HUMANITY)]
      : []
  return artCard(ART[line.status] ?? null, line.text, rest, well)
}

/** The status a line was posted with before this build, which a card already in the room still carries. */
const LEGACY_STATUS: Record<string, MembershipLine["status"]> = { paused: "suspended" }

/** A posted payload, or null when it is not one. */
export function membershipLineOf(payload: unknown): MembershipLine | null {
  if (typeof payload !== "object" || payload === null) return null
  const { text, status: posted, claim, humanity } = payload as Record<string, unknown>
  if (typeof text !== "string" || typeof posted !== "string") return null
  const status = LEGACY_STATUS[posted] ?? posted
  if (!Object.hasOwn(ART, status)) return null
  return { text, status: status as MembershipLine["status"], ...(claim === true ? { claim: true } : {}), ...(humanity === true ? { humanity: true } : {}) }
}
