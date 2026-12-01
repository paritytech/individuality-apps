// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import { describe, expect, it, vi } from "vitest"
import { gameSlot, payoff, type GameResults, type SlotCollectable } from "./game-slot"
import { coinPlayed, flyIn, flyInSeconds, gameCardNode, gamesStory, IDLE_UI, resultsCard, showPieces, showsPrizeCoin, stillRows } from "./game-card"
import { formatGameDate, formatGameTime, formatSpokenTime } from "./format"
import { openFailed } from "./copy"
import {
  ACTION_OPEN_GAME,
  ACTION_REGISTER,
  ACTION_STASH,
  ACTION_TURN_ON_CAMERA,
  ACTION_USERNAME,
} from "./actions"
import * as cardCopy from "./copy"
import { background, column, fill, height, pad, spacer, text, width, type RenderNode } from "./render-node"
import { MATERIAL_IDS } from "./materials"
import { INTRO, introRuleNode } from "./intro"
import { dailyDollarTree } from "../daily-dollar/cards"

const base: GameResults = {
  endedAt: 1_000_000,
  passed: true,
  collectables: [
    { name: "Takahe", rarity: "common", image: "bafk-takahe" },
    { name: "Blanket Octopus", rarity: "rare", image: "bafk-octopus" },
  ],
  prize: { amountUsd: 200, ticket: "ab".repeat(32), drawAt: 1_003_600, phase: "waiting", won: false, claimable: false },
  membership: { member: false, justBecameMember: false, gamesToMembership: 2 },
  seen: { chest: false, draw: false },
}
const resultsWith = (overrides: Partial<GameResults>): GameResults => ({ ...base, ...overrides })
const prize = (overrides: Partial<NonNullable<GameResults["prize"]>>) => ({ ...base.prize!, ...overrides })
const seen = (chest: boolean, draw: boolean) => ({ chest, draw })

/** Every String the card would draw, in the order a player reads them. */
function strings(node: RenderNode): string[] {
  if (node.tag === "String") return [node.value]
  if (node.tag === "Nil") return []
  if (node.tag === "Button" && !node.value.props.text.trim()) return []
  if (node.tag === "Button") return [`[${node.value.props.text}${node.value.props.enabled ? "" : " (disabled)"}]`]
  return node.value.children.flatMap(strings)
}
/** Every Image node, in the order a player sees them. */
function images(node: RenderNode): Extract<RenderNode, { tag: "Image" }>[] {
  if (node.tag === "Image") return [node]
  if (node.tag === "String" || node.tag === "Nil") return []
  return node.value.children.flatMap(images)
}
/** The innermost Row that draws `line`, whose children a host lays out side by side. */
function rowDrawing(node: RenderNode, line: string): Extract<RenderNode, { tag: "Row" }> | undefined {
  if (node.tag === "String" || node.tag === "Nil") return undefined
  const inner = node.value.children.map((child) => rowDrawing(child, line)).find(Boolean)
  if (inner) return inner
  return node.tag === "Row" && strings(node).includes(line) ? node : undefined
}
/** Every node at or under `node` that takes the full width it is offered. */
function filled(node: RenderNode): RenderNode[] {
  if (node.tag === "String" || node.tag === "Nil") return []
  const own = node.value.modifiers.some((modifier) => modifier.tag === "fillWidth") ? [node] : []
  return [...own, ...node.value.children.flatMap(filled)]
}
/** The actions of the ENABLED buttons, in order. */
function actions(node: RenderNode): string[] {
  if (node.tag === "String" || node.tag === "Nil") return []
  if (node.tag === "Button") return node.value.props.enabled && node.value.props.clickAction ? [node.value.props.clickAction] : []
  return node.value.children.flatMap(actions)
}
/** The typography of every Text node, in the order a player reads them. */
function textStyles(node: RenderNode): (string | undefined)[] {
  if (node.tag === "String" || node.tag === "Nil") return []
  if (node.tag === "Text") return [node.value.props.style]
  return node.value.children.flatMap(textStyles)
}
function buttons(node: RenderNode): Extract<RenderNode, { tag: "Button" }>["value"]["props"][] {
  if (node.tag === "String" || node.tag === "Nil") return []
  if (node.tag === "Button") return [node.value.props]
  return node.value.children.flatMap(buttons)
}
function propsOf(node: RenderNode, line: string): unknown {
  if (node.tag === "String" || node.tag === "Nil") return undefined
  if (node.tag === "Text" && strings(node)[0] === line) return node.value.props
  return node.value.children.map((child) => propsOf(child, line)).find((found) => found !== undefined)
}
/** The first node at or under `node`, in reading order, that `matches`. */
function findNode(node: RenderNode, matches: (node: RenderNode) => boolean): RenderNode | undefined {
  if (matches(node)) return node
  if (node.tag === "String" || node.tag === "Nil") return undefined
  return node.value.children.map((child) => findNode(child, matches)).find(Boolean)
}
/** The size a host draws a node at, its declared width and height with its padding around them. */
function outerSize(node: RenderNode): { width: number; height: number } {
  if (node.tag === "String" || node.tag === "Nil") return { width: 0, height: 0 }
  const declared = (tag: "width" | "height") => (node.value.modifiers.find((modifier) => modifier.tag === tag)?.value as number | undefined) ?? 0
  const padding = node.value.modifiers.find((modifier) => modifier.tag === "padding")
  const [top, end, bottom, start] = padding?.tag === "padding" ? padding.value : [0, 0, 0, 0]
  return { width: declared("width") + end + (start ?? end), height: declared("height") + top + (bottom ?? top) }
}
/** The card as read once the people ring holds the member's key, so a new member is offered the name. */
const ready = (results: GameResults) => resultsCard(results, undefined, false, true)
const read = (results: GameResults) => strings(ready(results)).join(" | ")

describe("payoff works", () => {
  it("walks the draw: pending, ready, revealed", () => {
    // Given
    const ahead = base
    const drawn = resultsWith({ prize: prize({ phase: "drawn" }) })
    const watched = resultsWith({ prize: prize({ phase: "drawn" }), seen: seen(false, true) })
    const over = resultsWith({ prize: prize({ phase: "over" }) })
    const withoutTicket = resultsWith({ prize: null })

    // When
    const aheadPayoff = payoff(ahead)
    const drawnPayoff = payoff(drawn)
    const watchedPayoff = payoff(watched)
    const overPayoff = payoff(over)
    const withoutTicketPayoff = payoff(withoutTicket)

    // Then
    expect(aheadPayoff.draw).toBe("pending")
    expect(drawnPayoff.draw).toBe("ready")
    expect(watchedPayoff.draw).toBe("revealed")
    expect(overPayoff.draw).toBe("revealed")
    expect(withoutTicketPayoff.draw).toBe("none")
  })

  it("surfaces a claimable win at once, watched or not", () => {
    // Given
    const claimable = resultsWith({ prize: prize({ phase: "drawn", won: true, claimable: true }) })
    const watchedUnclaimable = resultsWith({ prize: prize({ phase: "drawn", won: true, claimable: false }), seen: seen(true, true) })

    // When
    const claimablePayoff = payoff(claimable)
    const watchedUnclaimablePayoff = payoff(watchedUnclaimable)

    // Then
    expect(claimablePayoff.draw).toBe("claim")
    expect(watchedUnclaimablePayoff.draw).toBe("revealed")
  })

  it("surfaces a win the chain will not pay a non-member at once, until the window closes or it is claimed", () => {
    // Given
    const membersOnly = resultsWith({ prize: prize({ phase: "drawn", won: true, claimable: false, membersOnly: true }) })
    const ahead = resultsWith({ prize: prize({ phase: "waiting", membersOnly: true }) })

    // When
    const membersOnlyPayoff = payoff(membersOnly)
    const aheadPayoff = payoff(ahead)

    // Then
    expect(membersOnlyPayoff.draw).toBe("members-only")
    expect(aheadPayoff.draw).toBe("pending")
  })

  it("keeps a claimed win as claimed, watched or not", () => {
    // Given
    const claimed = resultsWith({ prize: prize({ phase: "drawn", won: true, claimable: false, claimed: true }) })

    // When
    const claimedPayoff = payoff(claimed)

    // Then
    expect(claimedPayoff.draw).toBe("claimed")
  })
})

describe("results card works", () => {
  it("drops the gap under a results card the host docks in the footer, for a new member too", () => {
    // Given
    const newMember = resultsWith({ membership: { member: true, justBecameMember: true, gamesToMembership: 0 } })
    const failed = resultsWith({ passed: false, collectables: [], prize: null })
    const modifiersOf = (card: RenderNode) => (card.tag === "Column" ? card.value.modifiers : [])
    const drawn = (results: GameResults, docked: boolean) => modifiersOf(gameCardNode({ kind: "results", results }, IDLE_UI, base.endedAt, { docked }))

    // When
    const inFeed = [base, failed, newMember].map((results) => drawn(results, false))
    const docked = [base, failed, newMember].map((results) => drawn(results, true))

    // Then
    expect(inFeed).toEqual([
      [fill, { tag: "padding", value: [0, 8, 0, 8] }],
      [fill, { tag: "padding", value: [0, 8, 24, 8] }],
      [fill],
    ])
    expect(docked).toEqual([[fill], [fill], [fill]])
  })

  it("leads with the verdict in the well, Game finished for a pass, and a non-member who did not pass reads the lines of the missed card", () => {
    // Given
    const passed = base
    const failed = resultsWith({ passed: false, collectables: [], prize: null })
    const styleOf = (node: RenderNode, line: string): string | undefined => {
      if (node.tag === "String" || node.tag === "Nil") return undefined
      if (node.tag === "Text" && strings(node)[0] === line) return node.value.props.style
      return node.value.children.map((child) => styleOf(child, line)).find((found) => found !== undefined)
    }

    // When
    const passedCard = resultsCard(passed)
    const failedCard = resultsCard(failed)

    // Then
    expect(strings(passedCard).slice(0, 3)).toEqual(["Game finished", formatGameDate(base.endedAt), "2 more games to become a Polkadot Member."])
    expect(styleOf(passedCard, "Game finished")).toBe("body.medium.regular")
    expect(styleOf(passedCard, "2 more games to become a Polkadot Member.")).toBe("body.medium.regular")
    expect(strings(failedCard)).toEqual(["Game ended", expect.any(String), "You played but didn't pass.", "Play 2 more games to get your Membership."])
  })

  it("draws a passed non-member as the design: the well, the step 4 under it, the games acting it out 12 under that, and the still row 12 under the games", () => {
    // Given
    const withoutDraw = resultsWith({ prize: null })
    const withWin = resultsWith({ prize: prize({ phase: "drawn", won: true, claimable: true }) })
    const childrenOf = (node: RenderNode): RenderNode[] => (node.tag === "String" || node.tag === "Nil" ? [] : node.value.children)
    const step = column([text("2 more games to become a Polkadot Member.", { style: "body.medium.regular", color: "fg.secondary" })], [fill, height(20)], {
      horizontalAlignment: "center",
      verticalArrangement: "center",
    })

    // When
    const drawn = childrenOf(resultsCard(base, undefined, false, false, false, true))
    const undrawn = childrenOf(resultsCard(withoutDraw, undefined, false, false, false, true))
    const won = childrenOf(resultsCard(withWin, undefined, false, false, false, true))

    // Then
    for (const children of [drawn, undrawn]) {
      expect(children.slice(1, 7)).toEqual([spacer(4), step, spacer(12), gamesStory(2, true, true), spacer(8), spacer(4)])
      expect(children[0]).toMatchObject({ tag: "Materials", value: { props: { layers: [{ material: MATERIAL_IDS.glassWell }] } } })
      expect(strings(children[0]!)).toEqual(["Game finished", formatGameDate(base.endedAt)])
      expect(strings(children[7]!)).toEqual(["You've earned 2 collectibles."])
      expect(images(children[7]!).map((node) => node.value.props.source)).toEqual([
        { tag: "bulletin", value: "bafk-takahe" },
        { tag: "bulletin", value: "bafk-octopus" },
      ])
      expect(children).toHaveLength(8)
    }
    expect(strings(won[7]!)).toEqual(["You've earned 2 collectibles."])
    expect(strings(won.slice(8).reduce<RenderNode>((all, node) => column([all, node]), column([])))).toEqual(["You won the prize"])
  })

  it("acts out a counted game on a host that draws materials: the first of the circles fills, inside a Touch node that plays it again", () => {
    // Given
    const counted = { left: 1, counted: true }

    // When
    const story = gamesStory(counted.left, counted.counted, true)

    // Then
    expect(story).toMatchObject({
      tag: "Touch",
      value: {
        props: { taps: [], drag: "sideways" },
        children: [
          {
            tag: "Materials",
            value: {
              props: {
                layers: [
                  {
                    material: MATERIAL_IDS.gamesLeft,
                    args: [{ tag: "float", value: 1 }, { tag: "float", value: 1 }, { tag: "elapsed" }, { tag: "touch" }, { tag: "touchState" }],
                  },
                ],
              },
              children: [{ tag: "Column", value: { modifiers: [fill, height(64)] } }],
            },
          },
        ],
      },
    })
  })

  it("draws the games as the story ends on a host that draws no materials, one circle more than the games left when the game counted, the first filled", () => {
    // Given
    const circlesOf = (node: RenderNode): RenderNode[] => {
      const row = findNode(node, (candidate) => candidate.tag === "Row")
      return row && row.tag === "Row" ? row.value.children.filter((child) => child.tag === "Column" && child.value.modifiers.some((modifier) => modifier.tag === "background")) : []
    }
    const fillOf = (node: RenderNode) => (node.tag === "Column" ? node.value.modifiers.find((modifier) => modifier.tag === "background") : undefined)

    // When
    const counted = circlesOf(gamesStory(1, true, false))
    const drained = circlesOf(gamesStory(2, false, false))

    // Then
    expect(outerSize(counted[0]!)).toEqual({ width: 22, height: 22 })
    expect(counted[1]).toEqual(column([column([spacer(18)], [width(18), height(18), background("bg.surface.main", 9)])], [pad(2), background("fg.secondary", 11)]))
    expect(counted.map(fillOf)).toEqual([background("fg.warning", 11), background("fg.secondary", 11)])
    expect(drained.map(fillOf)).toEqual([background("fg.secondary", 11), background("fg.secondary", 11)])
    expect(findNode(gamesStory(1, true, false), (node) => node.tag === "Materials" || node.tag === "Touch")).toBeUndefined()
  })

  it("leaves the story out of a pass it cannot count", () => {
    // Given
    const uncounted = resultsWith({ membership: { member: false, justBecameMember: false, gamesToMembership: null } })

    // When
    const card = resultsCard(uncounted, undefined, false, false, false, true)

    // Then
    expect(findNode(card, (node) => node.tag === "Touch")).toBeUndefined()
    expect(strings(card)).toContain("Play again to get your Membership.")
  })

  it("tells a standing member of the membership when they passed, that this one got away when not, and greets a new one", () => {
    // Given
    const member = { member: true, justBecameMember: false, gamesToMembership: 0 }
    const renewed = resultsWith({ membership: member, prize: null })
    const failed = resultsWith({ membership: member, passed: false, collectables: [], prize: null })
    const newMember = resultsWith({ membership: { ...member, justBecameMember: true } })

    // When
    const renewedCard = resultsCard(renewed)
    const failedCard = resultsCard(failed)
    const newMemberText = read(newMember)

    // Then
    expect(strings(renewedCard).slice(0, 3)).toEqual(["Game finished", expect.any(String), "You got Membership!"])
    expect(strings(renewedCard).slice(3, 4)).toEqual(["You've earned 2 collectibles."])
    expect(strings(failedCard)).toEqual(["Game ended", expect.any(String), "This one got away.", "Your next chance awaits."])
    expect(newMemberText).toMatch(/^Game finished \| [^|]+ \| You got Membership! \| Set up your \| member name \| You've earned 2 collectibles\./)
  })

  it("trades Set up your member name for the note of an upgraded username once the full username is set", () => {
    // Given
    const game = { id: "7", status: "finished" as const, startAt: 0 }
    const newMember = resultsWith({ membership: { member: true, justBecameMember: true, gamesToMembership: 0 }, prize: null })
    const slot = gameSlot({ game, registered: true, results: newMember, nowSeconds: 200 })

    // When
    const named = gameCardNode(slot, IDLE_UI, 200, { nameSet: true })
    const unnamed = gameCardNode(slot, IDLE_UI, 200, { nameSet: false, nameReady: true })

    // Then
    expect(actions(named)).not.toContain(ACTION_USERNAME)
    expect(strings(named)).not.toContain(cardCopy.MEMBER_NAME[0])
    expect(strings(named)).toEqual(expect.arrayContaining([...cardCopy.NAME_UPGRADED]))
    expect(actions(unnamed)).toContain(ACTION_USERNAME)
    expect(strings(unnamed)).toEqual(expect.arrayContaining([...cardCopy.MEMBER_NAME]))
    expect(strings(unnamed)).not.toContain(cardCopy.NAME_UPGRADED[0])
    expect(strings(unnamed)).not.toContain(cardCopy.NAME_PENDING[0])
  })

  it("holds Set up your member name until the people ring holds the new member's key", () => {
    // Given
    const game = { id: "7", status: "finished" as const, startAt: 0 }
    const newMember = resultsWith({ membership: { member: true, justBecameMember: true, gamesToMembership: 0 }, prize: null })
    const slot = gameSlot({ game, registered: true, results: newMember, nowSeconds: 200 })

    // When
    const queued = gameCardNode(slot, IDLE_UI, 200, { nameSet: false, nameReady: false })
    const unknown = gameCardNode(slot, IDLE_UI, 200)

    // Then
    for (const card of [queued, unknown]) {
      expect(actions(card)).not.toContain(ACTION_USERNAME)
      expect(strings(card)).toEqual(expect.arrayContaining([...cardCopy.NAME_PENDING]))
    }
  })

  it("sets the pictures of a new member's collectibles still in a row under the count, with no box and no button, and the count alone until the chest is read", () => {
    // Given
    const newMember = { member: true, justBecameMember: true, gamesToMembership: 0 }
    const counted = resultsWith({ membership: newMember, prize: null })
    const uncounted = resultsWith({ membership: newMember, prize: null, collectables: null })
    const earnedOnly = resultsWith({ membership: newMember, prize: null, collectables: null, earned: 5 })

    // When
    const countedCard = ready(counted)
    const collectibles = countedCard.tag === "Column" ? countedCard.value.children[6]! : countedCard

    // Then
    expect(countedCard.tag === "Column" ? countedCard.value.children : []).toHaveLength(7)
    expect(read(counted)).toMatch(/member name \| You've earned 2 collectibles\.$/)
    expect(read(uncounted)).toMatch(/member name \| You've earned collectibles\.$/)
    expect(read(earnedOnly)).toMatch(/member name \| You've earned 5 collectibles\.$/)
    expect(propsOf(countedCard, "You've earned 2 collectibles.")).toEqual({ style: "body.medium.regular", color: "fg.secondary" })
    expect(layersOf(collectibles).map((layer) => layer.material)).toEqual([MATERIAL_IDS.collectiblesRow])
    expect(images(collectibles).map((picture) => picture.value.props.source)).toEqual([
      { tag: "bulletin", value: "bafk-takahe" },
      { tag: "bulletin", value: "bafk-octopus" },
    ])
    expect(actions(countedCard)).toEqual(["jollity.username"])
  })

  it("puts the won ticket of a new member under the collectibles", () => {
    // Given
    const newMember = { member: true, justBecameMember: true, gamesToMembership: 0 }
    const withWin = resultsWith({ membership: newMember, prize: prize({ phase: "drawn", won: true }), seen: seen(true, true) })

    // When
    const card = ready(withWin)

    // Then
    expect(strings(card).slice(-4)).toEqual(["You've earned 2 collectibles.", "Prize draw", "$200", "You won the prize"])
    expect(actions(card)).toEqual(["jollity.username"])
  })

  it("puts the won ticket of a standing member under the collectibles", () => {
    // Given
    const standing = { member: true, justBecameMember: false, gamesToMembership: 0 }
    const withWin = resultsWith({ membership: standing, prize: prize({ phase: "drawn", won: true }), seen: seen(true, true) })

    // When
    const card = resultsCard(withWin)

    // Then
    expect(strings(card).slice(-4)).toEqual(["You've earned 2 collectibles.", "Prize draw", "$200", "You won the prize"])
    expect(actions(card)).toEqual([])
  })

  it("says No rewards for this game in that box when the game earned no collectibles, with nothing to open", () => {
    // Given
    const newMember = { member: true, justBecameMember: true, gamesToMembership: 0 }
    const empty = resultsWith({ membership: newMember, prize: null, collectables: null, earned: 0 })

    // When
    const text = read(empty)

    // Then
    expect(text).toContain("member name | No rewards for this game")
    expect(actions(ready(empty))).toEqual(["jollity.username"])
  })

  it("nudges without a number when it cannot count", () => {
    // Given
    const unknown = { member: false, justBecameMember: false, gamesToMembership: null }
    const passedWithoutCount = [unknown, { ...unknown, gamesToMembership: 0 }].map((membership) => resultsWith({ membership }))
    const failedWithoutCount = resultsWith({ membership: unknown, passed: false, collectables: [], prize: null })

    // When
    const passedTexts = passedWithoutCount.map(read)
    const failedText = read(failedWithoutCount)

    // Then
    for (const text of passedTexts) {
      expect(text).not.toContain("more game")
      expect(text).toContain("Play again to get your Membership.")
    }
    expect(failedText).not.toContain("more game")
    expect(failedText).toContain("Play again to get your Membership.")
  })

  it("shows the collectibles still in a row under the count, with no names and no button, and the glow of the design behind a rare one", () => {
    // Given
    const played = base

    // When
    const card = resultsCard(played)
    const glow = findNode(card, (node) => node.tag === "Materials" && node.value.props.layers[0]?.material === MATERIAL_IDS.collectiblesRow)

    // Then
    expect(strings(card)).not.toContain("Takahe")
    expect(strings(card).filter((line) => line.startsWith("["))).toEqual([])
    expect(images(card).map((node) => node.value.props.source)).toEqual([
      { tag: "bulletin", value: "bafk-takahe" },
      { tag: "bulletin", value: "bafk-octopus" },
    ])
    expect(glow).toMatchObject({ value: { props: { layers: [{ args: [expect.anything(), { tag: "vec3", value: [2, 2, 8] }, { tag: "float", value: 2 }, { tag: "vec2", value: [0, 0] }, { tag: "float", value: -1 }] }] } } })
  })

  it("draws the count alone before any picture is read, and a piece without its picture as empty room in the row", () => {
    // Given
    const unpictured = resultsWith({ collectables: [{ name: "Takahe", rarity: "common" }] })
    const uncounted = resultsWith({ collectables: null, earned: 3 })

    // When
    const unpicturedCard = resultsCard(unpictured)
    const uncountedCard = resultsCard(uncounted)

    // Then
    expect(images(unpicturedCard)).toEqual([])
    expect(strings(unpicturedCard)).toContain("You've earned 1 collectible.")
    expect(strings(uncountedCard)).toContain("You've earned 3 collectibles.")
    expect(uncountedCard).toMatchObject({ value: { modifiers: [fill, { tag: "padding", value: [0, 8, 24, 8] }] } })
  })

  it("leaves the box out while nothing is counted, and for a game that earned nothing", () => {
    // Given
    const uncounted = resultsWith({ collectables: null })
    const empty = resultsWith({ collectables: [], earned: 0 })

    // When
    const uncountedText = read(uncounted)
    const emptyText = read(empty)

    // Then
    expect(uncountedText).not.toContain("collectible")
    expect(emptyText).not.toContain("collectible")
    expect(emptyText).not.toContain("No rewards")
  })

  it("shows nothing for a draw still ahead, nor for a held one until watched, and never a button", () => {
    // Given
    const ahead = base
    const held = resultsWith({ prize: prize({ phase: "drawn" }), seen: seen(true, false) })
    const wonUnwatched = resultsWith({ prize: prize({ phase: "drawn", won: true, claimable: false }) })

    // When
    const aheadText = read(ahead)
    const heldText = read(held)
    const wonUnwatchedText = read(wonUnwatched)

    // Then
    expect(aheadText).not.toContain("Prize draw")
    expect(aheadText).not.toContain("Draw")
    expect(heldText).not.toContain("Prize draw")
    expect(heldText).not.toContain("Drawn")
    expect(heldText).not.toContain("Claim")
    expect(wonUnwatchedText).not.toContain("Prize draw")
    expect(wonUnwatchedText).not.toContain("Claim")
  })

  it("shows a win the same way whether or not it is claimable", () => {
    // Given
    const claimable = resultsWith({ prize: prize({ phase: "drawn", won: true, claimable: true }) })
    const watched = resultsWith({ prize: prize({ phase: "drawn", won: true }), seen: seen(true, true) })

    // When
    const claimableText = read(claimable)
    const watchedText = read(watched)
    const watchedCard = resultsCard(watched)
    const pictures = images(watchedCard)

    // Then
    expect(claimableText).toContain("Prize draw | $200 | You won the prize")
    expect(claimableText).not.toContain("ticket")
    expect(claimableText).not.toContain("laim")
    expect(watchedText).toContain("Prize draw | $200 | You won the prize")
    expect(pictures.at(-2)).toMatchObject({
      value: {
        modifiers: [fill, height(136)],
        props: { source: { tag: "archive", value: "chat-card/prize-ticket.png" }, fit: "fill" },
      },
    })
    // the unit is the CASH wordmark beside the amount, as the app draws it (#431)
    expect(pictures.at(-1)).toMatchObject({
      value: {
        modifiers: [width(43), height(32)],
        props: { source: { tag: "archive", value: "chat-card/cash-wordmark.png" }, fit: "fill" },
      },
    })
    expect(propsOf(watchedCard, "Prize draw")).toEqual({ style: "body.medium.regular", color: "bg.surface.main" })
    expect(propsOf(watchedCard, "$200")).toEqual({ style: "headline.large", color: "bg.surface.main" })
    expect(propsOf(watchedCard, "You won the prize")).toEqual({ style: "title.medium.regular", color: "bg.surface.main" })
  })

  it("says nothing at all about a lost draw", () => {
    // Given
    const lost = resultsWith({ prize: prize({ phase: "drawn" }), seen: seen(true, true) })

    // When
    const text = read(lost)

    // Then
    expect(text).not.toContain("Prize draw")
    expect(text).not.toContain("No win")
  })

  it("has no button, whatever the draw is up to", () => {
    // Given
    const unopened = base
    const unopenedWithWin = resultsWith({ prize: prize({ phase: "drawn", won: true, claimable: true }) })
    const unwatchedDraw = resultsWith({ prize: prize({ phase: "drawn" }), seen: seen(true, false) })
    const unclaimedWin = resultsWith({ prize: prize({ phase: "drawn", won: true, claimable: true }), seen: seen(true, true) })

    // When
    const cards = [unopened, unopenedWithWin, unwatchedDraw, unclaimedWin].map((results) => resultsCard(results))

    // Then
    for (const card of cards) expect(actions(card)).toEqual([])
  })

  it("has no Claim button for a win the chain would pay, and says when the claim is under way", () => {
    // Given
    const unclaimedWin = resultsWith({ prize: prize({ phase: "drawn", won: true, claimable: true }), seen: seen(true, true) })

    // When
    const waiting = resultsCard(unclaimedWin, { busy: false, failure: null })
    const claiming = resultsCard(unclaimedWin, { busy: true, failure: null })

    // Then
    expect(actions(waiting)).toEqual([])
    expect(strings(waiting).at(-1)).toBe(cardCopy.YOU_WON)
    expect(actions(claiming)).toEqual([])
    expect(strings(claiming).slice(-2)).toEqual([cardCopy.YOU_WON, cardCopy.CLAIMING])
  })

  it("keeps a claimed win on the card, watched or not", () => {
    // Given
    const claimed = resultsWith({ prize: prize({ phase: "drawn", won: true, claimable: false, claimed: true }), seen: seen(true, false) })

    // When
    const card = resultsCard(claimed)

    // Then
    expect(strings(card).slice(-2)).toEqual([cardCopy.YOU_WON, cardCopy.CLAIMED])
  })

  it("tells a winner who is not a member they are not eligible, without saying they won", () => {
    // Given
    const membersOnly = resultsWith({ prize: prize({ phase: "drawn", won: true, claimable: false, membersOnly: true }) })

    // When
    const card = resultsCard(membersOnly, { busy: false, failure: null })

    // Then
    expect(actions(card)).toEqual([])
    expect(strings(card)).not.toContain(cardCopy.YOU_WON)
    expect(strings(card).slice(-2)).toEqual([cardCopy.NOT_ELIGIBLE, cardCopy.MEMBERS_ONLY])
  })

  it("says why a claim did not land, and where else it can be claimed unless the chain refused it", () => {
    // Given
    const unclaimedWin = resultsWith({ prize: prize({ phase: "drawn", won: true, claimable: true }), seen: seen(true, true) })

    // When
    const cancelled = resultsCard(unclaimedWin, { busy: false, failure: "cancelled" })
    const refused = resultsCard(unclaimedWin, { busy: false, failure: "refused", refusal: "NoSuchWinner" })
    const failed = resultsCard(unclaimedWin, { busy: false, failure: "failed" })

    // Then
    expect(strings(cancelled).slice(-2)).toEqual([cardCopy.CLAIM_CANCELLED, cardCopy.CLAIM_IN_APP])
    expect(strings(refused).at(-1)).toBe("This ticket didn't win this draw.")
    expect(strings(failed).slice(-2)).toEqual([cardCopy.CLAIM_FAILED, cardCopy.CLAIM_IN_APP])
    for (const card of [cancelled, refused, failed]) expect(actions(card)).toEqual([])
  })

  it("has an honest game slot for the finished states", () => {
    // Given
    const game = { id: "7", status: "finished" as const, startAt: 0 }
    const played = { game, registered: true, results: base, nowSeconds: 200 }
    const noShow = { game, registered: true, results: null, nowSeconds: 200 }

    // When
    const playedSlot = gameSlot(played)
    const noShowSlot = gameSlot(noShow)

    // Then
    expect(playedSlot.kind).toBe("results")
    expect(noShowSlot.kind).toBe("missed")
  })
})

describe("game slot before the game works", () => {
  const START = 2_000_000
  const game = { id: "7", status: "scheduled" as const, startAt: START }
  const window = { opensAt: START - 7200, closesAt: START - 120 }
  const at = (now: number, registered = false) => gameSlot({ game, registered, results: null, nowSeconds: now, window })

  it("follows the window of the chain rather than the guess", () => {
    // Given
    const beforeOpening = START - 9000
    const beforeGuessedOpening = START - 5000
    const afterGuessedClosing = START - 200
    const afterClosing = START - 100

    // When
    const beforeOpeningSlot = at(beforeOpening)
    const beforeGuessedOpeningSlot = at(beforeGuessedOpening)
    const afterGuessedClosingSlot = at(afterGuessedClosing)
    const afterClosingSlot = at(afterClosing)

    // Then
    expect(beforeOpeningSlot).toEqual({ kind: "next", startAt: START, opensAt: START - 7200 })
    expect(beforeGuessedOpeningSlot).toEqual({ kind: "register", startAt: START, closesAt: START - 120 })
    expect(afterGuessedClosingSlot.kind).toBe("register")
    expect(afterClosingSlot).toEqual({ kind: "closed", startAt: START })
  })

  it("hands a closed sign-up the game after, where the source knows one", () => {
    // Given
    const nextGameAt = START + 86_400

    // When
    const scheduled = gameSlot({ game, registered: false, results: null, nowSeconds: START - 100, window, nextGameAt })
    const running = gameSlot({ game: { ...game, status: "active" }, registered: false, results: null, nowSeconds: START + 30, nextGameAt })

    // Then
    expect(scheduled).toEqual({ kind: "closed", startAt: START, nextStartAt: nextGameAt })
    expect(running).toEqual({ kind: "closed", startAt: START, nextStartAt: nextGameAt })
  })

  it("marks the first circle of the next game while the results of the game before are pending", () => {
    // Given
    const counted = { game, results: null, window, gamesToMembership: 3, previousPending: true }

    // When
    const faces = [START - 9000, START - 5000, START - 100].map((nowSeconds) => gameSlot({ ...counted, registered: false, nowSeconds }))
    const registered = [START - 5000, START - 200].map((nowSeconds) => gameSlot({ ...counted, registered: true, nowSeconds }))
    const uncounted = gameSlot({ ...counted, previousPending: undefined, registered: false, nowSeconds: START - 5000 })

    // Then
    expect([...faces, ...registered].map((slot) => [slot.kind, "counting" in slot && slot.counting])).toEqual([
      ["next", true],
      ["register", true],
      ["closed", true],
      ["registered", true],
      ["starting", true],
    ])
    expect(uncounted).toEqual({ kind: "register", startAt: START, closesAt: START - 120, gamesToMembership: 3 })
  })

  it("counts a registered player down over the last five minutes", () => {
    // Given
    const registered = true
    const early = START - 5000
    const lastFiveMinutes = START - 200

    // When
    const earlySlot = at(early, registered)
    const lastFiveMinutesSlot = at(lastFiveMinutes, registered)

    // Then
    expect(earlySlot).toEqual({ kind: "registered", startAt: START })
    expect(lastFiveMinutesSlot).toEqual({ kind: "starting", startAt: START })
  })

  it("falls back to the guess without a window", () => {
    // Given
    const beforeGuessedOpening = { game, registered: false, results: null, nowSeconds: START - 3700 }
    const afterGuessedOpening = { game, registered: false, results: null, nowSeconds: START - 3500 }

    // When
    const beforeGuessedOpeningSlot = gameSlot(beforeGuessedOpening)
    const afterGuessedOpeningSlot = gameSlot(afterGuessedOpening)

    // Then
    expect(beforeGuessedOpeningSlot.kind).toBe("next")
    expect(afterGuessedOpeningSlot.kind).toBe("register")
  })

  it("keeps the way in for a registered player once the game has started", () => {
    // Given
    const active = { ...game, status: "active" as const }
    const registeredPlayer = { game: active, registered: true, results: null, nowSeconds: START + 30 }
    const unregisteredPlayer = { game: active, registered: false, results: null, nowSeconds: START + 30 }

    // When
    const registeredSlot = gameSlot(registeredPlayer)
    const unregisteredSlot = gameSlot(unregisteredPlayer)

    // Then
    expect(registeredSlot.kind).toBe("starting")
    expect(unregisteredSlot.kind).toBe("closed")
  })

  it("says a cancelled game is cancelled, whatever else is true", () => {
    // Given
    const registeredButCancelled = { game, registered: true, results: null, nowSeconds: START - 5000, cancelled: true }

    // When
    const slot = gameSlot(registeredButCancelled)

    // Then
    expect(slot).toEqual({ kind: "cancelled", startAt: START })
  })

  it("takes the count of a missed game from the source when there are no results", () => {
    // Given
    const finished = { ...game, status: "finished" as const }
    const missedGame = { game: finished, registered: false, results: null, nowSeconds: START + 900, gamesToMembership: 2 }

    // When
    const slot = gameSlot(missedGame)

    // Then
    expect(slot).toMatchObject({ kind: "missed", gamesToMembership: 2 })
  })
})

describe("game card before the game works", () => {
  const START = 2_000_000
  const card = (slot: Parameters<typeof gameCardNode>[0]) => gameCardNode(slot, IDLE_UI, START - 200)

  it("draws nothing before the first game", () => {
    // Given
    const none = { kind: "none" as const }

    // When
    const drawn = gameCardNode(none, IDLE_UI, START)

    // Then
    expect(drawn.tag).toBe("Nil")
  })

  it("draws I'll be there as the orange pill of the design with dark text, under a clear button as wide as it that takes the tap", () => {
    // Given
    const register = { kind: "register" as const, startAt: START, closesAt: START - 90 }
    const nodes = (node: RenderNode): RenderNode[] =>
      node.tag === "String" || node.tag === "Nil" ? [node] : [node, ...node.value.children.flatMap(nodes)]

    // When
    const box = nodes(card(register)).find((node) => node.tag === "Box")!
    const [pill, tap] = box.tag === "Box" ? box.value.children : []
    const label = nodes(pill!).find((node) => node.tag === "Text")!

    // Then
    expect(pill!.tag === "Column" && pill!.value.modifiers).toContainEqual(background("fg.warning", 24))
    expect(label.tag === "Text" && label.value.props.color).toBe("bg.surface.main")
    expect(strings(label)).toEqual(["I'll be there"])
    expect(tap!.tag === "Button" && tap!.value.props).toMatchObject({ variant: "text", clickAction: ACTION_REGISTER })
    expect(tap!.tag === "Button" && tap!.value.props.text.length).toBeGreaterThan("I'll be there".length)
    expect(tap!.tag === "Button" && tap!.value.modifiers).toContainEqual({ tag: "fillWidth", value: true })
    expect(pill!.tag === "Column" && pill!.value.modifiers).toContainEqual({ tag: "fillWidth", value: true })
  })

  it("puts the label 2 over the big line, with the host spacing between them turned off", () => {
    // Given
    const register = { kind: "register" as const, startAt: START, closesAt: START - 90 }
    const registered = { kind: "registered" as const, startAt: START }
    const columns = (node: RenderNode): Extract<RenderNode, { tag: "Column" }>[] =>
      node.tag === "String" || node.tag === "Nil"
        ? []
        : [...(node.tag === "Column" ? [node] : []), ...node.value.children.flatMap(columns)]
    const slab = (node: RenderNode) => columns(node).find((column) => column.value.modifiers.some((modifier) => modifier.tag === "background" && modifier.value.color === "bg.surface.nested"))!

    // When
    const registerSlab = slab(card(register))
    const registeredSlab = slab(card(registered))

    // Then
    for (const column of [registerSlab, registeredSlab]) {
      expect(column.value.props.verticalArrangement).toBe("spaceBetween")
      expect(column.value.children[1]).toMatchObject({ tag: "Spacer", value: { modifiers: [{ tag: "height", value: 2 }] } })
      expect(column.value.children[2]).toMatchObject({ tag: "Text", value: { props: { style: "title.medium.regular" } } })
    }
    expect(strings(registeredSlab.value.children[0]!)).toEqual(["See you soon - the next game is at"])
    expect(propsOf(registeredSlab, "See you soon - the next game is at")).toEqual({ style: "body.large.regular", color: "fg.success" })
  })

  it("draws a circle for each game a candidate has left, with the count in words, and none for a member", () => {
    // Given
    const register = { kind: "register" as const, startAt: START, closesAt: START - 90 }
    const circlesOf = (node: RenderNode) =>
      JSON.stringify(node).split('"tag":"padding","value":[2,2,2,2]').length - 1

    const captionOf = (node: RenderNode): RenderNode | undefined => {
      if (node.tag === "String" || node.tag === "Nil") return undefined
      if (node.tag === "Column" && node.value.children[0]?.tag === "Text" && strings(node)[0]?.endsWith("to Membership")) return node
      return node.value.children.map(captionOf).find(Boolean)
    }

    // When
    const candidate = card({ ...register, gamesToMembership: 3 })
    const lastGame = card({ ...register, gamesToMembership: 1 })
    const farOff = card({ ...register, gamesToMembership: 12 })
    const closed = card({ kind: "closed", startAt: START, gamesToMembership: 3 })
    const member = card(register)

    // Then
    expect(circlesOf(candidate)).toBe(3)
    expect(strings(candidate)[0]).toBe("3 games to Membership")
    expect(strings(lastGame)[0]).toBe("1 game to Membership")
    expect(circlesOf(farOff)).toBe(6)
    expect(strings(farOff)[0]).toBe("12 games to Membership")
    expect(propsOf(closed, "3 games to Membership")).toEqual({ style: "body.small.regular", color: "fg.tertiary" })
    const caption = captionOf(candidate)
    expect(caption?.tag === "Column" && caption.value.modifiers).toContainEqual(width(168))
    expect(caption?.tag === "Column" && caption.value.props.horizontalAlignment).toBe("end")
    expect(circlesOf(member)).toBe(0)
    expect(strings(member)[0]).toBe("Next game")
  })

  it("draws the circles of a candidate with the count in words on every face before the game, and none on the pending card", () => {
    // Given
    const progress = { gamesToMembership: 3 }
    const faces: Parameters<typeof gameCardNode>[0][] = [
      { kind: "next", startAt: START, opensAt: START - 3600, ...progress },
      { kind: "register", startAt: START, closesAt: START - 90, ...progress },
      { kind: "registered", startAt: START, ...progress },
      { kind: "starting", startAt: START, ...progress },
      { kind: "closed", startAt: START, ...progress },
    ]
    const pending = { kind: "pending" as const, endedAt: START, resultsAt: START + 600, ...progress }

    // When
    const drawn = faces.map((slot) => [slot.kind, JSON.stringify(card(slot))] as const)
    const pendingJson = JSON.stringify(card(pending))

    // Then
    for (const [kind, json] of drawn) {
      expect({ kind, circles: json.split('"tag":"padding","value":[2,2,2,2]').length - 1 }).toEqual({ kind, circles: 3 })
      const caption = kind === "starting" ? "3 games left" : "3 games to Membership"
      expect({ kind, caption: json.includes(caption) }).toEqual({ kind, caption: true })
    }
    expect(pendingJson).not.toContain('"tag":"padding","value":[2,2,2,2]')
    expect(pendingJson).not.toContain("to Membership")
  })

  it("says Opening soon where I'll be there will be, with nothing to tap, until registration opens", () => {
    // Given
    const next = { kind: "next" as const, startAt: START, opensAt: START - 3600 }

    // When
    const nextCard = card(next)

    // Then
    expect(strings(nextCard)).toContain("Opening soon")
    expect(actions(nextCard)).toEqual([])
  })

  it("draws the pill across the slab edge to edge, and lays the clear button over all of it, on every face that has one", () => {
    // Given
    const register = { kind: "register" as const, startAt: START, closesAt: START - 90 }
    const faces = [
      card({ kind: "next", startAt: START, opensAt: START - 3600 }),
      card(register),
      gameCardNode(register, { busy: true, notice: null }, START - 200),
      gameCardNode({ kind: "starting", startAt: START }, IDLE_UI, START + 5),
    ]
    const fills = (node: RenderNode) => node.tag !== "String" && node.tag !== "Nil" && node.value.modifiers.some((modifier) => modifier.tag === "fillWidth")
    const declaresWidth = (node: RenderNode) => node.tag !== "String" && node.tag !== "Nil" && node.value.modifiers.some((modifier) => modifier.tag === "width")
    const pills = (node: RenderNode): RenderNode[] => {
      if (node.tag === "String" || node.tag === "Nil") return []
      const label = node.value.children[0]
      const isPill = node.tag === "Column" && label?.tag === "Text" && label.value.props.style === "title.medium.regular" && node.value.modifiers.some((modifier) => modifier.tag === "background")
      return [...(isPill ? [node] : []), ...node.value.children.flatMap(pills)]
    }
    const tapsOf = (node: RenderNode): Extract<RenderNode, { tag: "Button" }>[] => {
      if (node.tag === "String" || node.tag === "Nil") return []
      if (node.tag === "Button") return [node]
      return node.value.children.flatMap(tapsOf)
    }

    // When
    const drawn = faces.map((face) => ({
      pills: pills(face).map((pill) => ({ fills: fills(pill), declaresWidth: declaresWidth(pill) })),
      taps: tapsOf(face).map((tap) => ({ fills: fills(tap), declaresWidth: declaresWidth(tap), blank: tap.value.props.text.trim() === "" && tap.value.props.text.length >= 60 })),
    }))

    // Then
    const pill = { fills: true, declaresWidth: false }
    const tap = { fills: true, declaresWidth: false, blank: true }
    expect(drawn).toEqual([
      { pills: [pill], taps: [] },
      { pills: [pill], taps: [tap] },
      { pills: [], taps: [] },
      { pills: [pill], taps: [tap] },
    ])
  })

  it("keeps the label of the pill in the middle of the slab", () => {
    // Given
    const register = { kind: "register" as const, startAt: START, closesAt: START - 90 }
    const faces = [card(register)]
    const boxes = (node: RenderNode): Extract<RenderNode, { tag: "Box" }>[] =>
      node.tag === "String" || node.tag === "Nil" ? [] : [...(node.tag === "Box" ? [node] : []), ...node.value.children.flatMap(boxes)]
    const centredColumns = (node: RenderNode): boolean =>
      node.tag !== "String" && node.tag !== "Nil" && (node.tag !== "Column" || node.value.props.horizontalAlignment === "center")

    // When
    const drawn = faces.map((face) => boxes(face).map((box) => ({ alignment: box.value.props.contentAlignment, fills: box.value.modifiers.some((modifier) => modifier.tag === "fillWidth"), centred: box.value.children.every(centredColumns) })))

    // Then
    expect(drawn).toEqual([[{ alignment: "center", fills: true, centred: true }]])
  })

  it("tells a registered player the start in words, with no seconds and no button, before the join window", () => {
    // Given
    const registered = { kind: "registered" as const, startAt: START }
    const spoken = formatSpokenTime(START, START - 3660)
    const twoDaysOut = START - 2 * 86_400
    const spokenTwoDaysOut = formatSpokenTime(START, twoDaysOut)

    // When
    const hourOut = gameCardNode(registered, IDLE_UI, START - 3660)
    const aSecondLater = gameCardNode(registered, IDLE_UI, START - 3659)
    const daysAhead = gameCardNode(registered, IDLE_UI, twoDaysOut)

    // Then
    expect(strings(hourOut)).toEqual(["See you soon - the next game is at", spoken])
    expect(strings(daysAhead)).toEqual(["See you soon - the next game is at", spokenTwoDaysOut])
    expect(spokenTwoDaysOut).not.toBe(spoken)
    expect(propsOf(hourOut, "See you soon - the next game is at")).toEqual({ style: "body.large.regular", color: "fg.success" })
    expect(propsOf(hourOut, spoken)).toEqual({ style: "title.medium.regular", color: "fg.primary" })
    expect(aSecondLater).toEqual(hourOut)
    expect(actions(hourOut)).toEqual([])
    expect(images(hourOut)).toEqual([])
  })

  it("counts a registered player down to the join, a minute ahead of the start, with no button, in the join window", () => {
    // Given
    const starting = { kind: "starting" as const, startAt: START }

    // When
    const lastFive = gameCardNode(starting, IDLE_UI, START - 200)
    const lastMinute = gameCardNode(starting, IDLE_UI, START - 60 - 13)

    // Then
    expect(strings(lastFive)).toEqual(["Left to join", "2:20"])
    expect(strings(lastMinute)).toEqual(["Left to join", "0:13"])
    expect(propsOf(lastMinute, "0:13")).toEqual({ style: "headline.large", color: "fg.primary" })
    for (const face of [lastFive, lastMinute]) {
      expect(actions(face)).toEqual([])
      expect(images(face).map((image) => image.value.props.source.value)).toEqual([
        "chat-card/dock-glass-middle.png",
        "chat-card/dock-glass-left.png",
        "chat-card/dock-glass-right.png",
      ])
    }
  })

  it("brings Start playing in at the join", () => {
    // Given
    const starting = { kind: "starting" as const, startAt: START }

    // When
    const started = gameCardNode(starting, IDLE_UI, START - 60)

    // Then
    expect(strings(started)).toContain("Start playing")
    expect(actions(started)).toEqual([ACTION_OPEN_GAME])
  })

  it("says under Start playing when the host did not open the running game", () => {
    // Given
    const starting = { kind: "starting" as const, startAt: START }
    const refused = { busy: false, notice: { text: openFailed("Jollity"), tone: "fg.error" as const } }

    // When
    const withNotice = gameCardNode(starting, refused, START + 30)

    // Then
    expect(strings(withNotice)).toEqual(expect.arrayContaining(["Start playing", "The Polkadot app couldn't open Jollity. Update it to the latest version."]))
  })

  it("draws the registered face at once while the sign-up runs, with no button and no picture", () => {
    // Given
    const register = { kind: "register" as const, startAt: START, closesAt: START - 300, gamesToMembership: 2 }

    // When
    const busy = gameCardNode(register, { busy: true, notice: null }, START - 1200)

    // Then
    expect(strings(busy)).toEqual(["2 games to Membership", "See you soon - the next game is at", formatSpokenTime(START, START - 1200)])
    expect(buttons(busy)).toEqual([])
    expect(images(busy)).toEqual([])
  })

  it("draws Left to join at once while a sign-up tapped in the join window runs", () => {
    // Given
    const register = { kind: "register" as const, startAt: START, closesAt: START - 90, gamesToMembership: 2 }

    // When
    const beforeWindow = gameCardNode(register, { busy: true, notice: null }, START - 301)
    const inWindow = gameCardNode(register, { busy: true, notice: null }, START - 300)

    // Then
    expect(strings(beforeWindow)).toContain("See you soon - the next game is at")
    expect(strings(inWindow)).toEqual(["2 games left", "Left to join", "4:00"])
    expect(buttons(inWindow)).toEqual([])
  })

  it("counts one game left in the singular on Left to join", () => {
    // Given
    const starting = { kind: "starting" as const, startAt: START, gamesToMembership: 1 }

    // When
    const face = gameCardNode(starting, IDLE_UI, START - 200)

    // Then
    expect(strings(face)[0]).toBe("1 game left")
  })

  it("turns the registered face into Left to join as the join window opens", () => {
    // Given
    const registeredPlayer = { game: { id: "7", status: "scheduled" as const, startAt: START }, registered: true, results: null }

    // When
    const beforeWindow = gameCardNode(gameSlot({ ...registeredPlayer, nowSeconds: START - 301 }), IDLE_UI, START - 301)
    const inWindow = gameCardNode(gameSlot({ ...registeredPlayer, nowSeconds: START - 300 }), IDLE_UI, START - 300)

    // Then
    expect(strings(beforeWindow)).toEqual(["See you soon - the next game is at", formatSpokenTime(START, START - 301)])
    expect(strings(inWindow)).toEqual(["Left to join", "4:00"])
  })

  it("says Live now over its start once the game has started, with the way in", () => {
    // Given
    const starting = { kind: "starting" as const, startAt: START }
    const afterStart = START + 30

    // When
    const live = gameCardNode(starting, IDLE_UI, afterStart)

    // Then
    expect(strings(live)).toEqual(["Live now", formatGameTime(START), "Start playing"])
    expect(propsOf(live, formatGameTime(START))).toEqual({ style: "title.medium.regular", color: "fg.warning" })
    expect(actions(live)).toEqual([ACTION_OPEN_GAME])
  })

  it("puts I'll be there back with the notice under it once a sign-up failed", () => {
    // Given
    const register = { kind: "register" as const, startAt: START, closesAt: START - 90 }

    // When
    const failed = gameCardNode(register, { busy: false, notice: { text: "Couldn't sign you up.", tone: "fg.error" } }, START - 200)

    // Then
    expect(strings(failed)).toEqual(expect.arrayContaining(["I'll be there", "Couldn't sign you up."]))
    expect(propsOf(failed, "Couldn't sign you up.")).toEqual({ style: "body.medium.regular", color: "fg.error" })
    expect(actions(failed)).toEqual([ACTION_REGISTER])
  })

  it("keeps Next game over the date, with I'll be there live and the notifications line in the foot", () => {
    // Given
    const register = { kind: "register" as const, startAt: START, closesAt: START - 90 }
    const notice = "Enable notifications to join game."
    const warningTexts = (node: RenderNode): string[] =>
      node.tag === "Text" ? (node.value.props.color === "fg.warning" ? strings(node) : []) : node.tag === "String" || node.tag === "Nil" ? [] : node.value.children.flatMap(warningTexts)

    // When
    const blocked = gameCardNode(register, { busy: false, notice: { text: notice, blocked: true, tone: "fg.error" } }, START - 200)

    // Then
    expect(strings(blocked)).toEqual(["Next game", formatGameTime(START), "I'll be there", notice])
    expect(propsOf(blocked, "Next game")).toEqual({ style: "body.large.regular", color: "fg.secondary" })
    expect(warningTexts(blocked)).toEqual([])
    expect(propsOf(blocked, notice)).toEqual({ style: "body.small.regular", color: "fg.secondary" })
    expect(propsOf(blocked, "I'll be there")).toEqual({ style: "title.medium.regular", color: "bg.surface.main" })
    expect(actions(blocked)).toEqual([ACTION_REGISTER])
    expect(JSON.stringify(blocked)).toContain("chat-card/bell-off.png")
    const clock = blocked.tag === "Materials" ? blocked.value.children[0] : blocked
    expect(clock.tag === "Column" && clock.value.modifiers).toContainEqual(expect.objectContaining({ value: expect.objectContaining({ color: "bg.surface.container" }) }))
  })

  it("greys I'll be there out and turns it off under the notice of an unowned username", () => {
    // Given
    const register = { kind: "register" as const, startAt: START, closesAt: START - 90 }
    const notice = { text: cardCopy.NAME_UNOWNED, tone: "fg.error" as const, registerOff: true }

    // When
    const card = gameCardNode(register, { busy: false, notice }, START - 200)

    // Then
    expect(strings(card)).toEqual(["Next game", formatGameTime(START), "I'll be there", cardCopy.NAME_UNOWNED])
    expect(actions(card)).toEqual([])
    expect(propsOf(card, "I'll be there")).toEqual({ style: "title.medium.regular", color: "fg.tertiary" })
    expect(propsOf(card, cardCopy.NAME_UNOWNED)).toEqual({ style: "body.medium.regular", color: "fg.error" })
    expect(JSON.stringify(card)).not.toContain("chat-card/bell-off.png")
  })

  it("greys Turn on out and turns it off while the card is busy", () => {
    // Given
    const registered = { kind: "registered" as const, startAt: START }

    // When
    const idle = gameCardNode(registered, { busy: false, notice: null, camera: "off" }, START - 200)
    const asking = gameCardNode(registered, { busy: true, notice: null, camera: "off" }, START - 200)

    // Then
    expect(propsOf(idle, "Turn on")).toEqual({ style: "body.large.regular", color: "fg.warning" })
    expect(actions(idle)).toContain(ACTION_TURN_ON_CAMERA)
    expect(strings(asking)).toContain("Turn on")
    expect(propsOf(asking, "Turn on")).toEqual({ style: "body.large.regular", color: "fg.tertiary" })
    expect(actions(asking)).not.toContain(ACTION_TURN_ON_CAMERA)
  })

  const notifications = { text: cardCopy.NOTIFICATIONS_REQUIRED, blocked: true as const, tone: "fg.error" as const }
  const footRows = {
    "Turn on on the Register face": {
      label: "Turn on",
      card: () => gameCardNode({ kind: "register", startAt: START, closesAt: START - 90 }, { busy: false, notice: notifications, camera: "off" }, START - 200),
    },
    "Turn on on the registered face": {
      label: "Turn on",
      card: () => gameCardNode({ kind: "registered", startAt: START }, { busy: false, notice: null, camera: "off" }, START - 200),
    },
  }

  it.each(Object.keys(footRows) as (keyof typeof footRows)[])("leaves room for %s on Android, with nothing filled before it", (name) => {
    // Given
    const { label, card } = footRows[name]

    // When
    const children = rowDrawing(card(), label)!.value.children
    const beforeButton = children.slice(0, -1)

    // Then
    expect(strings(children.at(-1)!)).toEqual([label])
    expect(beforeButton.flatMap(filled)).toEqual([])
  })

  it.each(Object.keys(footRows) as (keyof typeof footRows)[])("keeps the icon and the line together at the left and %s at the right edge", (name) => {
    // Given
    const { label, card } = footRows[name]

    // When
    const row = rowDrawing(card(), label)!

    // Then
    expect(row.value.props.horizontalArrangement).toBe("start")
    expect(row.value.children.at(-2)).toEqual({ tag: "Spacer", value: { modifiers: [], props: undefined, children: [] } })
    expect(row.value.children.at(-3)).toMatchObject({ tag: "Column", value: { modifiers: [{ tag: "width", value: 192 }] } })
  })

  it.each([cardCopy.SIGN_UP_FAILED, cardCopy.REGISTRATION_CLOSED_NOTICE])("draws the notice of a late tap on the closed face, as %s", (line) => {
    // Given
    const closed = { kind: "closed" as const, startAt: START }

    // When
    const card = gameCardNode(closed, { busy: false, notice: { text: line, tone: "fg.error" } }, START - 60)

    // Then
    expect(strings(card)).toEqual(["Next game", "Registration closed", line])
  })

  it("shows the game after, as Opening soon, where sign-up has closed", () => {
    // Given
    const nextStartAt = START + 86_400
    const closed = { kind: "closed" as const, startAt: START, nextStartAt, gamesToMembership: 3 }

    // When
    const card = gameCardNode(closed, IDLE_UI, START - 60)

    // Then
    expect(strings(card)).toEqual(["3 games to Membership", "Next game", formatGameTime(nextStartAt), "Opening soon"])
    expect(propsOf(card, "3 games to Membership")).toEqual({ style: "body.small.regular", color: "fg.secondary" })
    expect(propsOf(card, "Opening soon")).toEqual({ style: "title.medium.regular", color: "fg.tertiary" })
    expect(actions(card)).toEqual([])
  })

  it("marks the first circle and drops the count in words on a face before the game while the game before waits for results", () => {
    // Given
    const register = { kind: "register" as const, startAt: START, closesAt: START - 90, gamesToMembership: 3 }

    // When
    const counting = JSON.stringify(card({ ...register, counting: true }))
    const plain = JSON.stringify(card(register))

    // Then
    expect(counting.split('"color":"fg.warning"').length - 1).toBe(plain.split('"color":"fg.warning"').length - 1 + 2)
    expect(counting).not.toContain("to Membership")
    expect(plain).toContain("3 games to Membership")
  })

  it("keeps Next game over a plain failure notice, which does not block", () => {
    // Given
    const register = { kind: "register" as const, startAt: START, closesAt: START - 90 }

    // When
    const failed = gameCardNode(register, { busy: false, notice: { text: "Couldn't sign you up.", tone: "fg.error" } }, START - 200)

    // Then
    expect(strings(failed)).toEqual(["Next game", formatGameTime(START), "I'll be there", "Couldn't sign you up."])
    expect(propsOf(failed, "Next game")).toEqual({ style: "body.large.regular", color: "fg.secondary" })
  })

  it("adds the camera line under the notifications line of a blocked sign-up when the camera is off", () => {
    // Given
    const register = { kind: "register" as const, startAt: START, closesAt: START - 90 }
    const notice = { text: "Enable notifications to join game.", blocked: true as const, tone: "fg.error" as const }

    // When
    const blocked = gameCardNode(register, { busy: false, notice, camera: "off" }, START - 200)

    // Then
    expect(strings(blocked)).toEqual([
      "Next game",
      formatGameTime(START),
      "I'll be there",
      "Enable notifications to join game.",
      "Camera is off. Turn it on to play.",
      "Turn on",
    ])
    expect(actions(blocked)).toEqual([ACTION_REGISTER, ACTION_TURN_ON_CAMERA])
    expect(images(blocked).map((image) => image.value.props.source.value)).toEqual(["chat-card/bell-off.png", "chat-card/camera-off.png"])
  })

  it("draws the camera line alone under a registered card, in the sizes of the notifications line", () => {
    // Given
    const registered = { kind: "registered" as const, startAt: START }

    // When
    const off = gameCardNode(registered, { busy: false, notice: null, camera: "off" }, START - 1200)

    // Then
    expect(strings(off)).toEqual(["See you soon - the next game is at", formatSpokenTime(START, START - 1200), "Camera is off. Turn it on to play.", "Turn on"])
    expect(propsOf(off, "Camera is off. Turn it on to play.")).toEqual({ style: "body.small.regular", color: "fg.secondary" })
    expect(propsOf(off, "Turn on")).toEqual({ style: "body.large.regular", color: "fg.warning" })
    expect(actions(off)).toEqual([ACTION_TURN_ON_CAMERA])
    expect(images(off)).toHaveLength(1)
    expect(outerSize(images(off)[0]!)).toEqual({ width: 16, height: 16 })
  })

  it("draws no camera line while the camera is not known to be off", () => {
    // Given
    const registered = { kind: "registered" as const, startAt: START }

    // When
    const unknown = gameCardNode(registered, IDLE_UI, START - 200)

    // Then
    expect(JSON.stringify(unknown)).not.toContain("Camera is off")
  })

  it("keeps the camera line off the Register card of a player no reminder refused", () => {
    // Given
    const register = { kind: "register" as const, startAt: START, closesAt: START - 90 }

    // When
    const idle = gameCardNode(register, { busy: false, notice: null, camera: "off" }, START - 200)
    const failed = gameCardNode(register, { busy: false, notice: { text: "Couldn't sign you up.", tone: "fg.error" }, camera: "off" }, START - 200)

    // Then
    expect(strings(idle)).toEqual(["Next game", formatGameTime(START), "I'll be there"])
    expect(strings(failed)).toEqual(["Next game", formatGameTime(START), "I'll be there", "Couldn't sign you up."])
  })

  it("says a cancelled game did not go ahead in the grey box of a game that ended, with no circles, no button and no line under it", () => {
    // Given
    const cancelled = { kind: "cancelled" as const, startAt: START, gamesToMembership: 2 }

    // When
    const card = gameCardNode(cancelled, IDLE_UI, START + 60)

    // Then
    expect(strings(card)).toEqual(["Game cancelled", formatGameDate(START)])
    expect(JSON.stringify(card)).not.toContain('"tag":"padding","value":[2,2,2,2]')
    expect(actions(card)).toEqual([])
  })

  it("keeps the gap under a cancelled card in the feed that every finished game card keeps", () => {
    // Given
    const cancelled = { kind: "cancelled" as const, startAt: START }

    // When
    const inFeed = gameCardNode(cancelled, IDLE_UI, START + 60)
    const docked = gameCardNode(cancelled, IDLE_UI, START + 60, { docked: true })

    // Then
    const modifiersOf = (card: RenderNode) => (card.tag === "Column" ? card.value.modifiers : [])
    expect(modifiersOf(inFeed)).toEqual([fill, { tag: "padding", value: [0, 0, 24, 0] }])
    expect(modifiersOf(docked)).toEqual([fill])
  })
})

describe("missed card works", () => {
  it("keeps only the ended label and the date in the grey box of a missed game, with every line under it", () => {
    // Given
    const finished = { id: "7", status: "finished" as const, startAt: 2_000_000 }
    const missed = gameSlot({ game: finished, registered: true, results: null, nowSeconds: 2_000_900, gamesToMembership: 2 })

    // When
    const card = gameCardNode(missed, IDLE_UI, 2_000_900)

    // Then
    const [box, , verdict, nextStep] = card.tag === "Column" ? card.value.children : []
    expect(strings(box!)).toEqual(["Game ended", expect.any(String)])
    expect(strings(verdict!)).toEqual(["You missed the game or didn't pass."])
    expect(strings(nextStep!)).toEqual(["Play 2 more games to get your Membership."])
  })

  it("drops the gap under a card the host docks in the footer, since the footer pads the card itself", () => {
    // Given
    const finished = { id: "7", status: "finished" as const, startAt: 2_000_000 }
    const missed = gameSlot({ game: finished, registered: false, results: null, nowSeconds: 2_000_900 })

    // When
    const inFeed = gameCardNode(missed, IDLE_UI, 2_000_900)
    const docked = gameCardNode(missed, IDLE_UI, 2_000_900, { docked: true })

    // Then
    const modifiersOf = (card: typeof inFeed) => (card.tag === "Column" ? card.value.modifiers : [])
    expect(modifiersOf(inFeed)).toEqual([{ tag: "fillWidth", value: true }, { tag: "padding", value: [0, 0, 24, 0] }])
    expect(modifiersOf(docked)).toEqual([{ tag: "fillWidth", value: true }])
  })

  it("tells a player whose report landed that they played but did not pass, and a member that this one got away", () => {
    // Given
    const finished = { id: "7", status: "finished" as const, startAt: 2_000_000 }
    const reported = gameSlot({ game: finished, registered: true, results: null, nowSeconds: 2_000_900, gamesToMembership: 2, reported: true })
    const unreported = gameSlot({ game: finished, registered: true, results: null, nowSeconds: 2_000_900, gamesToMembership: 2 })
    const reportedMember = gameSlot({ game: finished, registered: true, results: null, nowSeconds: 2_000_900, member: true, missesLeft: 3, reported: true })
    const reportedPaused = gameSlot({ game: finished, registered: true, results: null, nowSeconds: 2_000_900, member: true, paused: true, reported: true })

    // When
    const reportedText = strings(gameCardNode(reported, IDLE_UI, 2_000_900))
    const unreportedText = strings(gameCardNode(unreported, IDLE_UI, 2_000_900))
    const memberText = strings(gameCardNode(reportedMember, IDLE_UI, 2_000_900))
    const pausedText = strings(gameCardNode(reportedPaused, IDLE_UI, 2_000_900))

    // Then
    expect(reported).toMatchObject({ kind: "missed", reason: "not-passed" })
    expect(reportedText.slice(2)).toEqual(["You played but didn't pass.", "Play 2 more games to get your Membership."])
    expect(unreportedText.slice(2)).toEqual(["You missed the game or didn't pass.", "Play 2 more games to get your Membership."])
    expect(memberText.slice(2)).toEqual(["This one got away.", "Your next chance awaits."])
    expect(pausedText.slice(2)).toEqual(["You played but didn't pass.", "Your Membership is on pause until you pass a game."])
  })

  it("tells a player who played but did not pass what they earned, over the play-more line, with the way to the stash", () => {
    // Given
    const finished = { id: "7", status: "finished" as const, startAt: 2_000_000 }
    const played = { game: finished, registered: true, results: null, nowSeconds: 2_000_900, gamesToMembership: 2, reported: true }

    // When
    const two = gameCardNode(gameSlot({ ...played, earned: 2 }), IDLE_UI, 2_000_900)
    const one = gameCardNode(gameSlot({ ...played, earned: 1 }), IDLE_UI, 2_000_900)

    // Then
    expect(strings(two).slice(2)).toEqual([
      "You played but didn't pass.",
      "You earned 2 collectibles.",
      "Open your Stash to claim them.",
      "[Open Stash]",
      "Play 2 more games to get your Membership.",
    ])
    expect(strings(one).slice(3, 5)).toEqual(["You earned 1 collectible.", "Open your Stash to claim it."])
    expect(actions(two)).toEqual([ACTION_STASH])
  })

  it("draws the card it always did with nothing earned, a count not read, or a player who never played", () => {
    // Given
    const finished = { id: "7", status: "finished" as const, startAt: 2_000_000 }
    const played = { game: finished, registered: true, results: null, nowSeconds: 2_000_900, gamesToMembership: 2, reported: true }
    const card = (input: Parameters<typeof gameSlot>[0]) => gameCardNode(gameSlot(input), IDLE_UI, 2_000_900)

    // When
    const nothing = card({ ...played, earned: 0 })
    const unread = card(played)
    const noShow = card({ ...played, reported: false, earned: 2 })

    // Then
    expect(strings(nothing).slice(2)).toEqual(["You played but didn't pass.", "Play 2 more games to get your Membership."])
    expect(strings(unread)).toEqual(strings(nothing))
    expect(strings(noShow).slice(2)).toEqual(["You missed the game or didn't pass.", "Play 2 more games to get your Membership."])
    expect([nothing, unread, noShow].flatMap(actions)).toEqual([])
  })

  it("trusts a landed report over a sign-up the worker never saw", () => {
    // Given
    const finished = { id: "7", status: "finished" as const, startAt: 2_000_000 }

    // When
    const face = gameSlot({ game: finished, registered: false, results: null, nowSeconds: 2_000_900, reported: true })

    // Then
    expect(face).toMatchObject({ kind: "missed", reason: "not-passed" })
  })

  it("names the games left only when the source can count them", () => {
    // Given
    const finished = { id: "7", status: "finished" as const, startAt: 2_000_000 }
    const uncounted = gameSlot({ game: finished, registered: true, results: null, nowSeconds: 2_000_900 })
    const counted = gameSlot({ game: finished, registered: true, results: null, nowSeconds: 2_000_900, gamesToMembership: 2 })
    const none = gameSlot({ game: finished, registered: true, results: null, nowSeconds: 2_000_900, gamesToMembership: 0 })

    // When
    const uncountedText = strings(gameCardNode(uncounted, IDLE_UI, 2_000_900)).join(" | ")
    const countedText = strings(gameCardNode(counted, IDLE_UI, 2_000_900)).join(" | ")
    const noneText = strings(gameCardNode(none, IDLE_UI, 2_000_900)).join(" | ")

    // Then
    expect(uncounted).toMatchObject({ kind: "missed", gamesToMembership: null })
    expect(uncountedText).toContain("You missed the game or didn't pass. | Play again to get your Membership.")
    expect(uncountedText).not.toContain("more game")
    expect(countedText).toContain("Play 2 more games to get your Membership.")
    expect(noneText).not.toContain("more game")
  })
})

describe("pending card works", () => {
  const ticks = (node: RenderNode) => images(node).filter((image) => image.value.props.source.value === "chat-card/vote-tick.png")
  const votes = (node: RenderNode) => JSON.stringify(node).split('"tag":"padding","value":[2,2,2,2]').length - 1 + ticks(node).length

  it("counts down to the end of voting in the glass box that later says Game finished, ticks a circle for each tenth of the votes that is in, and says it waits for the votes", () => {
    // Given
    const endedAt = 2_000_150
    const pending = { kind: "pending" as const, endedAt, resultsAt: endedAt + 754, gamesToMembership: 2 }

    // When
    const card = gameCardNode({ ...pending, votes: { received: 3, most: 10 } }, IDLE_UI, endedAt + 4)
    const none = gameCardNode({ ...pending, votes: { received: 0, most: 0 } }, IDLE_UI, endedAt + 4)
    const all = gameCardNode({ ...pending, votes: { received: 12, most: 10 } }, IDLE_UI, endedAt + 4)
    const share = gameCardNode({ ...pending, votes: { received: 5, most: 8 } }, IDLE_UI, endedAt + 4)

    // Then
    expect(strings(card)).toEqual(["Voting ends in", "12:30", "We are still waiting for the votes on you."])
    expect(propsOf(card, "Voting ends in")).toEqual({ style: "body.medium.regular", color: "fg.primary" })
    expect(propsOf(card, "12:30")).toEqual({ style: "title.medium.regular", color: "fg.primary" })
    expect(propsOf(card, "We are still waiting for the votes on you.")).toEqual({ style: "body.medium.regular", color: "fg.secondary" })
    expect(layersOf(card)).toEqual([{ material: MATERIAL_IDS.glassWell, args: [{ tag: "float", value: 24 / 132 }] }])
    expect(JSON.stringify(card)).not.toContain(cardCopy.GAMES_TO_MEMBERSHIP(2))
    expect([ticks(card).length, ticks(none).length, ticks(all).length, ticks(share).length]).toEqual([3, 0, 10, 6])
    expect([votes(card), votes(none), votes(all), votes(share)]).toEqual([10, 10, 10, 10])
    expect(ticks(card).map(outerSize)).toEqual(Array(3).fill({ width: 16, height: 16 }))
    expect(actions(card)).toEqual([])
    expect(JSON.stringify(card)).not.toContain("to Membership")
  })

  it("ticks the countdown down by the second the worker redraws it", () => {
    // Given
    const endedAt = 2_000_150
    const pending = { kind: "pending" as const, endedAt, resultsAt: endedAt + 754 }

    // When
    const first = gameCardNode(pending, IDLE_UI, endedAt + 4)
    const next = gameCardNode(pending, IDLE_UI, endedAt + 5)

    // Then
    expect(strings(first)[1]).toBe("12:30")
    expect(strings(next)[1]).toBe("12:29")
  })

  it("says the results are pending alone in the box once voting has closed or the chain gives no time, and drops the circles while the votes are unread", () => {
    // Given
    const endedAt = 2_000_150
    const closed = { kind: "pending" as const, endedAt, resultsAt: endedAt + 600, votes: { received: 5, most: 10 } }
    const untimed = { kind: "pending" as const, endedAt }

    // When
    const afterClosing = gameCardNode(closed, IDLE_UI, endedAt + 600)
    const withoutTime = gameCardNode(untimed, IDLE_UI, endedAt + 60)

    // Then
    expect(strings(afterClosing)).toEqual(["Game Results Pending", "We are still waiting for the votes on you."])
    expect(ticks(afterClosing)).toHaveLength(5)
    expect(strings(withoutTime)).toEqual(["Game Results Pending", "We are still waiting for the votes on you."])
    expect(votes(withoutTime)).toBe(0)
    expect(layersOf(withoutTime).map((layer) => layer.material)).toEqual([MATERIAL_IDS.glassWell])
  })

  it("sets the collectibles the votes have earned so far still in one row under the line, the rare one in its glow", () => {
    // Given
    const endedAt = 2_000_150
    const game = { id: "7", status: "reporting" as const, startAt: endedAt }
    const slot = gameSlot({ game, registered: true, results: null, nowSeconds: endedAt + 4, resultsAt: endedAt + 754, earnedSoFar: base.collectables! })

    // When
    const card = gameCardNode(slot, IDLE_UI, endedAt + 4)
    const pieceRow = findNode(card, (node) => node.tag === "Row" && images(node).length > 0)

    // Then
    expect(slot).toMatchObject({ kind: "pending", earnedSoFar: base.collectables })
    expect(strings(card)).toEqual(["Voting ends in", "12:30", "We are still waiting for the votes on you."])
    expect(images(card).map((node) => [node.value.props.source, node.value.modifiers])).toEqual([
      [{ tag: "bulletin", value: "bafk-takahe" }, [width(64), height(64)]],
      [{ tag: "bulletin", value: "bafk-octopus" }, [width(64), height(64)]],
    ])
    expect(pieceRow?.tag === "Row" && pieceRow.value.modifiers).toEqual([width(2 * 64 + 12), height(64)])
    expect(layersOf(card).map((layer) => layer.material)).toEqual([MATERIAL_IDS.glassWell, MATERIAL_IDS.collectiblesRow])
    expect(layersOf(card)[1]!.args).toEqual([
      { tag: "vec4", value: [20 + 16 + 64 + 8 + 24, 64, 12, 36] },
      { tag: "vec3", value: [2, 2, 8] },
      { tag: "float", value: 2 },
      { tag: "vec2", value: [0, 0] },
      { tag: "float", value: -1 },
    ])
    expect(card.tag === "Column" && card.value.modifiers).toEqual([fill, { tag: "padding", value: [0, 8, 0, 8] }])
  })

  it("redraws the row with a piece that landed since on its right, and wraps five pieces four and one", () => {
    // Given
    const endedAt = 2_000_150
    const game = { id: "7", status: "reporting" as const, startAt: endedAt }
    const piece = (name: string) => ({ name, rarity: "common" as const, image: `bafk-${name}` })
    const earned = ["todd", "ser", "goodBoi"].map(piece)
    const slotOf = (earnedSoFar: SlotCollectable[]) => gameSlot({ game, registered: true, results: null, nowSeconds: endedAt + 4, resultsAt: endedAt + 754, earnedSoFar })

    // When
    const three = gameCardNode(slotOf(earned), IDLE_UI, endedAt + 4)
    const four = gameCardNode(slotOf([...earned, piece("football")]), IDLE_UI, endedAt + 5)
    const five = gameCardNode(slotOf([...earned, piece("football"), piece("mazagran")]), IDLE_UI, endedAt + 5)
    const rowsOf = (card: RenderNode) => {
      const found: number[] = []
      const walk = (node: RenderNode) => {
        if (node.tag === "String" || node.tag === "Nil") return
        if (node.tag === "Row" && images(node).length) found.push(images(node).length)
        node.value.children.forEach(walk)
      }
      walk(card)
      return found
    }

    // Then
    expect(images(four).map((node) => node.value.props.source.value)).toEqual(["bafk-todd", "bafk-ser", "bafk-goodBoi", "bafk-football"])
    expect(rowsOf(three)).toEqual([3])
    expect(rowsOf(four)).toEqual([4])
    expect(rowsOf(five)).toEqual([4, 1])
    expect(stillRows(5)).toEqual([4, 1])
    expect(layersOf(five).map((layer) => layer.material)).toEqual([MATERIAL_IDS.glassWell])
  })

  it("flies in the last pieces of the row on the time since the tree plus the seconds already played, even with no rare piece", () => {
    // Given
    const endedAt = 2_000_150
    const game = { id: "7", status: "reporting" as const, startAt: endedAt }
    const piece = (name: string) => ({ name, rarity: "common" as const, image: `bafk-${name}` })
    const slot = gameSlot({ game, registered: true, results: null, nowSeconds: endedAt + 4, resultsAt: endedAt + 754, earnedSoFar: ["todd", "ser", "goodBoi", "football"].map(piece) })

    // When
    const flying = gameCardNode(slot, IDLE_UI, endedAt + 4, { flyIn: { incoming: 1, played: 1.25 } })
    const still = gameCardNode(slot, IDLE_UI, endedAt + 4)

    // Then
    expect(layersOf(flying).map((layer) => layer.material)).toEqual([MATERIAL_IDS.glassWell, MATERIAL_IDS.collectiblesRow])
    expect(layersOf(flying)[1]!.args).toEqual([
      { tag: "vec4", value: [20 + 16 + 64 + 8 + 24, 64, 12, 36] },
      { tag: "vec3", value: [4, 4, 8] },
      { tag: "float", value: 0 },
      { tag: "vec2", value: [1, 1.25] },
      { tag: "elapsed" },
    ])
    expect(layersOf(still).map((layer) => layer.material)).toEqual([MATERIAL_IDS.glassWell])
  })

  it("keeps the pieces a pending card showed in their places and puts the new ones last to fly in, and flies nothing into its first row", () => {
    // Given
    const piece = (name: string) => ({ name, rarity: "common" as const, image: `bafk-${name}` })
    const [todd, ser, goodBoi, football] = ["todd", "ser", "goodBoi", "football"].map(piece)

    // When
    const first = showPieces(undefined, [todd!, ser!, goodBoi!], 1_000)
    const again = showPieces(first, [goodBoi!, todd!, ser!], 2_000)
    const grown = showPieces(again, [football!, goodBoi!, todd!, ser!], 3_000)
    const resent = showPieces(grown, [todd!, football!, ser!, goodBoi!], 4_000)

    // Then
    expect(first).toEqual({ pieces: [todd, ser, goodBoi], incoming: 0, since: 1_000 })
    expect(again).toBe(first)
    expect(grown).toEqual({ pieces: [todd, ser, goodBoi, football], incoming: 1, since: 3_000 })
    expect(resent).toBe(grown)
  })

  it("plays a fly-in from the draw that first holds its pieces until the last has landed and popped out, as the design times it", () => {
    // Given
    const pieces = [{ name: "Todd", rarity: "common" as const, image: "bafk-todd" }]
    const shown = { pieces, incoming: 2, since: 10_000 }

    // When
    const atStart = flyIn(shown, 10_000)
    const later = flyIn(shown, 11_500)
    const done = flyIn(shown, 10_000 + flyInSeconds(2) * 1000)

    // Then
    expect(flyInSeconds(1)).toBeCloseTo(0.6 + 0.95 + 0.8, 6)
    expect(atStart).toEqual({ incoming: 2, played: 0 })
    expect(later).toEqual({ incoming: 2, played: 1.5 })
    expect(done).toBeUndefined()
    expect(flyIn({ ...shown, incoming: 0 }, 10_000)).toBeUndefined()
  })

  it("lets a new member's row take the gap under the card when it comes last, and keeps the gap under a won ticket", () => {
    // Given
    const newMember = { member: true, justBecameMember: true, gamesToMembership: 0 }
    const rowLast = resultsWith({ membership: newMember, prize: null })
    const withWin = resultsWith({ membership: newMember, prize: prize({ phase: "drawn", won: true }), seen: seen(true, true) })

    // When
    const last = resultsCard(rowLast, undefined, false, true)
    const underTicket = resultsCard(withWin, undefined, false, true)
    const rowOf = (card: RenderNode) => findNode(card, (node) => node.tag === "Materials" && node.value.props.layers[0]?.material === MATERIAL_IDS.collectiblesRow)

    // Then
    expect(last.tag === "Column" && last.value.modifiers).toEqual([fill])
    expect(layersOf(rowOf(last)!)[0]!.args[0]).toEqual({ tag: "vec4", value: [20 + 16 + 64 + 8 + 24, 64, 12, 36] })
    expect(underTicket.tag === "Column" && underTicket.value.modifiers).toEqual([fill, { tag: "padding", value: [0, 0, 24, 0] }])
    expect(layersOf(rowOf(underTicket)!)[0]!.args[0]).toEqual({ tag: "vec4", value: [20 + 16 + 64 + 8, 64, 12, 36] })
  })

  it("keeps the docked pending card to the box and the line, and draws no stage before a piece has landed", () => {
    // Given
    const endedAt = 2_000_150
    const game = { id: "7", status: "reporting" as const, startAt: endedAt }
    const earned = gameSlot({ game, registered: true, results: null, nowSeconds: endedAt + 4, earnedSoFar: base.collectables! })
    const none = gameSlot({ game, registered: true, results: null, nowSeconds: endedAt + 4, earnedSoFar: [] })

    // When
    const docked = gameCardNode(earned, IDLE_UI, endedAt + 4, { docked: true })
    const empty = gameCardNode(none, IDLE_UI, endedAt + 4)

    // Then
    expect(none).toEqual({ kind: "pending", endedAt })
    expect(images(docked)).toEqual([])
    expect(images(empty)).toEqual([])
    expect(layersOf(docked).map((layer) => layer.material)).toEqual([MATERIAL_IDS.glassWell])
    expect(docked.tag === "Column" && docked.value.modifiers).toEqual([fill])
    expect(empty.tag === "Column" && empty.value.modifiers).toEqual([fill, { tag: "padding", value: [0, 8, 24, 8] }])
  })
})

describe("prize unit works", () => {
  it("names the prize in the unit the build sets, and in CASH without one", async () => {
    // Given
    const { formatPrize } = await import("./format")

    // When
    const plain = formatPrize(200)
    vi.stubEnv("NEXT_PUBLIC_PRIZE_UNIT", "pUSD")
    const set = formatPrize(200)
    vi.unstubAllEnvs()

    // Then
    expect(plain).toBe("$200 CASH")
    expect(set).toBe("$200 pUSD")
  })
})

describe("a game the player never signed up for", () => {
  const finished = { id: "7", status: "finished" as const, startAt: 2_000_000 }

  it("tells a non-member in the feed only that they missed the game, says nothing under the docked card, and pauses only a member the chain suspended", () => {
    // Given
    const input = { game: finished, registered: false, results: null, nowSeconds: 2_000_900 }
    const newcomer = gameSlot({ ...input, gamesToMembership: 2 })
    const unread = gameSlot({ ...input, member: true })
    const inGrace = gameSlot({ ...input, member: true, missesLeft: 3 })
    const lastChance = gameSlot({ ...input, member: true, missesLeft: 0 })
    const suspended = gameSlot({ ...input, member: true, paused: true, missesLeft: 0 })
    const lines = (slot: ReturnType<typeof gameSlot>) => strings(gameCardNode(slot, IDLE_UI, 2_000_900)).slice(2)

    // When
    const newcomerText = strings(gameCardNode(newcomer, IDLE_UI, 2_000_900))

    // Then
    expect(newcomerText).toEqual(["Game ended", expect.any(String), "You missed the game."])
    expect(strings(gameCardNode(newcomer, IDLE_UI, 2_000_900, { docked: true }))).toEqual(["Game ended", expect.any(String)])
    expect(lines(unread)).toEqual(["You missed the game."])
    expect(lines(inGrace)).toEqual(["You missed the game."])
    expect(lines(lastChance)).toEqual(["You missed the game.", "Miss the next game and your Membership pauses."])
    expect(lines(suspended)).toEqual(["You missed the game.", "Your Membership is on pause until you play again."])
  })
})

/** The materials over `node` and under it, by ID, with their arguments, in the order a host meets them. */
function layersOf(node: RenderNode): { material: string; args: unknown[] }[] {
  if (node.tag === "String" || node.tag === "Nil") return []
  const own = node.tag === "Materials" ? node.value.props.layers : []
  return [...own, ...node.value.children.flatMap(layersOf)]
}

describe("the materials of the chat design", () => {
  const START = 2_000_000
  const AMBER = [0.961, 0.62, 0.043]
  const GREEN = [0.133, 0.773, 0.369]
  const meshOf = (node: RenderNode) => (node.tag === "Materials" && node.value.props.layers[0]?.material === MATERIAL_IDS.mesh ? node.value.props.layers[0].args : null)

  it("puts the moving gradient under the card in the tone of the state, amber to register and green once in", () => {
    // Given
    const register = { kind: "register" as const, startAt: START, closesAt: START - 90 }
    const registered = { kind: "registered" as const, startAt: START }

    // When
    const toRegister = gameCardNode(register, IDLE_UI, START - 600)
    const signedUp = gameCardNode(registered, IDLE_UI, START - 600)

    // Then
    expect(meshOf(toRegister)).toEqual([
      { tag: "vec3", value: AMBER },
      { tag: "float", value: 0.55 },
    ])
    expect(meshOf(signedUp)).toEqual([
      { tag: "vec3", value: GREEN },
      { tag: "float", value: 0.55 },
    ])
  })

  it("dims the gradient of a card that is off, and leaves the countdown bare", () => {
    // Given
    const next = { kind: "next" as const, startAt: START, opensAt: START - 7200 }
    const closed = { kind: "closed" as const, startAt: START }
    const starting = { kind: "starting" as const, startAt: START }

    // When
    const opening = gameCardNode(next, IDLE_UI, START - 9000)
    const shut = gameCardNode(closed, IDLE_UI, START - 60)
    const countdown = gameCardNode(starting, IDLE_UI, START - 600)

    // Then
    expect(meshOf(opening)?.[1]).toEqual({ tag: "float", value: 0.35 })
    expect(meshOf(shut)?.[1]).toEqual({ tag: "float", value: 0.35 })
    expect(strings(countdown)[0]).toBe(cardCopy.LEFT_TO_JOIN)
    expect(layersOf(countdown)).toEqual([])
  })

  it("docks the countdown to the join as the design: the games left over a glass slab 82 tall, Left to join over the time, and no frame", () => {
    // Given
    const starting = { kind: "starting" as const, startAt: START, gamesToMembership: 2 }

    // When
    const docked = gameCardNode(starting, IDLE_UI, START - 60 - 192, { docked: true })

    // Then
    expect(strings(docked)).toEqual(["2 games left", "Left to join", "3:12"])
    expect(propsOf(docked, "Left to join")).toEqual({ style: "body.large.regular", color: "fg.secondary" })
    expect(propsOf(docked, "3:12")).toEqual({ style: "headline.large", color: "fg.primary" })
    expect(docked.tag !== "String" && docked.tag !== "Nil" && docked.value.modifiers.filter((modifier) => modifier.tag === "background")).toEqual([])
    const json = JSON.stringify(docked)
    expect(json).toContain(JSON.stringify(height(82)))
    expect(json).toContain(JSON.stringify(background("bg.surface.container", 20)))
    expect(json).not.toContain("to Membership")
    expect(meshOf(docked)).toBeNull()
    expect(images(docked).map((node) => node.value.props.source)).toEqual(
      ["middle", "left", "right"].map((piece) => ({ tag: "archive", value: `chat-card/dock-glass-${piece}.png` })),
    )
  })

  it("lays the foil over a won ticket", () => {
    // Given
    const withWin = resultsWith({ prize: prize({ phase: "drawn", won: true }), seen: seen(true, true) })

    // When
    const card = resultsCard(withWin)

    // Then
    expect(layersOf(card).map((layer) => layer.material)).toEqual([MATERIAL_IDS.glassWell, MATERIAL_IDS.collectiblesRow, MATERIAL_IDS.foil])
  })

  it("draws a won prize as the coin of the design on a host that draws materials, with the amount in the places of its atlas", () => {
    // Given
    const withWin = resultsWith({ prize: prize({ phase: "drawn", won: true, amountUsd: 1250 }), seen: seen(true, true) })

    // When
    const card = resultsCard(withWin, undefined, false, false, false, true, 0.5)

    // Then
    expect(layersOf(card).filter((layer) => layer.material === MATERIAL_IDS.prizeCoin)).toEqual([
      {
        material: MATERIAL_IDS.prizeCoin,
        args: [
          { tag: "vec3", value: [175, 175, 4] },
          { tag: "vec4", value: [1, 10, 2, 5] },
          { tag: "vec4", value: [0, -1, -1, -1] },
          { tag: "float", value: 0.5 },
          { tag: "elapsed" },
        ],
      },
    ])
    expect(strings(card)).toContain(cardCopy.YOU_WON)
  })

  it("says under the coin that the claim is under way, and nothing once it is done, as the design does", () => {
    // Given
    const claimable = resultsWith({ prize: prize({ phase: "drawn", won: true, claimable: true }) })
    const claimed = resultsWith({ prize: prize({ phase: "drawn", won: true, claimable: false, claimed: true }) })

    // When
    const claiming = resultsCard(claimable, { busy: true, failure: null }, false, false, false, true)
    const done = resultsCard(claimed, undefined, false, false, false, true)

    // Then
    expect(propsOf(claiming, cardCopy.CLAIMING)).toEqual({ style: "body.small.regular", color: "fg.tertiary" })
    expect(strings(done).at(-1)).toBe(cardCopy.YOU_WON)
    expect(layersOf(done).map((layer) => layer.material)).toContain(MATERIAL_IDS.prizeCoin)
  })

  it("draws the prize coin only for a won prize it can engrave, and plays its entrance only once", () => {
    // Given
    const won = resultsWith({ prize: prize({ phase: "drawn", won: true }), seen: seen(true, true) })
    const cents = resultsWith({ prize: prize({ phase: "drawn", won: true, amountUsd: 12.5 }), seen: seen(true, true) })
    const lost = resultsWith({ prize: prize({ phase: "drawn", won: false }), seen: seen(true, true) })

    // When
    const shows = [won, cents, lost].map((results) => showsPrizeCoin({ kind: "results", results }))
    const played = [0, 800, 1940, 60_000].map((nowMs) => coinPlayed(0, nowMs))

    // Then
    expect(shows).toEqual([true, false, false])
    expect(played).toEqual([0, 0.8, 1.94, 1.94])
  })

  it("keeps the ticket for a prize the coin cannot engrave, and on a host that draws no materials", () => {
    // Given
    const cents = resultsWith({ prize: prize({ phase: "drawn", won: true, amountUsd: 12.5 }), seen: seen(true, true) })
    const long = resultsWith({ prize: prize({ phase: "drawn", won: true, amountUsd: 123_456_789 }), seen: seen(true, true) })
    const plain = resultsWith({ prize: prize({ phase: "drawn", won: true }), seen: seen(true, true) })

    // When
    const cards = [resultsCard(cents, undefined, false, false, false, true), resultsCard(long, undefined, false, false, false, true), resultsCard(plain)]

    // Then
    for (const card of cards) {
      const materials = layersOf(card).map((layer) => layer.material)
      expect(materials).toContain(MATERIAL_IDS.foil)
      expect(materials).not.toContain(MATERIAL_IDS.prizeCoin)
    }
  })

  it("draws the grey box of a new member card on glass, and closes the ring of members under it, its words pulsing until the full username is set", () => {
    // Given
    const newMember = resultsWith({ membership: { member: true, justBecameMember: true, gamesToMembership: 0 }, prize: null })
    const glass = { material: MATERIAL_IDS.glassWell, args: [{ tag: "float", value: 24 / 132 }] }
    const row = expect.objectContaining({ material: MATERIAL_IDS.collectiblesRow })
    const clocks = [{ tag: "elapsed" }, { tag: "touch" }, { tag: "touchState" }]
    const ring = (pulse: number) => [glass, { material: MATERIAL_IDS.membershipRing, args: [{ tag: "float", value: 0 }, { tag: "float", value: pulse }, { tag: "float", value: 128.4 }, ...clocks] }, row]

    // When
    const offered = resultsCard(newMember, undefined, false, true)
    const pending = resultsCard(newMember, undefined, false, false)
    const named = resultsCard(newMember, undefined, true, true)

    // Then
    expect(layersOf(offered)).toEqual(ring(1))
    expect(layersOf(pending)).toEqual(ring(1))
    expect(layersOf(named)).toEqual(ring(0))
  })

  it("plays the holds story of the ring under the lines of a member who did not pass, over a Touch node, and nothing for a host that draws no materials", () => {
    // Given
    const failed = resultsWith({ membership: { member: true, justBecameMember: false, gamesToMembership: 0 }, passed: false, collectables: [], prize: null })
    const holds = { material: MATERIAL_IDS.membershipRing, args: [{ tag: "float", value: 1 }, { tag: "float", value: 0 }, { tag: "float", value: 0 }, { tag: "elapsed" }, { tag: "touch" }, { tag: "touchState" }] }

    // When
    const drawn = resultsCard(failed, undefined, false, false, false, true)
    const plain = resultsCard(failed, undefined, false, false, false, false)

    // Then
    expect(layersOf(drawn)).toEqual([expect.objectContaining({ material: MATERIAL_IDS.glassWell }), holds])
    expect(findNode(drawn, (node) => node.tag === "Touch" && node.value.children[0].tag === "Materials")).toBeDefined()
    expect(strings(drawn)).toEqual(["Game ended", expect.any(String), "This one got away.", "Your next chance awaits."])
    expect(layersOf(plain).map((layer) => layer.material)).toEqual([MATERIAL_IDS.glassWell])
  })

  it("draws the missed card of a standing member in the glass well with the holds story while misses are left and the last story on the last miss, the leaves story once paused, and none docked", () => {
    // Given
    const finished = { id: "7", status: "finished" as const, startAt: 2_000_000 }
    const member = { game: finished, registered: true, results: null, nowSeconds: 2_000_900, member: true }
    const card = (input: Parameters<typeof gameSlot>[0], docked = false) => gameCardNode(gameSlot(input), IDLE_UI, 2_000_900, { materials: true, docked })
    const ringOf = (node: RenderNode) => layersOf(node).filter((layer) => layer.material === MATERIAL_IDS.membershipRing).map((layer) => layer.args[0])
    const wellOf = (node: RenderNode) => layersOf(node).some((layer) => layer.material === MATERIAL_IDS.glassWell)

    // When
    const holds = card({ ...member, missesLeft: 2 })
    const last = card({ ...member, missesLeft: 0 })
    const paused = card({ ...member, paused: true })
    const docked = card({ ...member, missesLeft: 0 }, true)

    // Then
    expect(ringOf(holds)).toEqual([{ tag: "float", value: 1 }])
    expect(ringOf(last)).toEqual([{ tag: "float", value: 2 }])
    expect(strings(last)).toEqual(["Game ended", expect.any(String), "You missed the game.", "Miss the next game and your Membership pauses."])
    expect([holds, last].map(wellOf)).toEqual([true, true])
    expect(ringOf(paused)).toEqual([{ tag: "float", value: 3 }])
    expect(strings(paused)).toEqual(["Game ended", expect.any(String), "You missed the game.", "Your Membership is on pause until you play again."])
    expect(wellOf(paused)).toBe(true)
    expect(ringOf(docked)).toEqual([])
    expect(wellOf(docked)).toBe(false)
  })

  it("sets the label and the date of the glass well in the 20 and 24 point line boxes of the design", () => {
    // Given
    const failed = resultsWith({ membership: { member: true, justBecameMember: false, gamesToMembership: 0 }, passed: false, collectables: [], prize: null })

    // When
    const card = resultsCard(failed)

    // Then
    const boxOf = (line: string) => findNode(card, (node) => node.tag === "Column" && node.value.children.length === 1 && strings(node).join() === line)
    const heightOf = (node: RenderNode | undefined) => (node?.tag === "Column" ? node.value.modifiers.find((modifier) => modifier.tag === "height")?.value : undefined)
    expect(heightOf(boxOf("Game ended"))).toBe(20)
    expect(heightOf(boxOf(formatGameDate(failed.endedAt)))).toBe(24)
  })

  it("takes the tap on the name over the whole middle of the ring, with the clear button under it for a host that takes no touch", () => {
    // Given
    const newMember = resultsWith({ membership: { member: true, justBecameMember: true, gamesToMembership: 0 }, prize: null })

    // When
    const card = resultsCard(newMember, undefined, false, true)
    const stage = card.tag === "Column" ? card.value.children[4]! : card

    // Then
    expect(stage.tag).toBe("Box")
    const [ring, middle] = stage.tag === "Box" ? stage.value.children : []
    expect(ring?.tag).toBe("Touch")
    expect(ring?.tag === "Touch" && ring.value.props.taps).toEqual([])
    expect(ring?.tag === "Touch" && ring.value.children[0].tag).toBe("Materials")
    expect(actions(ring!)).toEqual([])
    expect(strings(ring!)).toEqual([...cardCopy.MEMBER_NAME])
    expect(middle?.tag === "Touch" && middle.value.props.taps).toEqual([{ region: { x: 0, y: 0, width: 1000, height: 1000 }, action: ACTION_USERNAME }])
    const under = middle?.tag === "Touch" ? middle.value.children[0] : undefined
    expect(under && outerSize(under)).toEqual({ width: 128, height: 128 })
    expect(buttons(under!)).toMatchObject([{ text: expect.stringMatching(/^ +$/), clickAction: ACTION_USERNAME, variant: "text" }])
    expect(outerSize(stage).height).toBe(208)
  })

  it("sets the words of the ring in the 14 point body and gives it no tap while the name is finishing or set", () => {
    // Given
    const newMember = resultsWith({ membership: { member: true, justBecameMember: true, gamesToMembership: 0 }, prize: null })

    // When
    const stages = [resultsCard(newMember, undefined, false, true), resultsCard(newMember, undefined, false, false), resultsCard(newMember, undefined, true, true)].map(
      (card) => (card.tag === "Column" ? card.value.children[4]! : card),
    )

    // Then
    for (const stage of stages) expect(textStyles(stage)).toEqual(["body.medium.regular", "body.medium.regular"])
    expect(stages.slice(1).map((stage) => stage.tag)).toEqual(["Touch", "Touch"])
    expect(stages.slice(1).flatMap(actions)).toEqual([])
  })

  it("holds the colours of the ring as swatches at the start of the middle row of its stage, in the order the material reads them", () => {
    // Given
    const newMember = resultsWith({ membership: { member: true, justBecameMember: true, gamesToMembership: 0 }, prize: null })

    // When
    const card = resultsCard(newMember, undefined, false, false)
    const ring = card.tag === "Column" ? card.value.children[4]! : card
    const materials = ring.tag === "Touch" ? ring.value.children[0] : ring
    const stage = materials.tag === "Materials" ? materials.value.children[0] : materials

    // Then
    expect(stage.tag === "Box" && stage.value.props.contentAlignment).toBe("centerStart")
    const swatches = stage.tag === "Box" ? stage.value.children[1]! : stage
    expect(outerSize(swatches)).toEqual({ width: 6, height: 2 })
    const fills = swatches.tag === "Row" ? swatches.value.children.map((swatch) => (swatch.tag === "Column" ? swatch.value.modifiers : [])) : []
    expect(fills).toEqual(
      ["fg.primary", "fg.secondary", "fg.warning"].map((color) => [
        { tag: "width", value: 2 },
        { tag: "height", value: 2 },
        background(color as "fg.primary", 0),
      ]),
    )
  })

  it("puts the glass over the picture of an intro rule and of a daily dollar line, rounded as the well", () => {
    // Given
    const rule = INTRO.find((candidate) => candidate.image)!

    // When
    const intro = introRuleNode({ text: rule.text, image: rule.image! })
    const ticket = dailyDollarTree({ text: "You have a ticket", card: { kind: "ticket" } } as Parameters<typeof dailyDollarTree>[0])

    // Then
    expect(layersOf(intro)).toEqual([{ material: MATERIAL_IDS.glassWell, args: [{ tag: "float", value: 16 / 212 }] }])
    expect(layersOf(ticket)).toEqual([{ material: MATERIAL_IDS.glassWell, args: [{ tag: "float", value: 16 / 212 }] }])
  })

  describe("the slide to register", () => {
    const register = { kind: "register" as const, startAt: START, closesAt: START - 90 }
    const slideOptions = { materials: true, touch: true }
    const nodes = (node: RenderNode): RenderNode[] =>
      node.tag === "String" || node.tag === "Nil" ? [node] : [node, ...node.value.children.flatMap(nodes)]
    const slideOf = (node: RenderNode) => nodes(node).find((each) => each.tag === "Materials" && each.value.props.layers[0]?.material === MATERIAL_IDS.registerSlide)
    const slideArgs = (node: RenderNode) => {
      const slide = slideOf(node)
      return slide?.tag === "Materials" ? slide.value.props.layers[0]!.args : null
    }
    const touchOf = (node: RenderNode) => nodes(node).find((each) => each.tag === "Touch")
    const touchPropsOf = (node: RenderNode) => {
      const found = touchOf(node)
      return found?.tag === "Touch" ? found.value.props : null
    }

    it("draws the slide in the feed of a host that draws materials and takes the finger, which registers once the thumb is past nine tenths", () => {
      // When
      const drawn = gameCardNode(register, IDLE_UI, START - 600, slideOptions)

      // Then
      expect(touchPropsOf(drawn)).toEqual({
        taps: [],
        drag: "sideways",
        slides: [{ from: { x: 0, y: 0, width: 221, height: 1000 }, to: { x: 812, y: 0, width: 188, height: 1000 }, action: ACTION_REGISTER }],
      })
      expect(slideArgs(drawn)?.slice(0, 3)).toEqual([
        { tag: "float", value: 0 },
        { tag: "vec4", value: [1.125, 1.1, 84, 0.9] },
        { tag: "vec2", value: [0, 1] },
      ])
      expect(strings(drawn)).toEqual(["Slide to register", formatGameTime(START)])
      expect(strings(drawn)).not.toContain("I'll be there")
      expect(meshOf(drawn)).toBeNull()
    })

    it("says Registering over the date while the sign-up runs, and keeps the touch props of the slide so the host keeps its fired slide", () => {
      // When
      const early = gameCardNode(register, { busy: true, notice: null }, START - 600, slideOptions)

      // Then
      expect(touchPropsOf(early)).toEqual(touchPropsOf(gameCardNode(register, IDLE_UI, START - 600, slideOptions)))
      expect(slideArgs(early)?.slice(0, 3)).toEqual([
        { tag: "float", value: 1 },
        { tag: "vec4", value: [1.125, 1.125, 24, 0.9] },
        { tag: "vec2", value: [160, 1.1] },
      ])
      expect(strings(early)).toEqual(["Registering…", formatGameTime(START), formatGameTime(START)])
      expect(strings(early)).not.toContain("Slide to register")
    })

    it("sends the thumb back with the notice under it when the sign-up is refused, with a slide the host arms afresh", () => {
      // When
      const refused = gameCardNode(register, { busy: false, notice: { text: "The sign-up did not go through.", tone: "fg.error" } }, START - 600, slideOptions)

      // Then
      expect(slideArgs(refused)?.[0]).toEqual({ tag: "float", value: 3 })
      expect(touchPropsOf(refused)?.slides).toEqual([
        { from: { x: 0, y: 0, width: 221, height: 1000 }, to: { x: 813, y: 0, width: 187, height: 1000 }, action: ACTION_REGISTER },
      ])
      expect(strings(refused)).toContain("The sign-up did not go through.")
    })

    it("keeps I'll be there docked, without touch, and while a notice blocks the sign-up", () => {
      // When
      const docked = gameCardNode(register, IDLE_UI, START - 600, { ...slideOptions, docked: true })
      const noTouch = gameCardNode(register, IDLE_UI, START - 600, { materials: true })
      const blocked = gameCardNode(register, { busy: false, notice: { text: "Turn on notifications.", blocked: true, tone: "fg.error" } }, START - 600, slideOptions)

      // Then
      for (const drawn of [docked, noTouch, blocked]) {
        expect(slideOf(drawn)).toBeUndefined()
        expect(strings(drawn)).toContain("I'll be there")
      }
    })

    it("lands on See you soon over the start time in words with no gradient under it, as the design lands its slide", () => {
      // When
      const registered = gameCardNode({ kind: "registered", startAt: START }, IDLE_UI, START - 600, slideOptions)
      const docked = gameCardNode({ kind: "registered", startAt: START }, IDLE_UI, START - 600, { ...slideOptions, docked: true })

      // Then
      expect(meshOf(registered)).toBeNull()
      expect(slideArgs(registered)?.slice(0, 2)).toEqual([
        { tag: "float", value: 2 },
        { tag: "vec4", value: [1, 1.1, 16, 0.9] },
      ])
      expect(touchPropsOf(registered)).toEqual({ taps: [], drag: "sideways" })
      expect(strings(registered)).toEqual(["See you soon - the next game is at", formatSpokenTime(START, START - 600)])
      expect(meshOf(docked)).not.toBeNull()
    })
  })
})
