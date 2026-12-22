// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import { describe, expect, it, vi } from "vitest"
import { aheadBlock, gameSlot, payoff, type GameResults } from "./game-slot"
import { galleryLayout, gameCardNode, IDLE_UI, resultsCard } from "./game-card"
import { formatClock, formatGameDate, formatGameLeaf, isSameDay } from "./format"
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
import { standingIn } from "../testing/standing"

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

/** What the head and the leaf of the card of a game ahead say, in the order a player reads them. */
function ahead(startAt: number, nowSeconds: number, number?: number): string[] {
  const leaf = formatGameLeaf(startAt)
  const today = isSameDay(startAt, nowSeconds)
  return [
    "NEXT GAME",
    ...(number === undefined ? [] : [`#${number}`]),
    leaf.month.toUpperCase(),
    leaf.year,
    ...(today ? [`${leaf.weekday} ${leaf.day}`.toUpperCase(), "Today"] : [leaf.weekday.toUpperCase(), leaf.day]),
    "STARTS AT",
    leaf.time,
  ]
}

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
    const modifiersOf = (card: RenderNode) => (card.tag === "Column" ? card.value.modifiers : [])

    // When
    const cards = [base, newMember].map((results) => ({
      inFeed: gameCardNode({ kind: "results", results }, IDLE_UI, base.endedAt),
      docked: gameCardNode({ kind: "results", results }, IDLE_UI, base.endedAt, { docked: true }),
    }))

    // Then
    for (const { inFeed, docked } of cards) {
      expect(modifiersOf(inFeed)).toEqual([fill, { tag: "padding", value: [0, 0, 24, 0] }])
      expect(modifiersOf(docked)).toEqual([fill])
    }
  })

  it("leads with the verdict in the grey box, and a non-member who did not pass reads the lines of the missed card", () => {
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
    expect(strings(passedCard).slice(0, 3)).toEqual(["Game succeeded.", expect.any(String), "2 more games to become a Polkadot Member."])
    expect(styleOf(passedCard, "Game succeeded.")).toBe("body.medium.regular")
    expect(styleOf(passedCard, "2 more games to become a Polkadot Member.")).toBe("body.medium.regular")
    expect(strings(failedCard)).toEqual(["Game ended", expect.any(String), "You played but didn't pass.", "Play 2 more games to get your Membership."])
  })

  it("draws the verdict of a passed non-member in the grey box of the missed card, the step under it in grey, the boxes 4 apart, and the card 24 off the bottom", () => {
    // Given
    const verdictBox = column(
      [
        column(
          [
            text("Game succeeded.", { style: "body.medium.regular", color: "fg.primary" }),
            spacer(2),
            text(formatGameDate(base.endedAt), { style: "title.medium.regular", color: "fg.primary" }),
          ],
          [],
          { horizontalAlignment: "center" },
        ),
      ],
      [fill, pad(20), background("bg.surface.container", 24)],
      { horizontalAlignment: "center" },
    )
    const step = text("2 more games to become a Polkadot Member.", { style: "body.medium.regular", color: "fg.secondary" })
    const withoutDraw = resultsWith({ prize: null })
    const withWin = resultsWith({ prize: prize({ phase: "drawn", won: true, claimable: true }) })
    const childrenOf = (node: RenderNode): RenderNode[] => (node.tag === "String" || node.tag === "Nil" ? [] : node.value.children)

    // When
    const card = resultsCard(base)
    const drawn = childrenOf(card)
    const undrawn = childrenOf(resultsCard(withoutDraw))
    const won = childrenOf(resultsCard(withWin))

    // Then
    expect(drawn).toEqual([verdictBox, spacer(4), step, spacer(8), expect.anything()])
    expect(strings(drawn[4]!)[0]).toBe("You've earned 2 collectibles.")
    expect(undrawn).toEqual([verdictBox, spacer(4), step, spacer(8), expect.anything()])
    expect(strings(undrawn[4]!)[0]).toBe("You've earned 2 collectibles.")
    expect(won.slice(5, 6)).toEqual([spacer(4)])
    expect(strings(won[6]!)).toEqual(["Prize draw", "$200", "You won the prize"])
    expect(won).toHaveLength(7)
    expect(card).toMatchObject({
      tag: "Column",
      value: { modifiers: [fill, { tag: "padding", value: [0, 0, 24, 0] }], props: { horizontalAlignment: "center", verticalArrangement: "spaceBetween" } },
    })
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
    expect(strings(renewedCard).slice(0, 3)).toEqual(["Game succeeded.", expect.any(String), "You got Membership!"])
    expect(strings(renewedCard).slice(3, 4)).toEqual(["You've earned 2 collectibles."])
    expect(strings(failedCard)).toEqual(["Game ended", expect.any(String), "This one got away.", "Your next chance awaits."])
    expect(newMemberText).toContain("Game succeeded. | You got Membership! | [Set up your member name] | You're a Polkadot Member!")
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
    expect(strings(named)).not.toContain(`[${cardCopy.MEMBER_NAME}]`)
    expect(strings(named)).toContain(cardCopy.NAME_UPGRADED)
    expect(actions(unnamed)).toContain(ACTION_USERNAME)
    expect(strings(unnamed)).not.toContain(cardCopy.NAME_UPGRADED)
    expect(strings(unnamed)).not.toContain(cardCopy.NAME_PENDING)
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
      expect(strings(card)).toContain(cardCopy.NAME_PENDING)
    }
  })

  it("puts the collectibles of a new member in a box under the status line, opening the stash, with the count when the card has it", () => {
    // Given
    const newMember = { member: true, justBecameMember: true, gamesToMembership: 0 }
    const counted = resultsWith({ membership: newMember, prize: null })
    const uncounted = resultsWith({ membership: newMember, prize: null, collectables: null })

    // When
    const countedCard = ready(counted)
    const countedText = read(counted)
    const uncountedText = read(uncounted)

    // Then
    expect(countedCard.tag === "Column" ? countedCard.value.children : []).toHaveLength(5)
    expect(countedText).toContain("You're a Polkadot Member! | You've earned 2 collectibles. | Takahe | Blanket Octopus | [Open Collectibles]")
    expect(uncountedText).toContain("You've earned collectibles. | [Open Collectibles]")
    expect(actions(countedCard)).toEqual(["jollity.username", "jollity.stash"])
  })

  it("puts the won ticket of a new member under the collectibles", () => {
    // Given
    const newMember = { member: true, justBecameMember: true, gamesToMembership: 0 }
    const withWin = resultsWith({ membership: newMember, prize: prize({ phase: "drawn", won: true }), seen: seen(true, true) })

    // When
    const card = ready(withWin)

    // Then
    expect(strings(card).slice(-4)).toEqual(["[Open Collectibles]", "Prize draw", "$200", "You won the prize"])
    expect(actions(card)).toEqual(["jollity.username", "jollity.stash"])
  })

  it("puts the won ticket of a standing member under the collectibles", () => {
    // Given
    const standing = { member: true, justBecameMember: false, gamesToMembership: 0 }
    const withWin = resultsWith({ membership: standing, prize: prize({ phase: "drawn", won: true }), seen: seen(true, true) })

    // When
    const card = resultsCard(withWin)

    // Then
    expect(strings(card).slice(-4)).toEqual(["[Open Collectibles]", "Prize draw", "$200", "You won the prize"])
    expect(actions(card)).toEqual([ACTION_STASH])
  })

  it("says No rewards for this game in that box when the game earned no collectibles, with nothing to open", () => {
    // Given
    const newMember = { member: true, justBecameMember: true, gamesToMembership: 0 }
    const empty = resultsWith({ membership: newMember, prize: null, collectables: null, earned: 0 })

    // When
    const text = read(empty)

    // Then
    expect(text).toContain("You're a Polkadot Member! | No rewards for this game")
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

  it("shows every collectible as a tile, its picture over its name, under the count and over Open Collectibles", () => {
    // Given
    const played = base

    // When
    const card = resultsCard(played)

    // Then
    expect(read(played)).toContain("You've earned 2 collectibles. | Takahe | Blanket Octopus | [Open Collectibles]")
    expect(images(card).map((node) => node.value.props.source).filter((source) => source.tag === "bulletin")).toEqual([
      { tag: "bulletin", value: "bafk-takahe" },
      { tag: "bulletin", value: "bafk-octopus" },
    ])
    expect(actions(card)).toContain(ACTION_STASH)
  })

  it.each([
    [1, [1], [true]],
    [2, [2], [true]],
    [3, [3], [false]],
    [4, [2, 2], [true, true]],
    [5, [3, 2], [false, true]],
    [6, [3, 3], [false, false]],
    [7, [3, 2, 2], [false, true, true]],
    [8, [3, 3, 2], [false, false, true]],
    [9, [3, 3, 3], [false, false, false]],
    [10, [3, 3, 2, 2], [false, false, true, true]],
  ])("lays %i collectibles out in rows of %j, never ending on a lone tile after three", (count, sizes, large) => {
    // When
    const rows = galleryLayout(count)

    // Then
    expect(rows.map((row) => row.count)).toEqual(sizes)
    expect(rows.map((row) => row.large)).toEqual(large)
  })

  it("draws every row the same width, so the tiles line up whatever the row holds", () => {
    // Given
    const five = resultsWith({ collectables: Array.from({ length: 5 }, (_, i) => ({ name: `Piece ${i}`, rarity: "common" as const })) })
    const widthOf = (node: RenderNode): number =>
      node.tag === "String" || node.tag === "Nil"
        ? 0
        : (node.value.modifiers.find((modifier) => modifier.tag === "width")?.value as number | undefined) ?? 0
    const rowsOf = (node: RenderNode): Extract<RenderNode, { tag: "Row" }>[] => {
      if (node.tag === "String" || node.tag === "Nil") return []
      const own = node.tag === "Row" && node.value.modifiers.some((modifier) => modifier.tag === "width") ? [node] : []
      return [...own, ...node.value.children.flatMap(rowsOf)]
    }

    // When
    const rows = rowsOf(resultsCard(five))
    const widths = rows.map((row) => row.value.children.reduce((sum, child) => sum + outerSize(child).width, 0))
    const tiles = rows.flatMap((row) => row.value.children.filter((child) => child.tag === "Column"))

    // Then
    expect(widths).toEqual([304, 304])
    expect(rows.map(widthOf)).toEqual([304, 304])
    expect(tiles.map((tile) => widthOf(tile) < outerSize(tile).width)).toEqual([true, true, true, true, true])
  })

  it("centres a lone collectible in its row and spreads the tiles of a fuller one", () => {
    // Given
    const one = resultsWith({ collectables: [{ name: "Takahe", rarity: "common" }] })
    const two = base
    const rowsOf = (node: RenderNode): Extract<RenderNode, { tag: "Row" }>[] => {
      if (node.tag === "String" || node.tag === "Nil") return []
      const own = node.tag === "Row" && node.value.modifiers.some((modifier) => modifier.tag === "width") ? [node] : []
      return [...own, ...node.value.children.flatMap(rowsOf)]
    }

    // When
    const lone = rowsOf(resultsCard(one)).map((row) => row.value.props.horizontalArrangement)
    const pair = rowsOf(resultsCard(two)).map((row) => row.value.props.horizontalArrangement)

    // Then
    expect(lone).toEqual(["center"])
    expect(pair).toEqual(["spaceBetween"])
  })

  it("names a rare collectible in amber and a common one in grey", () => {
    // Given
    const card = resultsCard(base)
    const colourOf = (name: string): string | undefined => {
      const find = (node: RenderNode): string | undefined => {
        if (node.tag === "String" || node.tag === "Nil") return undefined
        if (node.tag === "Text" && strings(node)[0] === name) return node.value.props.color
        return node.value.children.map(find).find((found) => found !== undefined)
      }
      return find(card)
    }

    // When
    const common = colourOf("Takahe")
    const rare = colourOf("Blanket Octopus")

    // Then
    expect(common).toBe("fg.secondary")
    expect(rare).toBe("fg.warning")
  })

  it("lays the amber glow and the star of the design over a rare tile, and nothing over a common one", () => {
    // Given
    const card = resultsCard(base)
    const tiles: RenderNode[] = []
    const collect = (node: RenderNode) => {
      if (node.tag === "String" || node.tag === "Nil") return
      const isTile = [142, 196].includes(outerSize(node).height)
      if (isTile && (node.tag === "Box" || node.tag === "Column")) return void tiles.push(node)
      node.value.children.forEach(collect)
    }
    collect(card)

    // When
    const pictures = tiles.map((tile) => images(tile).map((node) => node.value.props.source.value))
    const rare = tiles.find((tile) => tile.tag === "Box")
    const rareLayers = rare && rare.tag === "Box" ? rare.value.children : []

    // Then
    expect(tiles.map((tile) => tile.tag)).toEqual(["Column", "Box"])
    expect(rareLayers.map(outerSize)).toEqual([{ width: 148, height: 196 }, { width: 148, height: 196 }, { width: 148, height: 196 }])
    expect(pictures).toEqual([["bafk-takahe"], ["chat-card/rare-glow-large.png", "bafk-octopus", "chat-card/rare-badge.png"]])
  })

  it("draws a tile without its picture when the art could not be read, and the count before any tile is read", () => {
    // Given
    const unpictured = resultsWith({ collectables: [{ name: "Takahe", rarity: "common" }] })
    const uncounted = resultsWith({ collectables: null, earned: 3 })

    // When
    const unpicturedCard = resultsCard(unpictured)
    const uncountedText = read(uncounted)

    // Then
    expect(images(unpicturedCard)).toEqual([])
    expect(strings(unpicturedCard)).toContain("Takahe")
    expect(uncountedText).toContain("You've earned 3 collectibles. | [Open Collectibles]")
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

  it("has Open Collectibles as the only button, whatever the draw is up to", () => {
    // Given
    const unopened = base
    const unopenedWithWin = resultsWith({ prize: prize({ phase: "drawn", won: true, claimable: true }) })
    const unwatchedDraw = resultsWith({ prize: prize({ phase: "drawn" }), seen: seen(true, false) })
    const unclaimedWin = resultsWith({ prize: prize({ phase: "drawn", won: true, claimable: true }), seen: seen(true, true) })

    // When
    const cards = [unopened, unopenedWithWin, unwatchedDraw, unclaimedWin].map((results) => resultsCard(results))

    // Then
    for (const card of cards) expect(actions(card)).toEqual([ACTION_STASH])
  })

  it("has no Claim button for a win the chain would pay, and says when the claim is under way", () => {
    // Given
    const unclaimedWin = resultsWith({ prize: prize({ phase: "drawn", won: true, claimable: true }), seen: seen(true, true) })

    // When
    const waiting = resultsCard(unclaimedWin, { busy: false, failure: null })
    const claiming = resultsCard(unclaimedWin, { busy: true, failure: null })

    // Then
    expect(actions(waiting)).toEqual([ACTION_STASH])
    expect(strings(waiting).at(-1)).toBe(cardCopy.YOU_WON)
    expect(actions(claiming)).toEqual([ACTION_STASH])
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
    expect(actions(card)).toEqual([ACTION_STASH])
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
    for (const card of [cancelled, refused, failed]) expect(actions(card)).toEqual([ACTION_STASH])
  })

  it("keeps only Open Collectibles once the draw is done", () => {
    // Given
    const settled = resultsWith({ seen: seen(true, true), prize: prize({ phase: "drawn" }) })

    // When
    const card = resultsCard(settled)

    // Then
    expect(strings(card).filter((text) => text.startsWith("["))).toEqual(["[Open Collectibles]"])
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

describe("the number and the players of a game ahead work", () => {
  const START = 2_000_000
  const scheduled = { game: { id: "7", status: "scheduled" as const, startAt: START }, results: null, window: { opensAt: START - 3600, closesAt: START - 90 } }

  it("carries the number and the count to every face of a game ahead", () => {
    // Given
    const faces = [
      gameSlot({ ...scheduled, registered: false, nowSeconds: START - 7200, number: 487, players: 0 }),
      gameSlot({ ...scheduled, registered: false, nowSeconds: START - 600, number: 487, players: 3 }),
      gameSlot({ ...scheduled, registered: true, nowSeconds: START - 600, number: 487, players: 558 }),
      gameSlot({ ...scheduled, registered: true, nowSeconds: START - 60, number: 487, players: 558 }),
      gameSlot({ ...scheduled, registered: false, nowSeconds: START - 60, number: 487, players: 558 }),
    ]

    // When
    const carried = faces.map((slot) => ({ kind: slot.kind, number: "number" in slot ? slot.number : null, players: "players" in slot ? slot.players : null }))

    // Then
    expect(carried).toEqual([
      { kind: "next", number: 487, players: 0 },
      { kind: "register", number: 487, players: 3 },
      { kind: "registered", number: 487, players: 558 },
      { kind: "starting", number: 487, players: 558 },
      { kind: "closed", number: 487, players: 558 },
    ])
  })

  it("numbers the game after one plus the one whose sign-up closed, with no count yet", () => {
    // Given
    const input = { ...scheduled, registered: false, nowSeconds: START - 60, number: 487, players: 558, nextGameAt: START + 86_400 }

    // When
    const slot = gameSlot(input)

    // Then
    expect(slot).toEqual({ kind: "closed", startAt: START, nextStartAt: START + 86_400, number: 488 })
  })

  it("says no number and no count while neither is known", () => {
    // Given
    const input = { ...scheduled, registered: true, nowSeconds: START - 600 }

    // When
    const slot = gameSlot(input)

    // Then
    expect(slot).toEqual({ kind: "registered", startAt: START })
  })

  it("leaves both off the faces of a game that is over", () => {
    // Given
    const reporting = gameSlot({ game: { id: "7", status: "reporting", startAt: START }, registered: true, results: null, nowSeconds: START + 600, number: 487, players: 558 })

    // When
    const keys = Object.keys(reporting)

    // Then
    expect(keys).not.toContain("number")
    expect(keys).not.toContain("players")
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
    const box = nodes(card(register)).find((node) => node.tag === "Box" && node.value.children.some((child) => child.tag === "Button"))!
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

  it("lays out NEXT GAME and its number, the leaf, the foot and the button, in that order", () => {
    // Given
    const register = { kind: "register" as const, startAt: START, closesAt: START - 90, number: 487, players: 558 }
    const now = START - 2 * 86_400

    // When
    const drawn = gameCardNode(register, IDLE_UI, now)

    // Then
    expect(strings(drawn)).toEqual([...ahead(START, now, 487), "558", "going", "I'll be there"])
    expect(propsOf(drawn, "NEXT GAME")).toEqual({ style: "body.small.regular", color: "fg.secondary" })
    expect(propsOf(drawn, "#487")).toEqual({ style: "body.small.regular", color: "fg.tertiary" })
    expect(drawn.tag === "Column" && drawn.value.modifiers).toEqual([fill, pad(16), background("bg.surface.container", 24)])
    expect(drawn.tag === "Column" && drawn.value.props.verticalArrangement).toBe("spaceBetween")
  })

  it("draws the band of the leaf in the inverted colours of the theme, and the two halves on one line in the large size", () => {
    // Given
    const registered = { kind: "registered" as const, startAt: START }
    const now = START - 2 * 86_400
    const leaf = formatGameLeaf(START)

    // When
    const drawn = gameCardNode(registered, IDLE_UI, now)
    const day = rowDrawing(drawn, leaf.day)!

    // Then
    expect(propsOf(drawn, leaf.month.toUpperCase())).toEqual({ style: "body.small.regular", color: "bg.surface.main" })
    expect(propsOf(drawn, leaf.year)).toEqual({ style: "body.small.regular", color: "bg.surface.main" })
    expect(JSON.stringify(drawn)).toContain(JSON.stringify(background("fg.primary", 12)))
    expect(JSON.stringify(drawn)).not.toContain(JSON.stringify(background("fg.warning", 12)))
    expect(propsOf(drawn, leaf.weekday.toUpperCase())).toEqual({ style: "body.small.regular", color: "fg.secondary" })
    expect(propsOf(drawn, "STARTS AT")).toEqual({ style: "body.small.regular", color: "fg.secondary" })
    expect(propsOf(drawn, leaf.day)).toEqual({ style: "headline.large", color: "fg.primary" })
    expect(propsOf(drawn, leaf.time)).toEqual({ style: "headline.large", color: "fg.primary" })
    expect(strings(day)).toEqual([leaf.weekday.toUpperCase(), leaf.day, "STARTS AT", leaf.time])
  })

  it("says Today in the leaf on the day of the game, under the weekday and the day, and the weekday over the day before it", () => {
    // Given
    const registered = { kind: "registered" as const, startAt: START }
    const leaf = formatGameLeaf(START)

    // When
    const daysAhead = gameCardNode(registered, IDLE_UI, START - 2 * 86_400)
    const onTheDay = gameCardNode(registered, IDLE_UI, START - 200)
    const live = gameCardNode({ kind: "starting", startAt: START }, IDLE_UI, START + 30)

    // Then
    expect(strings(daysAhead)).toEqual(expect.arrayContaining([leaf.weekday.toUpperCase(), leaf.day]))
    expect(strings(daysAhead)).not.toContain("Today")
    for (const face of [onTheDay, live]) {
      expect(strings(face)).toEqual(expect.arrayContaining([`${leaf.weekday} ${leaf.day}`.toUpperCase(), "Today", "STARTS AT", leaf.time]))
      expect(propsOf(face, "Today")).toEqual({ style: "headline.large", color: "fg.primary" })
    }
    expect(strings(onTheDay)).toContain("You're going")
  })

  it("shows the number of the game at the right of NEXT GAME, and keeps its place while it is unknown", () => {
    // Given
    const next = { kind: "next" as const, startAt: START, opensAt: START - 3600 }
    const head = (node: RenderNode) => rowDrawing(node, "NEXT GAME")!

    // When
    const known = card({ ...next, number: 487 })
    const unknown = card(next)

    // Then
    expect(strings(head(known))).toEqual(["NEXT GAME", "#487"])
    expect(strings(head(unknown))).toEqual(["NEXT GAME"])
    for (const face of [known, unknown]) {
      const place = head(face).value.children.at(-1)!
      expect(place.tag === "Column" && place.value.modifiers).toEqual([width(80)])
      expect(place.tag === "Column" && place.value.props.horizontalAlignment).toBe("end")
    }
  })

  it.each<[string, number, boolean, string]>([
    ["one player", 1, false, "1"],
    ["the sign-ups so far", 558, false, "558"],
    ["thousands", 12_480, false, "12,480"],
    ["the players of a game that is on", 558, true, "558"],
  ])("counts %s at the left of the foot, as going before the game and playing while it is on", (_case, players, live, written) => {
    // Given
    const slot = live ? { kind: "starting" as const, startAt: START, players } : { kind: "registered" as const, startAt: START, players }

    // When
    const drawn = gameCardNode(slot, IDLE_UI, live ? START + 30 : START - 2 * 86_400)
    const count = rowDrawing(drawn, written)!

    // Then
    expect(strings(count)).toEqual([written, live ? "playing" : "going"])
    expect(propsOf(count, written)).toEqual({ style: "body.medium.regular", color: "fg.primary" })
    expect(propsOf(count, live ? "playing" : "going")).toEqual({ style: "body.medium.regular", color: "fg.secondary" })
  })

  it("counts the players of a game that is on as playing for a player who sits it out too", () => {
    // Given
    const starting = { kind: "starting" as const, startAt: START, players: 558 }
    const skipping = { ...IDLE_UI, participation: { state: "skipping-held" as const } }

    // When
    const before = gameCardNode(starting, skipping, START - 120)
    const on = gameCardNode(starting, skipping, START + 30)

    // Then
    expect(strings(rowDrawing(before, "558")!)).toEqual(["558", "going"])
    expect(strings(rowDrawing(on, "558")!)).toEqual(["558", "playing"])
  })

  it("keeps the foot one height and each side one width whether the count is known or not, so nothing moves when it arrives", () => {
    // Given
    const registered = { kind: "registered" as const, startAt: START }
    const now = START - 2 * 86_400
    const rows = (node: RenderNode): Extract<RenderNode, { tag: "Row" }>[] =>
      node.tag === "String" || node.tag === "Nil" ? [] : [...(node.tag === "Row" ? [node] : []), ...node.value.children.flatMap(rows)]
    const footRow = (node: RenderNode) => rows(node).find((row) => strings(row).includes("You're going") && row.value.children.length === 5)!
    const foot = (node: RenderNode) => footRow(node).value.modifiers
    const sides = (node: RenderNode) => footRow(node).value.children.map((child) => (child.tag === "Column" || child.tag === "Spacer" ? child.value.modifiers : []))

    // When
    const without = gameCardNode(registered, IDLE_UI, now)
    const withCount = gameCardNode({ ...registered, players: 12_480 }, IDLE_UI, now)

    // Then
    expect(strings(without)).not.toContain("going")
    expect(foot(without)).toEqual([fill, height(24)])
    expect(foot(withCount)).toEqual(foot(without))
    expect(sides(withCount)).toEqual(sides(without))
    expect(sides(without)).toEqual([[width(14)], [width(116)], [], [width(150)], [width(14)]])
    // the players at the left, where the player stands at the right edge, count or no count
    for (const face of [without, withCount]) {
      const [, players, , standing] = footRow(face).value.children
      expect(players!.tag === "Column" && players!.value.props.horizontalAlignment).toBe("start")
      expect(standing!.tag === "Column" && standing!.value.props.horizontalAlignment).toBe("end")
      expect(strings(standing!)).toEqual(["You're going"])
    }
  })

  it.each<[string, Parameters<typeof gameCardNode>[0], number, string, RenderNode]>([
    ["going", { kind: "registered", startAt: START }, START - 2 * 86_400, "You're going", column([spacer(8)], [width(8), height(8), background("fg.primary", 4)])],
    ["live", { kind: "starting", startAt: START }, START + 30, "Live now", column([spacer(8)], [width(8), height(8), background("fg.error", 4)])],
  ])("puts a bare mark the size of the Live dot before %s, with no disc behind it", (_case, slot, now, line, inner) => {
    // Given
    const drawn = gameCardNode(slot, IDLE_UI, now)

    // When
    const status = rowDrawing(drawn, line)!
    const [mark, gap, words] = status.value.children

    // Then
    expect(mark).toEqual(column([inner], [width(11)], { horizontalAlignment: "center" }))
    expect(gap).toMatchObject({ tag: "Spacer", value: { modifiers: [width(7)] } })
    expect(propsOf(words!, line)).toEqual({ style: "body.medium.regular", color: "fg.primary" })
  })

  it("shows only the game, with no button, nothing to tap and nothing at the right of the foot, until registration opens", () => {
    // Given
    const next = { kind: "next" as const, startAt: START, opensAt: START - 3600 }

    // When
    const nextCard = card(next)

    // Then
    expect(strings(nextCard)).toEqual(ahead(START, START - 200))
    expect(actions(nextCard)).toEqual([])
  })

  it("draws no circles of the games to membership on the faces of a game ahead, and keeps them where registration closed", () => {
    // Given
    const progress = { gamesToMembership: 3 }
    const faces: Parameters<typeof gameCardNode>[0][] = [
      { kind: "next", startAt: START, opensAt: START - 3600, ...progress },
      { kind: "register", startAt: START, closesAt: START - 90, ...progress },
      { kind: "registered", startAt: START, ...progress },
      { kind: "starting", startAt: START, ...progress },
      { kind: "closed", startAt: START, nextStartAt: START + 86_400, ...progress },
    ]
    const closed = card({ kind: "closed", startAt: START, ...progress })

    // When
    const drawn = faces.map((slot) => JSON.stringify(card(slot)))

    // Then
    for (const json of drawn) {
      expect(json).not.toContain('"tag":"padding","value":[2,2,2,2]')
      expect(json).not.toContain("to Membership")
    }
    expect(JSON.stringify(closed).split('"tag":"padding","value":[2,2,2,2]').length - 1).toBe(3)
    expect(strings(closed)).toEqual(["3 games to Membership", "Next game", "Not scheduled yet"])
  })

  it("draws the pill across the card edge to edge, and lays the clear button over all of it, on every face that has one", () => {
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
      { pills: [], taps: [] },
      { pills: [pill], taps: [tap] },
      { pills: [], taps: [] },
      { pills: [pill], taps: [tap] },
    ])
  })

  it("keeps the label of the pill in the middle of the card", () => {
    // Given
    const register = { kind: "register" as const, startAt: START, closesAt: START - 90 }
    const boxes = (node: RenderNode): Extract<RenderNode, { tag: "Box" }>[] =>
      node.tag === "String" || node.tag === "Nil" ? [] : [...(node.tag === "Box" ? [node] : []), ...node.value.children.flatMap(boxes)]
    const centredColumns = (node: RenderNode): boolean =>
      node.tag !== "String" && node.tag !== "Nil" && (node.tag !== "Column" || node.value.props.horizontalAlignment === "center")

    // When
    const pillBoxes = boxes(card(register)).filter((box) => box.value.children.some((child) => child.tag === "Button"))
    const drawn = pillBoxes.map((box) => ({ alignment: box.value.props.contentAlignment, fills: box.value.modifiers.some((modifier) => modifier.tag === "fillWidth"), centred: box.value.children.every(centredColumns) }))

    // Then
    expect(drawn).toEqual([{ alignment: "center", fills: true, centred: true }])
  })

  it("tells a registered player they are going, with no countdown and no button, the same a second later", () => {
    // Given
    const registered = { kind: "registered" as const, startAt: START }
    const twoDaysOut = START - 2 * 86_400

    // When
    const hourOut = gameCardNode(registered, IDLE_UI, START - 3660)
    const aSecondLater = gameCardNode(registered, IDLE_UI, START - 3659)
    const daysAhead = gameCardNode(registered, IDLE_UI, twoDaysOut)

    // Then
    expect(strings(hourOut)).toEqual([...ahead(START, START - 3660), "You're going"])
    expect(strings(daysAhead)).toEqual([...ahead(START, twoDaysOut), "You're going"])
    expect(aSecondLater).toEqual(hourOut)
    expect(actions(hourOut)).toEqual([])
    expect(images(hourOut)).toEqual([])
  })

  it("counts nothing down in the last minutes: the face before the join is the face of the day, then the game is live", () => {
    // Given
    const starting = { kind: "starting" as const, startAt: START }
    const registered = { kind: "registered" as const, startAt: START }
    const countdown = /\d+:\d\d$/

    // When
    const lastFive = gameCardNode(starting, IDLE_UI, START - 200)
    const lastMinute = gameCardNode(starting, IDLE_UI, START - 60 - 13)
    const earlier = gameCardNode(registered, IDLE_UI, START - 200)

    // Then
    for (const face of [lastFive, lastMinute]) {
      expect(strings(face)).toEqual(strings(earlier))
      expect(strings(face).filter((line) => countdown.test(line) && line !== formatGameLeaf(START).time)).toEqual([])
      expect(strings(face)).not.toContain("Left to join")
      expect(actions(face)).toEqual([])
      expect(images(face)).toEqual([])
    }
  })

  it("brings Live now and Start playing, in the amber of the game, in at the join", () => {
    // Given
    const starting = { kind: "starting" as const, startAt: START, players: 558 }

    // When
    const started = gameCardNode(starting, IDLE_UI, START - 60)

    // Then
    expect(strings(started)).toEqual([...ahead(START, START - 60), "558", "playing", "Live now", "Start playing"])
    expect(propsOf(started, "Start playing")).toEqual({ style: "title.medium.regular", color: "bg.surface.main" })
    expect(JSON.stringify(started)).toContain(JSON.stringify(background("fg.warning", 24)))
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

  it("draws the face of a player who is going at once while the sign-up runs, with no button and no picture", () => {
    // Given
    const register = { kind: "register" as const, startAt: START, closesAt: START - 300, gamesToMembership: 2 }

    // When
    const busy = gameCardNode(register, { busy: true, notice: null }, START - 1200)
    const inTheLastMinutes = gameCardNode(register, { busy: true, notice: null }, START - 200)

    // Then
    expect(strings(busy)).toEqual([...ahead(START, START - 1200), "You're going"])
    expect(strings(inTheLastMinutes)).toEqual([...ahead(START, START - 200), "You're going"])
    expect(buttons(busy)).toEqual([])
    expect(images(busy)).toEqual([])
  })

  it("keeps the registered face as the join window opens, with no countdown", () => {
    // Given
    const registeredPlayer = { game: { id: "7", status: "scheduled" as const, startAt: START }, registered: true, results: null }

    // When
    const beforeWindow = gameCardNode(gameSlot({ ...registeredPlayer, nowSeconds: START - 301 }), IDLE_UI, START - 301)
    const inWindow = gameCardNode(gameSlot({ ...registeredPlayer, nowSeconds: START - 300 }), IDLE_UI, START - 300)

    // Then
    expect(strings(beforeWindow)).toEqual([...ahead(START, START - 301), "You're going"])
    expect(strings(inWindow)).toEqual(strings(beforeWindow))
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

  it("keeps the game over I'll be there, live, with the notifications line under it", () => {
    // Given
    const register = { kind: "register" as const, startAt: START, closesAt: START - 90 }
    const notice = "Enable notifications to join game."
    const warningTexts = (node: RenderNode): string[] =>
      node.tag === "Text" ? (node.value.props.color === "fg.warning" ? strings(node) : []) : node.tag === "String" || node.tag === "Nil" ? [] : node.value.children.flatMap(warningTexts)

    // When
    const blocked = gameCardNode(register, { busy: false, notice: { text: notice, blocked: true, tone: "fg.error" } }, START - 200)

    // Then
    expect(strings(blocked)).toEqual([...ahead(START, START - 200), "I'll be there", notice])
    expect(warningTexts(blocked)).toEqual([])
    expect(propsOf(blocked, notice)).toEqual({ style: "body.small.regular", color: "fg.secondary" })
    expect(propsOf(blocked, "I'll be there")).toEqual({ style: "title.medium.regular", color: "bg.surface.main" })
    expect(actions(blocked)).toEqual([ACTION_REGISTER])
    expect(JSON.stringify(blocked)).toContain("chat-card/bell-off.png")
    expect(blocked.tag === "Column" && blocked.value.modifiers).toContainEqual(expect.objectContaining({ value: expect.objectContaining({ color: "bg.surface.container" }) }))
  })

  it("greys I'll be there out and turns it off under the notice of an unowned username", () => {
    // Given
    const register = { kind: "register" as const, startAt: START, closesAt: START - 90 }
    const notice = { text: cardCopy.NAME_UNOWNED, tone: "fg.error" as const, registerOff: true }

    // When
    const card = gameCardNode(register, { busy: false, notice }, START - 200)

    // Then
    expect(strings(card)).toEqual([...ahead(START, START - 200), "I'll be there", cardCopy.NAME_UNOWNED])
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
    expect(strings(card)).toEqual(["Next game", "Not scheduled yet", line])
  })

  it("shows the game after, with its number and nothing to tap, where sign-up has closed", () => {
    // Given
    const nextStartAt = START + 86_400
    const closed = { kind: "closed" as const, startAt: START, nextStartAt, gamesToMembership: 3, number: 488 }

    // When
    const card = gameCardNode(closed, IDLE_UI, START - 60)

    // Then
    expect(strings(card)).toEqual(ahead(nextStartAt, START - 60, 488))
    expect(actions(card)).toEqual([])
  })

  it("keeps the game over a plain failure notice, which does not block", () => {
    // Given
    const register = { kind: "register" as const, startAt: START, closesAt: START - 90 }

    // When
    const failed = gameCardNode(register, { busy: false, notice: { text: "Couldn't sign you up.", tone: "fg.error" } }, START - 200)

    // Then
    expect(strings(failed)).toEqual([...ahead(START, START - 200), "I'll be there", "Couldn't sign you up."])
  })

  it("adds the camera line under the notifications line of a blocked sign-up when the camera is off", () => {
    // Given
    const register = { kind: "register" as const, startAt: START, closesAt: START - 90 }
    const notice = { text: "Enable notifications to join game.", blocked: true as const, tone: "fg.error" as const }

    // When
    const blocked = gameCardNode(register, { busy: false, notice, camera: "off" }, START - 200)

    // Then
    expect(strings(blocked)).toEqual([
      ...ahead(START, START - 200),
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
    expect(strings(off)).toEqual([...ahead(START, START - 1200), "You're going", "Camera is off. Turn it on to play.", "Turn on"])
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
    expect(strings(idle)).toEqual([...ahead(START, START - 200), "I'll be there"])
    expect(strings(failed)).toEqual([...ahead(START, START - 200), "I'll be there", "Couldn't sign you up."])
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

  it("tells a player whose report landed that they played but did not pass", () => {
    // Given
    const finished = { id: "7", status: "finished" as const, startAt: 2_000_000 }
    const reported = gameSlot({ game: finished, registered: true, results: null, nowSeconds: 2_000_900, gamesToMembership: 2, reported: true })
    const unreported = gameSlot({ game: finished, registered: true, results: null, nowSeconds: 2_000_900, gamesToMembership: 2 })
    const reportedMember = gameSlot({ game: finished, registered: true, results: null, nowSeconds: 2_000_900, member: true, standing: standingIn("member"), reported: true })
    const reportedSuspended = gameSlot({ game: finished, registered: true, results: null, nowSeconds: 2_000_900, member: true, standing: standingIn("suspended, needs games"), reported: true })

    // When
    const reportedText = strings(gameCardNode(reported, IDLE_UI, 2_000_900))
    const unreportedText = strings(gameCardNode(unreported, IDLE_UI, 2_000_900))
    const memberText = strings(gameCardNode(reportedMember, IDLE_UI, 2_000_900))
    const suspendedText = strings(gameCardNode(reportedSuspended, IDLE_UI, 2_000_900))

    // Then
    expect(reported).toMatchObject({ kind: "missed", reason: "not-passed" })
    expect(reportedText.slice(2)).toEqual(["You played but didn't pass.", "Play 2 more games to get your Membership."])
    expect(unreportedText.slice(2)).toEqual(["You missed the game or didn't pass.", "Play 2 more games to get your Membership."])
    expect(memberText.slice(2)).toEqual(["You played but didn't pass."])
    expect(suspendedText.slice(2)).toEqual(["You played but didn't pass.", "Your Membership is suspended."])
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

  it("says it waits for the votes, ticks a circle for each tenth that is in, and counts to the end of voting", () => {
    // Given
    const endedAt = 2_000_150
    const pending = { kind: "pending" as const, endedAt, resultsAt: endedAt + 754, gamesToMembership: 2 }

    // When
    const card = gameCardNode({ ...pending, votes: { received: 3, most: 10 } }, IDLE_UI, endedAt + 4)
    const none = gameCardNode({ ...pending, votes: { received: 0, most: 0 } }, IDLE_UI, endedAt + 4)
    const all = gameCardNode({ ...pending, votes: { received: 12, most: 10 } }, IDLE_UI, endedAt + 4)
    const share = gameCardNode({ ...pending, votes: { received: 5, most: 8 } }, IDLE_UI, endedAt + 4)

    // Then
    expect(strings(card)).toEqual(["We are still waiting for the votes on you.", "Voting ends in 12:30"])
    expect(propsOf(card, "We are still waiting for the votes on you.")).toEqual({ style: "body.large.regular", color: "fg.primary" })
    expect(propsOf(card, "Voting ends in 12:30")).toEqual({ style: "body.large.regular", color: "fg.secondary" })
    expect([ticks(card).length, ticks(none).length, ticks(all).length, ticks(share).length]).toEqual([3, 0, 10, 6])
    expect([votes(card), votes(none), votes(all), votes(share)]).toEqual([10, 10, 10, 10])
    expect(ticks(card).map(outerSize)).toEqual(Array(3).fill({ width: 16, height: 16 }))
    expect(actions(card)).toEqual([])
    expect(JSON.stringify(card)).not.toContain("to Membership")
  })

  it("drops the countdown once voting has closed or the chain gives no time, and the circles while the votes are unread", () => {
    // Given
    const endedAt = 2_000_150
    const closed = { kind: "pending" as const, endedAt, resultsAt: endedAt + 600, votes: { received: 5, most: 10 } }
    const untimed = { kind: "pending" as const, endedAt }

    // When
    const afterClosing = gameCardNode(closed, IDLE_UI, endedAt + 600)
    const withoutTime = gameCardNode(untimed, IDLE_UI, endedAt + 60)

    // Then
    expect(strings(afterClosing)).toEqual(["We are still waiting for the votes on you."])
    expect(ticks(afterClosing)).toHaveLength(5)
    expect(strings(withoutTime)).toEqual(["We are still waiting for the votes on you."])
    expect(votes(withoutTime)).toBe(0)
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

  it("tells a non-member in the feed only that they missed the game, says nothing under the docked card, and warns only a member whose next miss suspends", () => {
    // Given
    const input = { game: finished, registered: false, results: null, nowSeconds: 2_000_900 }
    const newcomer = gameSlot({ ...input, gamesToMembership: 2 })
    const unread = gameSlot({ ...input, member: true })
    const inGrace = gameSlot({ ...input, member: true, standing: standingIn("member") })
    const lastChance = gameSlot({ ...input, member: true, standing: standingIn("member, at risk") })
    const suspended = gameSlot({ ...input, member: true, standing: standingIn("suspended, needs games") })
    const lines = (slot: ReturnType<typeof gameSlot>) => strings(gameCardNode(slot, IDLE_UI, 2_000_900)).slice(2)

    // When
    const newcomerText = strings(gameCardNode(newcomer, IDLE_UI, 2_000_900))

    // Then
    expect(newcomerText).toEqual(["Game ended", expect.any(String), "You missed the game."])
    expect(strings(gameCardNode(newcomer, IDLE_UI, 2_000_900, { docked: true }))).toEqual(["Game ended", expect.any(String)])
    expect(lines(unread)).toEqual(["You missed the game."])
    expect(lines(inGrace)).toEqual(["You missed the game."])
    expect(lines(lastChance)).toEqual(["You missed the game.", "Miss the next game and your Membership is suspended."])
    expect(lines(suspended)).toEqual(["You missed the game.", "Your Membership is suspended."])
  })

  it("says where a missed game left the player, from the standing the outcome stored", () => {
    // Given
    const input = { game: finished, registered: true, results: null, nowSeconds: 2_000_900 }
    const lines = (slot: ReturnType<typeof gameSlot>) => strings(gameCardNode(slot, IDLE_UI, 2_000_900)).slice(2)

    // Then: an archived player reads how to come back, a sentence a line
    expect(lines(gameSlot({ ...input, member: true, standing: standingIn("member, out of the games") }))).toEqual([
      "You missed the game.",
      "You're out of the games.",
      "Sign up to play again.",
    ])
    expect(lines(gameSlot({ ...input, standing: standingIn("candidate, out of the games") }))).toEqual([
      "You missed the game or didn't pass.",
      "You're out of the games.",
      "Sign up to play again.",
    ])
    // a member now, whatever was known going in, is never told to play for a Membership
    expect(lines(gameSlot({ ...input, standing: standingIn("member, at risk") }))).toEqual(["You missed the game.", "Miss the next game and your Membership is suspended."])
    // with the rules unread nothing is guessed
    expect(lines(gameSlot({ ...input, member: true, standing: standingIn("member, at risk", undefined, null) }))).toEqual(["You missed the game."])
    // a removed account is offered no way to a Membership
    expect(lines(gameSlot({ ...input, standing: standingIn("removed") }))).toEqual(["You missed the game."])
    // nor one removed since: an archived seat then is not told to sign up again
    const removedNow = { ...IDLE_UI, standing: standingIn("removed") }
    expect(strings(gameCardNode(gameSlot({ ...input, member: true, standing: standingIn("member, out of the games") }), removedNow, 2_000_900)).slice(2)).toEqual(["You missed the game."])
    expect(strings(gameCardNode(gameSlot({ ...input, standing: standingIn("candidate, out of the games") }), removedNow, 2_000_900)).slice(2)).toEqual(["You missed the game or didn't pass."])
    // a suspended member who never signed up reads it too
    expect(lines(gameSlot({ ...input, registered: false, standing: standingIn("suspended, needs games") }))).toEqual(["You missed the game.", "Your Membership is suspended."])
  })

  it("says only that the game was missed for an outcome that stored no standing", () => {
    const input = { game: finished, registered: true, results: null, nowSeconds: 2_000_900 }
    const lines = (slot: ReturnType<typeof gameSlot>) => strings(gameCardNode(slot, IDLE_UI, 2_000_900)).slice(2)
    expect(lines(gameSlot({ ...input, member: true }))).toEqual(["You missed the game."])
    expect(lines(gameSlot({ ...input, member: true, standing: null }))).toEqual(["You missed the game."])
    expect(lines(gameSlot({ ...input, gamesToMembership: 2 }))).toEqual(["You missed the game or didn't pass.", "Play 2 more games to get your Membership."])
  })
})

describe("the card of a game ahead says where the player stands", () => {
  const START = 2_000_000
  const now = START - 2 * 86_400
  const takingPart = { state: "taking-part", game: "none" } as const
  const register = { kind: "register" as const, startAt: START, closesAt: START - 90 }
  const next = { kind: "next" as const, startAt: START, opensAt: START - 3600 }
  const registered = { kind: "registered" as const, startAt: START }
  /** What the card says after its head and leaf: the status, the button, the lines under it, the opt-out line. */
  const said = (slot: Parameters<typeof gameCardNode>[0], ui: Partial<Parameters<typeof gameCardNode>[1]>, at = now) =>
    strings(gameCardNode(slot, { ...IDLE_UI, ...ui }, at)).slice(ahead(START, at).length)

  it("tells a member at risk who takes part which game keeps the Membership, and says today on the day", () => {
    const ui = { participation: takingPart, standing: standingIn("member, at risk") }
    expect(said(registered, ui)).toEqual(["You're going", "Play this game to keep your Membership.", cardCopy.OPT_OUT])
    expect(said(next, ui)).toEqual(["You're going", "Play this game to keep your Membership.", cardCopy.OPT_OUT])
    expect(said(registered, ui, START - 3600)).toEqual(["You're going", "Play today to keep your Membership.", cardCopy.OPT_OUT])
    // a member in good standing reads no line
    expect(said(registered, { participation: takingPart, standing: standingIn("member") })).toEqual(["You're going", cardCopy.OPT_OUT])
  })

  it("tells a member at risk who sits the game out what missing it does, over the way back", () => {
    const skipping = { state: "skipping" } as const
    const optedOut = { state: "opted-out" } as const
    expect(said(next, { participation: skipping, standing: standingIn("member, at risk", skipping) })).toEqual([
      "Skipping this game",
      "Play after all",
      "Missing this game suspends your Membership.",
      cardCopy.OPT_OUT,
    ])
    // opted out: no opt-out line, and while the sign-up is open I'll join again signs up, as it always did
    expect(said(next, { participation: optedOut, standing: standingIn("member, at risk", optedOut) })).toEqual(["I'll join again", "Missing this game suspends your Membership."])
    const open = gameCardNode(register, { ...IDLE_UI, participation: optedOut, standing: standingIn("member, at risk", optedOut) }, now)
    expect(strings(open).slice(ahead(START, now).length)).toEqual(["I'll join again", "Missing this game suspends your Membership."])
    expect(JSON.stringify(open)).toContain(ACTION_REGISTER)
  })

  it("tells a member at risk who left the open game what missing it does, with nothing to tap: the chain takes no second sign-up", () => {
    const left = { ...standingIn("member, at risk"), seat: "sitting-out" as const, why: "unregistered" as const, held: false }
    expect(said(register, { participation: takingPart, standing: left })).toEqual(["Missing this game suspends your Membership.", cardCopy.OPT_OUT])
  })

  it("tells a seated player with no choice on record, or an unread one, to play, as Humanity does, with no button the chat cannot answer before the sign-up opens", () => {
    // sitting out by no act of theirs: the worker may sign them up all the same, so the line says which game counts
    for (const choice of [{ state: "new" }, { state: "unknown" }] as const) {
      const standing = standingIn("member, at risk", choice)
      // a seat with no choice on record takes part; an unread choice sits out
      expect(standing).toMatchObject({ seat: choice.state === "new" ? "playing" : "sitting-out" })
      expect(said(next, { participation: choice, standing })).toEqual(["Play this game to keep your Membership."])
      expect(said(register, { participation: choice, standing })).toEqual(["I'll be there", "Play this game to keep your Membership."])
    }
    // nor on the card of a sign-up that closed with no game after it: that game can only be missed now
    expect(strings(gameCardNode({ kind: "closed", startAt: START }, { ...IDLE_UI, participation: { state: "new" }, standing: standingIn("member, at risk", { state: "new" }) }, START - 30))).toEqual([
      "Next game",
      "Not scheduled yet",
      cardCopy.missedGameSuspends(formatClock(START)),
    ])
  })

  it("tells a member at risk that the game whose sign-up shut without them is the miss that suspends, over the game after it", () => {
    const after = START + 7 * 86_400
    const closed = { kind: "closed" as const, startAt: START, nextStartAt: after }
    const ui = { participation: takingPart, standing: standingIn("member, at risk") }
    const tail = (at: number, slot: Parameters<typeof gameCardNode>[0] = closed) => strings(gameCardNode(slot, { ...IDLE_UI, ...ui }, at)).slice(ahead(after, at).length)
    // going for the game after, and never told to play it to keep the Membership: the running game decides
    // named by its start, the same on its day and across midnight
    const shutLine = `You're not in the ${formatClock(START)} game. Missing it suspends your Membership.`
    expect(tail(START - 30)).toEqual(["You're going", shutLine, cardCopy.OPT_OUT])
    expect(tail(START - 86_400)).toEqual(["You're going", shutLine, cardCopy.OPT_OUT])
    // whatever the choice
    for (const choice of [{ state: "skipping" }, { state: "opted-out" }] as const) {
      expect(strings(gameCardNode(closed, { ...IDLE_UI, participation: choice, standing: standingIn("member, at risk", choice) }, START - 30))).toContain(cardCopy.missedGameSuspends(formatClock(START)))
    }
    expect(tail(START - 30)).not.toContain(cardCopy.PLAY_THIS_GAME)
    // a member in good standing reads no such line
    expect(strings(gameCardNode(closed, { ...IDLE_UI, participation: takingPart, standing: standingIn("member") }, START - 30))).not.toContain(cardCopy.missedGameSuspends(formatClock(START)))
  })

  it("hands the shut game on with its own number, one less than the game after it shows", () => {
    const standing = standingIn("member, at risk")
    const withAfter = aheadBlock({ kind: "closed", startAt: START, nextStartAt: START + 7 * 86_400, number: 8 }, { standing, choice: takingPart }, START - 30)
    expect(withAfter).toMatchObject({ mode: "upcoming", game: { index: 8 }, shut: { index: 7, startAt: START }, note: "missed-game-suspends" })
    const alone = aheadBlock({ kind: "closed", startAt: START, number: 7 }, { standing, choice: takingPart }, START - 30)
    expect(alone).toMatchObject({ mode: "closed", shut: { index: 7, startAt: START }, note: "missed-game-suspends" })
    // an open sign-up shuts nothing
    expect(aheadBlock(register, { standing, choice: takingPart }, now).shut).toBeNull()
  })

  it("tells a player who is out of the games how to come back, and offers no opt-out where no miss is recorded", () => {
    for (const situation of ["member, out of the games", "candidate, out of the games"] as const) {
      expect(said(register, { participation: takingPart, standing: standingIn(situation) }, START - 60)).toEqual(["I'll be there", "You're out of the games. Sign up to play again."])
    }
    const noChoice = { state: "new" } as const
    expect(said(next, { participation: noChoice, standing: standingIn("member, can be removed", noChoice) })).toEqual(["Anyone can now remove your Membership. Play the next game to keep it."])
  })

  it("does not tell a player who is going that they are out: the worker signs them up before the standing read says so", () => {
    for (const situation of ["member, out of the games", "candidate, out of the games", "member, can be removed"] as const) {
      expect(said(next, { participation: takingPart, standing: standingIn(situation) }), situation).toEqual(["You're going"])
      expect(said(register, { participation: takingPart, standing: standingIn(situation) }), situation).toEqual(["You're going"])
      expect(said(registered, { participation: takingPart, standing: standingIn(situation) }), situation).toEqual(["You're going"])
    }
  })

  it("says so, with nothing to tap, where the chain gives an archived player no way back on this account", () => {
    const closed = { ...standingIn("member, out of the games"), comeBack: "closed" as const }
    expect(said(register, { participation: takingPart, standing: closed })).toEqual(["You can't rejoin the games on this account."])
    expect(said(next, { participation: { state: "opted-out" }, standing: closed })).toEqual(["You can't rejoin the games on this account."])
  })

  it("tells a suspended member so under the game", () => {
    expect(said(registered, { participation: takingPart, standing: standingIn("suspended, needs games") })).toEqual(["You're going", "Your Membership is suspended.", cardCopy.OPT_OUT])
  })

  it("offers a removed account no sign-up and no way back in, whatever its choice, and says the Membership has ended", () => {
    const standing = standingIn("removed")
    const choices = [takingPart, { state: "unknown" }, { state: "new" }, { state: "opted-out" }, { state: "skipping" }] as const
    for (const participation of choices) {
      for (const slot of [next, register, { kind: "closed" as const, startAt: START, nextStartAt: START + 7 * 86_400 }]) {
        const node = gameCardNode(slot, { ...IDLE_UI, participation, standing }, START - 3600)
        expect(strings(node)).toContain("Your Membership has ended.")
        for (const offer of [cardCopy.ILL_BE_THERE, cardCopy.ILL_JOIN_AGAIN, cardCopy.PLAY_AFTER_ALL, cardCopy.START_PLAYING]) expect(strings(node)).not.toContain(offer)
        expect(JSON.stringify(node)).not.toContain(ACTION_REGISTER)
      }
    }
    // one who stopped taking part reads the line alone
    expect(said(register, { participation: { state: "opted-out" }, standing })).toEqual(["Your Membership has ended."])
    // the slide of a host that draws one is a sign-up too
    expect(JSON.stringify(gameCardNode(register, { ...IDLE_UI, standing }, now, { slide: true }))).not.toContain(ACTION_REGISTER)
  })

  it("offers a removed account no going, no button and no opt-out: it takes no automatic sign-up (the owner's call of 22 Dec)", () => {
    const standing = standingIn("removed")
    for (const participation of [takingPart, { state: "skipping" } as const]) {
      expect(said(next, { participation, standing })).toEqual(said(next, { participation: { state: "opted-out" }, standing }))
      expect(said(register, { participation, standing })).not.toContain(cardCopy.OPT_OUT_GAMES)
      expect(said(register, { participation, standing })).not.toContain("You're going")
    }
  })

  it("keeps Start playing for a removed account the chain holds for the running game", () => {
    const node = gameCardNode({ kind: "starting", startAt: START }, { ...IDLE_UI, participation: takingPart, standing: standingIn("removed") }, START - 30)
    expect(strings(node)).toEqual(expect.arrayContaining([cardCopy.START_PLAYING, "Your Membership has ended."]))
  })

  it("words the opt-out line by what the player has to lose", () => {
    const line = (situation: Parameters<typeof standingIn>[0]) => said(next, { participation: takingPart, standing: standingIn(situation) }).at(-1)
    for (const situation of ["member", "member, at risk", "finishing, about to register", "finishing, waiting on the ring", "suspended, needs games"] as const) expect(line(situation), situation).toBe("Opt out of Polkadot membership")
    for (const situation of ["new", "candidate"] as const) expect(line(situation), situation).toBe("Opt out of the weekly games")
  })

  it("says nothing of the standing while the chain is unread, and guesses no warning while the rules are", () => {
    expect(said(registered, { participation: takingPart })).toEqual(["You're going", cardCopy.OPT_OUT])
    expect(said(registered, { participation: takingPart, standing: standingIn("member, at risk", takingPart, null) })).toEqual(["You're going", cardCopy.OPT_OUT])
  })

  it("keeps the way back for a player who sits out on the card of a sign-up that closed with no game after it", () => {
    const closed = { kind: "closed" as const, startAt: START }
    const skipping = { state: "skipping" } as const
    expect(strings(gameCardNode(closed, { ...IDLE_UI, participation: skipping }, START - 30))).toEqual(["Next game", "Not scheduled yet", "Play after all"])
    expect(strings(gameCardNode(closed, { ...IDLE_UI, participation: takingPart }, START - 30))).toEqual(["Next game", "Not scheduled yet"])
  })

  it("never says a word the standing words replaced", () => {
    const lines = Object.values(cardCopy).map((line) => (typeof line === "string" ? line : ""))
    for (const line of lines) expect(line).not.toMatch(/paus|Caution|stays as it is|until you play again|until you pass a game|pick up where you left off/i)
  })
})
