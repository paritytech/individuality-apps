// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import { describe, expect, it } from "vitest"
import { MATERIAL_IDS, type RenderNode } from "../card"
import { SCRATCH_ACTION_ID, dailyDollarTree, ticketDate } from "./cards"
import type { ChatLine } from "./registry"

const DRAW = Date.UTC(2026, 8, 10, 12) / 1_000
const TICKET: ChatLine = {
  text: "Scratch now, you may have won a dollar today.",
  buttons: [{ actionId: "open-card", title: "Scratch now" }],
  card: { kind: "ticket", eventId: `0x${"11".repeat(32)}`, drawTimeSeconds: DRAW, prize: "$1" },
}
const withPrize = (prize: string | null | undefined): ChatLine => ({ ...TICKET, card: { kind: "ticket", eventId: `0x${"11".repeat(32)}`, drawTimeSeconds: DRAW, prize } })

function find(node: RenderNode, test: (node: RenderNode) => boolean): RenderNode[] {
  const children = node.tag === "Nil" || node.tag === "String" ? [] : node.value.children
  return [...(test(node) ? [node] : []), ...children.flatMap((child) => find(child, test))]
}

const materialsOf = (node: RenderNode) =>
  find(node, (each) => each.tag === "Materials").map((each) => (each.tag === "Materials" ? each.value.props.layers[0]?.material : undefined))
const buttonsOf = (node: RenderNode) => find(node, (each) => each.tag === "Button")
const imagesOf = (node: RenderNode) =>
  find(node, (each) => each.tag === "Image").map((each) => (each.tag === "Image" && each.value.props.source.tag === "archive" ? each.value.props.source.value : ""))
const revealOf = (node: RenderNode) =>
  find(node, (each) => each.tag === "Materials").map((each) => (each.tag === "Materials" ? each.value.props.layers[0]?.args.find((arg) => arg.tag === "vec2")?.value : undefined))
const TOUCH_HOST = { materials: true, touch: true }

describe("the daily dollar ticket", () => {
  it("prints the day of the draw in capitals, weekday, day and month", () => {
    expect(ticketDate(DRAW)).toBe("THURSDAY 10 SEPTEMBER")
  })

  it("is the scratch card of the design on a host that draws materials and takes touch, with the panel taking the finger and no button", () => {
    // When
    const tree = dailyDollarTree(TICKET, TOUCH_HOST)

    // Then
    expect(materialsOf(tree)).toEqual([MATERIAL_IDS.scratchTicket, MATERIAL_IDS.scratchPanel])
    const [card] = find(tree, (each) => each.tag === "Touch")
    expect(card).toMatchObject({ value: { props: { drag: "any", trail: { action: SCRATCH_ACTION_ID } } } })
    expect(card && find(card, (each) => each.tag === "Materials")).toHaveLength(2)
    expect(buttonsOf(tree)).toEqual([])
    expect(revealOf(tree)).toEqual([
      [0, 0],
      [0, 0],
    ])
  })

  it("puts the prize of the design under the foil: the dollar for a win of $1, Not today for a miss, and the words for any other amount", () => {
    expect(imagesOf(dailyDollarTree(TICKET, TOUCH_HOST))).toContain("chat-card/dd-face-dollar.png")
    expect(imagesOf(dailyDollarTree(withPrize(null), TOUCH_HOST))).toContain("chat-card/dd-face-not-today.png")
    const other = dailyDollarTree(withPrize("$0.5"), TOUCH_HOST)
    expect(imagesOf(other).filter((path) => path.includes("dd-face"))).toEqual([])
    expect(find(other, (each) => each.tag === "String" && each.value === "$0.5")).toHaveLength(1)
  })

  it("plays the foil coming off from the seconds already played once the scratch has cleared it", () => {
    expect(revealOf(dailyDollarTree(TICKET, { ...TOUCH_HOST, reveal: { played: 1 } }))).toEqual([
      [1, 1],
      [1, 1],
    ])
  })

  it("shows the prize at rest once the ticket is scratched, and the picture card once it has expired", () => {
    expect(revealOf(dailyDollarTree(TICKET, { ...TOUCH_HOST, closed: "scratched" }))[0]?.[0]).toBe(1)
    expect(materialsOf(dailyDollarTree(TICKET, { ...TOUCH_HOST, closed: "expired" }))).toEqual([MATERIAL_IDS.glassWell])
  })

  it("keeps the picture card with its Scratch button on a host that takes no touch, or draws no materials", () => {
    for (const host of [{ materials: true, touch: false }, { materials: false, touch: false }]) {
      const tree = dailyDollarTree(TICKET, host)
      expect(materialsOf(tree).filter((id) => id !== MATERIAL_IDS.glassWell)).toEqual([])
      expect(buttonsOf(tree)).toHaveLength(1)
    }
  })

  it("keeps the picture card for a ticket posted before its line carried the prize, until the worker reads it", () => {
    expect(materialsOf(dailyDollarTree(withPrize(undefined), TOUCH_HOST))).toEqual([MATERIAL_IDS.glassWell])
  })
})
