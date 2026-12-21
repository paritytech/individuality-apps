// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Every word the chat says about where a player stands, as text, with no
 * chain: for each situation (./standing.ts) the card of a game ahead, the
 * card of a missed game, and the line the room gets when a player comes to
 * stand there. `npm run standing:preview -w @jollity/worker` prints it.
 */
import type { Participation } from "@individuality/shared-records"
import { gameCardNode, gameSlot, IDLE_UI, type GameSlot, type RenderNode } from "../card"
import { applyMembershipObservation, applyMembershipSent, emptyMembershipRecord, membershipObservation, planMembershipLines, type MembershipRecord } from "../membership/chat"
import { GENESIS, NOW_MS, SITUATIONS, TAKING_PART, standingIn, type Situation } from "./standing"

const NOW = Math.floor(NOW_MS / 1000)
/** A game three days ahead, and one on the day. */
const START = NOW + 3 * 86_400

/** What a card says, in the order a player reads it, buttons in brackets. */
function said(node: RenderNode): string[] {
  if (node.tag === "String") return [node.value]
  if (node.tag === "Nil") return []
  if (node.tag === "Button") return node.value.props.text.trim() ? [`[${node.value.props.text}]`] : []
  return node.value.children.flatMap(said)
}

const CHOICES: [string, Participation][] = [
  ["takes part", TAKING_PART],
  ["skips this game", { state: "skipping" }],
  ["opted out", { state: "opted-out" }],
  ["no choice on record", { state: "new" }],
  ["choice unread", { state: "unknown" }],
]

const AHEAD: [string, GameSlot][] = [
  ["before sign-up opens", { kind: "next", startAt: START, opensAt: START - 3600, number: 12 }],
  ["sign-up open", { kind: "register", startAt: START, closesAt: START - 90, number: 12, players: 558 }],
  ["signed up", { kind: "registered", startAt: START, number: 12, players: 558 }],
]

/** The lines under the head, the leaf and the count of players of a card of a game ahead: where the player stands, the button, the note, the opt-out line. */
function aheadLines(slot: GameSlot, situation: Situation, choice: Participation): string[] {
  // what every card says of the game alone, whoever looks: a removed account's, less its one line
  const game = said(gameCardNode(slot, { ...IDLE_UI, standing: standingIn("removed") }, NOW)).length - 1
  return said(gameCardNode(slot, { ...IDLE_UI, participation: choice, standing: standingIn(situation, choice) }, NOW)).slice(game)
}

function missedLines(situation: Situation, played: boolean): string[] {
  const standing = standingIn(situation)
  const slot = gameSlot({
    game: { id: "11", status: "finished", startAt: NOW - 3600 },
    registered: true,
    results: null,
    nowSeconds: NOW,
    reported: played,
    standing,
    gamesToMembership: standing.stage === "candidate" ? standing.gamesToMembership : null,
  })
  return said(gameCardNode(slot, IDLE_UI, NOW)).slice(2)
}

/** The situation a player was last seen in before each one, so the step into it is a change the room hears of. */
const BEFORE: Record<Situation, Situation> = {
  new: "candidate",
  candidate: "new",
  "candidate, out of the games": "candidate",
  "finishing, about to register": "candidate",
  "finishing, waiting on the ring": "finishing, about to register",
  // a key in the queue is met as a standing member by a record that starts there, so the step is shown from before it
  member: "finishing, about to register",
  "member, at risk": "member",
  "member, out of the games": "member",
  "member, out of the games, no date": "member",
  "member, can be removed": "member, out of the games",
  "suspended, needs games": "member, at risk",
  "suspended, restore ready": "suspended, needs games",
  "suspended, restore ready, out of the games": "suspended, needs games",
  "suspended by another road": "member",
  removed: "member, can be removed",
}

function seen(record: MembershipRecord, situation: Situation): { record: MembershipRecord; lines: string[] } {
  const standing = standingIn(situation)
  let next = applyMembershipObservation(record, membershipObservation(GENESIS, SITUATIONS[situation], standing, false))
  const owed = planMembershipLines(next, standing)
  for (const { kind } of owed) next = applyMembershipSent(next, kind)
  return { record: next, lines: owed.map(({ kind, line }) => `(${kind}) ${line.text}`) }
}

/** The lines the room gets when a player seen in `BEFORE[situation]` comes to stand in `situation`. */
export function messagesInto(situation: Situation): string[] {
  // seen twice before, so the baseline of the first look is behind the record
  const before = seen(seen(emptyMembershipRecord(), BEFORE[situation]).record, BEFORE[situation]).record
  return seen(before, situation).lines
}

/** The cards and the messages of one situation, as lines of text. */
export function previewOf(situation: Situation): string[] {
  const out: string[] = [`== ${situation} ==`]
  const stood = standingIn(situation)
  out.push(`   stage ${stood.stage}${"seat" in stood ? `, seat ${stood.seat}` : ""}${stood.stage === "member" ? `, at risk ${String(stood.atRisk)}` : ""}`)
  out.push("", `  Message when a player comes here from "${BEFORE[situation]}":`)
  const messages = messagesInto(situation)
  for (const line of messages.length ? messages : ["(none)"]) out.push(`    ${line}`)
  out.push("", "  Card of a game ahead (status / button / note / opt-out line):")
  for (const [moment, slot] of AHEAD) {
    for (const [name, choice] of CHOICES) {
      const lines = aheadLines(slot, situation, choice)
      out.push(`    ${moment}, ${name}: ${lines.length ? lines.join(" | ") : "(the game alone)"}`)
    }
  }
  out.push("", "  Card of a missed game:")
  out.push(`    missed: ${missedLines(situation, false).join(" | ")}`)
  out.push(`    played, not passed: ${missedLines(situation, true).join(" | ")}`)
  return out
}

export const PREVIEWED = Object.keys(SITUATIONS) as Situation[]

/** The whole preview. */
export function standingPreview(): string {
  return PREVIEWED.flatMap((situation) => [...previewOf(situation), ""]).join("\n")
}
