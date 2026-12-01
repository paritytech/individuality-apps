// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import { readdirSync, readFileSync } from "node:fs"
import { resolve } from "node:path"
import { blake2b } from "@noble/hashes/blake2.js"
import { describe, expect, it } from "vitest"
import {
  COIN_SLOTS,
  MATERIAL_IDS,
  ROW_SLOTS,
  SCRATCH_COVERS,
  SCRATCH_RADIUS,
  TICKET_DATE_SLOTS,
  coinAmount,
  collectiblesRow,
  gamesLeftStory,
  membershipRing,
  prizeCoin,
  scratchCardTouch,
  scratchPanel,
  scratchTicket,
  ticketPanel,
} from "./materials"
import { text } from "./render-node"

const FOLDER = resolve(import.meta.dirname, "../../materials")
const idOf = (file: string) => `0x${Buffer.from(blake2b(readFileSync(resolve(FOLDER, file)), { dkLen: 32 })).toString("hex")}`
const fileOf = (name: string) => `${name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)}.material`

describe("the materials of the chat design", () => {
  it("name each material by the BLAKE2b-256 hash of its file", () => {
    for (const [name, id] of Object.entries(MATERIAL_IDS)) expect(idOf(fileOf(name)), name).toBe(id)
  })

  it("name every file of the folder", () => {
    expect(readdirSync(FOLDER).sort()).toEqual(Object.keys(MATERIAL_IDS).map(fileOf).sort())
  })

  it("keep the one canonical spelling the format reads: the header first, LF lines and one newline at the end", () => {
    for (const file of readdirSync(FOLDER)) {
      const material = readFileSync(resolve(FOLDER, file), "utf8")
      expect(material.startsWith("// @material 1\n"), file).toBe(true)
      expect(material.includes("\r"), file).toBe(false)
      expect(material.endsWith("}\n"), file).toBe(true)
    }
  })
})

describe("the games to membership", () => {
  it("pass the games left and whether the game counted before the clock of the tree and the finger, inside a Touch node", () => {
    // Given
    const stage = text("stage")

    // When
    const counted = gamesLeftStory(stage, { left: 1, counted: true })
    const drained = gamesLeftStory(stage, { left: 2, counted: false })

    // Then
    const argsOf = (node: typeof counted) =>
      node.tag === "Touch" && node.value.children[0]?.tag === "Materials" ? node.value.children[0].value.props.layers[0]?.args : undefined
    expect(counted).toMatchObject({ tag: "Touch", value: { props: { taps: [], drag: "sideways" } } })
    expect(argsOf(counted)).toEqual([{ tag: "float", value: 1 }, { tag: "float", value: 1 }, { tag: "elapsed" }, { tag: "touch" }, { tag: "touchState" }])
    expect(argsOf(drained)?.slice(0, 2)).toEqual([
      { tag: "float", value: 2 },
      { tag: "float", value: 0 },
    ])
  })
})

describe("the ring of members", () => {
  it("passes the story as the material numbers it, before the pulse, the middle that takes its own taps, the clock of the tree and the finger, inside a Touch node", () => {
    // Given
    const stage = text("stage")

    // When
    const stories = (["join", "holds", "last", "leaves"] as const).map((story) => membershipRing(stage, { story, pulse: story === "join", core: story === "join" ? 128.4 : 0 }))

    // Then
    const argsOf = (node: (typeof stories)[number]) =>
      node.tag === "Touch" && node.value.children[0]?.tag === "Materials" ? node.value.children[0].value.props.layers[0]?.args : undefined
    expect(stories[0]).toMatchObject({ tag: "Touch", value: { props: { taps: [] } } })
    expect(argsOf(stories[0]!)).toEqual([{ tag: "float", value: 0 }, { tag: "float", value: 1 }, { tag: "float", value: 128.4 }, { tag: "elapsed" }, { tag: "touch" }, { tag: "touchState" }])
    expect(stories.map((node) => argsOf(node)?.slice(0, 3))).toEqual([0, 1, 2, 3].map((code) => [
      { tag: "float", value: code },
      { tag: "float", value: code === 0 ? 1 : 0 },
      { tag: "float", value: code === 0 ? 128.4 : 0 },
    ]))
  })
})

describe("the scratch ticket", () => {
  it("passes its size, whether it won and the date as places in the row of letters, four to an argument, then the finger and the clock of the tree", () => {
    // Given
    const stage = text("stage")

    // When
    const node = scratchTicket(stage, { width: 298, height: 340, won: true, date: "THU 10 SEP", reveal: null })

    // Then
    expect(node).toEqual({
      tag: "Materials",
      value: {
        modifiers: [],
        props: {
          layers: [
            {
              material: MATERIAL_IDS.scratchTicket,
              args: [
                { tag: "vec4", value: [298, 340, 1, 10] },
                { tag: "vec4", value: [19, 7, 20, -1] },
                { tag: "vec4", value: [27, 26, -1, 18] },
                { tag: "vec4", value: [4, 15, -1, -1] },
                { tag: "vec4", value: [-1, -1, -1, -1] },
                { tag: "vec4", value: [-1, -1, -1, -1] },
                { tag: "vec4", value: [-1, -1, -1, -1] },
                { tag: "vec2", value: [0, 0] },
                { tag: "touch" },
                { tag: "touchState" },
                { tag: "elapsed" },
              ],
            },
          ],
        },
        children: [stage],
      },
    })
  })

  it("plays the reveal on the clock of the tree from the seconds already played", () => {
    // When
    const node = scratchTicket(text("stage"), { width: 298, height: 340, won: false, date: "", reveal: { played: 2 } })

    // Then
    const args = node.tag === "Materials" ? node.value.props.layers[0]!.args : []
    expect(args[0]).toEqual({ tag: "vec4", value: [298, 340, 0, 0] })
    expect(args[7]).toEqual({ tag: "vec2", value: [1, 2] })
  })

  it("prints no more letters than it has places for", () => {
    // Given
    const date = "W".repeat(TICKET_DATE_SLOTS + 5)

    // When
    const node = scratchTicket(text("stage"), { width: 298, height: 340, won: true, date, reveal: null })

    // Then
    const layer = node.tag === "Materials" ? node.value.props.layers[0]! : null
    expect(layer?.args).toHaveLength(5 + TICKET_DATE_SLOTS / 4)
    expect(layer?.args[0]).toEqual({ tag: "vec4", value: [298, 340, 1, TICKET_DATE_SLOTS] })
  })
})

describe("the silver panel of the scratch ticket", () => {
  it("lies where the design lays it on a card of the size of the design", () => {
    expect(ticketPanel({ width: 297.36, height: 339.94 })).toEqual({ x: 56.02, y: 193.41, width: 185.05, height: 94.3 })
  })

  it("passes where it lies, the card, whether it won and the reveal, then the trail, the finger and the clock of the tree", () => {
    // Given
    const face = text("face")

    // When
    const node = scratchPanel(face, { card: { width: 298, height: 340 }, hand: 34, won: true, reveal: null })

    // Then
    const place = ticketPanel({ width: 298, height: 340 })
    expect(node).toEqual({
      tag: "Materials",
      value: {
        modifiers: [],
        props: {
          layers: [
            {
              material: MATERIAL_IDS.scratchPanel,
              args: [
                { tag: "vec4", value: [place.x, place.y, place.width, place.height] },
                { tag: "vec4", value: [298, 340, 34, 1] },
                { tag: "vec2", value: [0, 0] },
                { tag: "trail" },
                { tag: "touch" },
                { tag: "touchState" },
                { tag: "elapsed" },
              ],
            },
          ],
        },
        children: [face],
      },
    })
  })

  it("plays the reveal from the seconds already played", () => {
    const node = scratchPanel(text("face"), { card: { width: 298, height: 340 }, hand: 34, won: false, reveal: { played: 0.4 } })
    const args = node.tag === "Materials" ? node.value.props.layers[0]!.args : []
    expect(args[1]).toEqual({ tag: "vec4", value: [298, 340, 34, 0] })
    expect(args[2]).toEqual({ tag: "vec2", value: [1, 0.4] })
  })
})

describe("the card of the scratch ticket", () => {
  it("takes every drag, keeps a trail of the finger and sends one action once the trail covers the share of the panel the design reveals at", () => {
    // Given
    const card = text("card")
    const size = { width: 298, height: 340 }

    // When
    const node = scratchCardTouch(card, size, "scratched")

    // Then
    const place = ticketPanel(size)
    const covers = Math.round((SCRATCH_COVERS * place.width * place.height) / (size.width * size.height))
    expect(covers).toBe(100)
    expect(node).toEqual({
      tag: "Touch",
      value: { modifiers: [], props: { taps: [], drag: "any", trail: { radius: SCRATCH_RADIUS, covers, action: "scratched" } }, children: [card] },
    })
  })
})

describe("the prize coin", () => {
  it("engraves a whole amount in dollars, grouped by thousands as the design writes it", () => {
    expect(coinAmount(200)).toBe("200")
    expect(coinAmount(1250)).toBe("1,250")
    expect(coinAmount(250_000)).toBe("250,000")
  })

  it("engraves no part of a dollar, no negative amount and no more glyphs than it has places", () => {
    expect(coinAmount(12.5)).toBeNull()
    expect(coinAmount(-1)).toBeNull()
    expect(coinAmount(1_000_000)).toBeNull()
    expect("1,000,000".length).toBeGreaterThan(COIN_SLOTS)
  })

  it("passes its stage, its turns, the amount as places in its atlas, four to an argument, and its clock", () => {
    // Given
    const stage = text("stage")

    // When
    const node = prizeCoin(stage, "1,250", 0.75)

    // Then
    expect(node).toEqual({
      tag: "Materials",
      value: {
        modifiers: [],
        props: {
          layers: [
            {
              material: MATERIAL_IDS.prizeCoin,
              args: [
                { tag: "vec3", value: [175, 175, 4] },
                { tag: "vec4", value: [1, 10, 2, 5] },
                { tag: "vec4", value: [0, -1, -1, -1] },
                { tag: "float", value: 0.75 },
                { tag: "elapsed" },
              ],
            },
          ],
        },
        children: [stage],
      },
    })
  })
})

describe("the collectibles row", () => {
  const layout = { height: 112, side: 64, gap: 12, top: 16, pad: 8, perRow: 4 }

  it("passes the stage, the row and which pieces are rare as one bit each from the first, with no clock for a row at rest", () => {
    // Given
    const stage = text("row")

    // When
    const node = collectiblesRow(stage, { ...layout, rare: [false, true, false, true] })

    // Then
    expect(node).toEqual({
      tag: "Materials",
      value: {
        modifiers: [],
        props: {
          layers: [
            {
              material: MATERIAL_IDS.collectiblesRow,
              args: [
                { tag: "vec4", value: [112, 64, 12, 16] },
                { tag: "vec3", value: [4, 4, 8] },
                { tag: "float", value: 10 },
                { tag: "vec2", value: [0, 0] },
                { tag: "float", value: -1 },
              ],
            },
          ],
        },
        children: [stage],
      },
    })
  })

  it("takes the time since the tree for a fly-in, beside the pieces that fly and the seconds already played", () => {
    // Given
    const stage = text("row")

    // When
    const node = collectiblesRow(stage, { ...layout, rare: [false, false, false], fly: { incoming: 1, played: 0.75 } })

    // Then
    expect(node.tag === "Materials" && node.value.props.layers[0]!.args.slice(1)).toEqual([
      { tag: "vec3", value: [3, 4, 8] },
      { tag: "float", value: 0 },
      { tag: "vec2", value: [1, 0.75] },
      { tag: "elapsed" },
    ])
  })

  it("leaves a row with nothing to fly in and no rare piece it can tell apart as plain nodes", () => {
    // Given
    const stage = text("row")
    const lateRare = [...Array.from({ length: ROW_SLOTS }, () => false), true]

    // When
    const common = collectiblesRow(stage, { ...layout, rare: [false, false] })
    const beyond = collectiblesRow(stage, { ...layout, rare: lateRare })
    const landed = collectiblesRow(stage, { ...layout, rare: [false, false], fly: { incoming: 0, played: 3 } })
    const tooMany = collectiblesRow(stage, { ...layout, rare: lateRare, fly: { incoming: 1, played: 0 } })

    // Then
    expect(common).toBe(stage)
    expect(beyond).toBe(stage)
    expect(landed).toBe(stage)
    expect(tooMany).toBe(stage)
  })
})
