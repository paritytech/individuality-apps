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
 * saw it first.
 *
 * The first observation of a record this build did not write is a quiet
 * baseline: what it finds already so is marked without a line, except that a
 * member who is out of the games, or can be removed, is told once.
 *
 * Pure module: types, parsing of untrusted storage, the planner and the tree.
 */
import { rowClearsRemoved } from "@individuality/shared-records"
import { holdsMembership, type BlockSample, type ChainStanding, type PlayerStanding } from "@individuality/standing"
import { ACTION_USERNAME, DARK_THEME_ART_WELL, artCard, button, doneButton, formatDay, spacer, type ColorToken, type RenderNode } from "../card"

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
}

export interface MembershipObservation {
  /** The People chain the standing was read from. */
  genesis: string
  /** Where the player stands. An unread one (`unknown`) changes nothing. */
  standing: PlayerStanding
  /** The member still wears a numbered name, so the username is there to claim. */
  claimable: boolean
  /** The block the standing was read at, kept so a later run measures the block time from its first read. */
  block?: BlockSample
  /**
   * Whether the date of an out member's removal is still on its way: the
   * kickout delay or the block time is unread, and a later read may say. The
   * line waits for it, and goes without a date only where there is none to
   * come (a seat nobody can kick out).
   */
  dateComing?: boolean
}

/** The stage the record last saw. `other` is all a version 1 record says of anyone but a member or a suspended one. */
type SeenStage = Exclude<PlayerStanding["stage"], "unknown"> | "other"

const MEMBERSHIP_RECORD_VERSION = 2 as const

export interface MembershipRecord {
  version: typeof MEMBERSHIP_RECORD_VERSION
  /** The chain `stage` was seen on; null before the first observation of this version. */
  genesis: string | null
  /** Null until the first observation: the baseline the rest is diffed against. */
  stage: SeenStage | null
  /** The game recognised the player when last seen, so a score row gone since means the Membership was removed. */
  held: boolean
  /** The first observation of this version has run, and what it found already so is marked. */
  quieted: boolean
  claimable: boolean
  /** Set on the step from suspended back to member, until the `restored` line goes out. */
  restoredPending: boolean
  /** Set when a candidate's score row is gone and they are new again, until the `candidate-reset` line goes out. */
  resetPending: boolean
  /** When an out member can be removed, in Unix milliseconds, an estimate; null for no date. */
  removalAroundMs: number | null
  /** The out line waits for its date (`MembershipObservation.dateComing`). */
  dateComing: boolean
  /** The oldest block seen on `genesis`, from which a later run measures the block time. */
  block: BlockSample | null
  announced: MembershipMessageKind[]
}

const KINDS: readonly MembershipMessageKind[] = ["membership", "claim", "suspended", "restored", "at-risk", "out", "removable", "restore-ready", "removed", "candidate-reset"]
const V1_KINDS: readonly MembershipMessageKind[] = ["membership", "claim", "suspended", "restored"]
const STAGES: readonly SeenStage[] = ["new", "candidate", "finishing", "member", "suspended", "removed", "other"]
const V1_STAGES: Record<string, SeenStage> = { member: "member", suspended: "suspended", other: "other" }

export function emptyMembershipRecord(): MembershipRecord {
  return {
    version: MEMBERSHIP_RECORD_VERSION,
    genesis: null,
    stage: null,
    held: false,
    quieted: false,
    claimable: false,
    restoredPending: false,
    resetPending: false,
    removalAroundMs: null,
    dateComing: false,
    block: null,
    announced: [],
  }
}

const kindsOf = (raw: unknown, known: readonly MembershipMessageKind[]) =>
  Array.isArray(raw) ? [...new Set(raw.filter((kind): kind is MembershipMessageKind => known.includes(kind as MembershipMessageKind)))] : []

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
 * A version 1 record is carried over with all it announced, so no
 * `membership` or `claim` line is said twice. Its standing becomes the last
 * stage, which keeps the suspended and restored lines in step. It names no
 * chain, so it is no ground to call a Membership removed (a network that
 * started over would read the same), and what the first observation finds
 * already so is still to be marked.
 */
export function sanitizeMembershipRecord(raw: unknown): MembershipRecord {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return emptyMembershipRecord()
  const value = raw as Record<string, unknown>
  if (value.version === 1) {
    const stage = value.standing === null ? null : V1_STAGES[value.standing as string]
    if (stage === undefined) return emptyMembershipRecord()
    return {
      ...emptyMembershipRecord(),
      stage,
      claimable: value.claimable === true,
      restoredPending: value.restoredPending === true && stage === "member",
      announced: kindsOf(value.announced, V1_KINDS),
    }
  }
  if (value.version !== MEMBERSHIP_RECORD_VERSION) return emptyMembershipRecord()
  const stage = value.stage
  if (stage !== null && !STAGES.includes(stage as SeenStage)) return emptyMembershipRecord()
  return {
    version: MEMBERSHIP_RECORD_VERSION,
    genesis: typeof value.genesis === "string" ? value.genesis : null,
    stage: stage as SeenStage | null,
    held: value.held === true,
    quieted: value.quieted === true,
    claimable: value.claimable === true,
    restoredPending: value.restoredPending === true && (stage === "member" || stage === "finishing"),
    resetPending: value.resetPending === true && stage === "new",
    removalAroundMs: count(value.removalAroundMs) ? value.removalAroundMs : null,
    dateComing: value.dateComing === true,
    block: blockOf(value.block),
    announced: kindsOf(value.announced, KINDS),
  }
}

/**
 * Whether the record says this account's Membership was removed, for a chain
 * read that cannot: the worker holds no key of the person, so it cannot ask
 * the ring. True when the game recognised the player when last seen on this
 * chain and the score row is gone now, and from then on until a row with a
 * recognition is seen again (`rowClearsRemoved`): a seat taken again as a
 * candidate does not bring the Membership back. `recognition` is the row's,
 * null for none. The answer goes into the read as `removedOnRecord`.
 */
export function removedBefore(record: MembershipRecord, genesis: string, recognition: string | null): boolean {
  if (record.genesis === null || record.genesis !== genesis) return false
  if (record.stage === "removed") return !rowClearsRemoved(recognition)
  return record.held && recognition === null
}

/** The block a run starts its block-time measure from, on the chain it reads; null for none. */
export function blockBefore(record: MembershipRecord, genesis: string): BlockSample | null {
  return record.genesis === genesis ? record.block : null
}

/**
 * One read as the news takes it. `dateComing` holds while an out member's
 * removal date may still be read: the seat can be kicked out, and the date
 * is not known yet.
 */
export function membershipObservation(genesis: string, chain: ChainStanding, standing: PlayerStanding, claimable: boolean): MembershipObservation {
  const kickable = chain.seat?.list === "archived" && chain.seat.archivedSince !== null
  const dated = "seat" in standing && (standing.seat === "out" || standing.seat === "removable") && standing.deadline?.aroundMs != null
  return { genesis, standing, claimable, block: { number: chain.at.number, timestampMs: chain.at.timestampMs }, dateComing: kickable && !dated }
}

const olderBlock = (a: BlockSample | null, b: BlockSample | null) => (a === null || (b !== null && b.number < a.number) ? b : a)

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
  const member = holdsMembership(standing)
  return {
    // only a seat the chain records misses for: an out member hears of it once they play again
    "at-risk": standing.stage === "member" ? (seated ? standing.atRisk : seat === "out" || seat === "removable" ? false : null) : false,
    out: member ? (seat === "out" ? true : seated ? false : null) : false,
    removable: member ? (seat === "removable" ? true : seated || seat === "out" ? false : null) : false,
    suspended: standing.stage === "suspended",
    // the restore of a suspension by another road is not the player's to send
    "restore-ready": standing.stage === "suspended" && standing.cause === "missed-games" ? (standing.restore === null ? null : standing.restore === "ready") : false,
    removed: standing.stage === "removed",
    // archived at score 0, or kicked out as a candidate and so new again
    "candidate-reset":
      (standing.stage === "candidate" && (seat === "out" || seat === "removable")) || (standing.stage === "new" && resetPending),
  }
}

/** What the baseline marks without a line where it already holds: every state this version first speaks of, but a member's out and removable. */
const QUIET_KINDS: readonly MembershipMessageKind[] = ["at-risk", "restore-ready", "removed", "candidate-reset"]

/**
 * Fold one read into the record.
 *
 * The first observation is a baseline: a standing member gets `membership`
 * marked without a line, so nobody hears stale news on the worker's first
 * boot (the username claim stays owed). So does a return from suspension,
 * which `restored` announces instead. The first observation of this version
 * also marks what it finds already so (`QUIET_KINDS`), but for the removal of
 * a Membership the version before saw standing.
 *
 * A state that no longer holds arms its line again. Entering suspended arms
 * `restored`. A read on another chain than the last starts from no stage,
 * and keeps what was announced.
 */
export function applyMembershipObservation(record: MembershipRecord, observed: MembershipObservation): MembershipRecord {
  const { standing } = observed
  if (standing.stage === "unknown") return record
  const sameChain = record.genesis === null || record.genesis === observed.genesis
  const before: MembershipRecord = sameChain
    ? record
    : { ...record, stage: null, held: false, quieted: false, restoredPending: false, resetPending: false, block: null }
  const previous = before.stage
  const member = holdsMembership(standing)
  // a candidate, or one about to register, whose row is gone: kicked out, and new again
  const resetPending = standing.stage === "new" && (before.resetPending || ((previous === "candidate" || previous === "finishing") && !before.held))
  const holds = holding(standing, resetPending)

  let announced = [...before.announced]
  if (member && (previous === null || previous === "suspended")) announced = withKind(announced, "membership")
  for (const kind of KINDS) if (holds[kind] === false) announced = announced.filter((each) => each !== kind)
  if (previous !== null && previous !== "suspended" && standing.stage === "suspended") announced = announced.filter((kind) => kind !== "restored")
  // a Membership the record saw standing and finds removed is a change, and is said
  const sawMembership = previous === "member" || previous === "finishing" || previous === "suspended"
  if (!before.quieted) for (const kind of QUIET_KINDS) if (holds[kind] === true && !(kind === "removed" && sawMembership)) announced = withKind(announced, kind)

  const seat = seatOf(standing)
  const deadline = "seat" in standing && (standing.seat === "out" || standing.seat === "removable") ? standing.deadline : null
  return {
    version: MEMBERSHIP_RECORD_VERSION,
    genesis: observed.genesis,
    stage: standing.stage,
    // a Membership of the game's own: one recognised by another road does not end with the score row
    held:
      (standing.stage === "member" && standing.origin === "games") ||
      (standing.stage === "finishing" && standing.step === "ring") ||
      standing.stage === "suspended" ||
      standing.stage === "removed",
    quieted: true,
    claimable: observed.claimable,
    restoredPending: member && (previous === "suspended" || before.restoredPending),
    resetPending,
    removalAroundMs: deadline?.aroundMs ?? null,
    dateComing: observed.dateComing === true && (seat === "out" || seat === "removable"),
    block: olderBlock(before.block, observed.block ?? null),
    announced,
  }
}

/**
 * The lines owed for the record as it stands, in posting order. A
 * `membership` line while the name is claimable carries the button, so it
 * also settles `claim`. A member who can be removed hears that alone, not
 * also that they are out. The out line waits while its date is on its way.
 */
export function planMembershipLines(record: MembershipRecord, standing: PlayerStanding): { kind: MembershipMessageKind; line: MembershipLine }[] {
  const out: { kind: MembershipMessageKind; line: MembershipLine }[] = []
  if (standing.stage === "unknown" || record.stage === null) return out
  const { announced } = record
  const owed = (kind: MembershipMessageKind) => !announced.includes(kind)
  const holds = holding(standing, record.resetPending)
  const member = holdsMembership(standing)

  if (holds.removed === true && owed("removed")) out.push({ kind: "removed", line: MEMBERSHIP_COPY.removed })
  if (record.restoredPending && member && owed("restored")) out.push({ kind: "restored", line: MEMBERSHIP_COPY.restored })
  if (standing.stage === "suspended" && owed("suspended")) {
    out.push({ kind: "suspended", line: standing.cause === "missed-games" ? MEMBERSHIP_COPY.suspended : MEMBERSHIP_COPY.suspendedOtherwise })
  }
  if (holds["restore-ready"] === true && owed("restore-ready")) {
    const seat = seatOf(standing)
    out.push({ kind: "restore-ready", line: seat === "playing" || seat === "sitting-out" ? MEMBERSHIP_COPY.restoreReady : MEMBERSHIP_COPY.restoreBySignUp })
  }
  if (standing.stage === "member" && owed("membership")) {
    out.push({ kind: "membership", line: MEMBERSHIP_COPY.member(record.claimable) })
  } else if (standing.stage === "member" && record.claimable && owed("claim")) {
    out.push({ kind: "claim", line: MEMBERSHIP_COPY.claim })
  }
  if (holds["at-risk"] === true && owed("at-risk")) out.push({ kind: "at-risk", line: MEMBERSHIP_COPY.atRisk })
  if (holds.removable === true && owed("removable")) out.push({ kind: "removable", line: MEMBERSHIP_COPY.removable })
  else if (holds.out === true && owed("out") && !record.dateComing) out.push({ kind: "out", line: MEMBERSHIP_COPY.out(record.removalAroundMs) })
  if (holds["candidate-reset"] === true && owed("candidate-reset")) out.push({ kind: "candidate-reset", line: MEMBERSHIP_COPY.candidateReset })
  return out
}

/** Remember that a line went out. Idempotent. */
export function applyMembershipSent(record: MembershipRecord, kind: MembershipMessageKind): MembershipRecord {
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
  restoreReady: { text: "Your Membership can be restored. Open Humanity to restore it.", status: "suspended" } as MembershipLine,
  /** The same for a member with no seat: Humanity restores only one who holds a seat, so the sign-up comes first. */
  restoreBySignUp: { text: "Your Membership can be restored. Sign up for the next game and it is restored.", status: "suspended" } as MembershipLine,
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

/** The tree of one posted line. `nameSet` greys Claim username once the name is claimed. */
export function membershipTree(line: MembershipLine, nameSet = false, well: ColorToken = DARK_THEME_ART_WELL): RenderNode {
  const rest = line.claim
    ? [spacer(12), nameSet ? doneButton(CLAIMED) : button(CLAIM_USERNAME, ACTION_USERNAME)]
    : []
  return artCard(ART[line.status] ?? null, line.text, rest, well)
}

/** The status a line was posted with before this build, which a card already in the room still carries. */
const LEGACY_STATUS: Record<string, MembershipLine["status"]> = { paused: "suspended" }

/** A posted payload, or null when it is not one. */
export function membershipLineOf(payload: unknown): MembershipLine | null {
  if (typeof payload !== "object" || payload === null) return null
  const { text, status: posted, claim } = payload as Record<string, unknown>
  if (typeof text !== "string" || typeof posted !== "string") return null
  const status = LEGACY_STATUS[posted] ?? posted
  if (!Object.hasOwn(ART, status)) return null
  return { text, status: status as MembershipLine["status"], ...(claim === true ? { claim: true } : {}) }
}
