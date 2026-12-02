// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * The materials of the chat design, by their IDs on Bulletin.
 *
 * Each is a file of apps/jollity-worker/materials, and its ID is the
 * BLAKE2b-256 hash of that file, which materials.test.ts checks. The host
 * fetches a material from Bulletin by its ID, so a material that changes
 * gets a new ID and goes to Bulletin again.
 */
import { materials, touch, type ColorToken, type MaterialArg, type MaterialLayer, type RenderNode } from "./render-node"

export const MATERIAL_IDS = {
  collectiblesRow: "0x1830bcfe49e3ab65e03dc289f4494bf373a8645ffd7deac7a697294ac8ac032b",
  foil: "0xb9e6610ce23d823c8572484365179e04d66a6046bfca206acb2fdc6024934f0d",
  gamesLeft: "0x4080c3c0ce2b93b4003b2fb68e63fd831165436039bf3143baa01c19b58346cc",
  glassWell: "0xb9c41a1db26e0b64cfb27e6c677c7cc2307fff8ae9827e21c11d5eea593c515d",
  membershipRing: "0xcaaf943d75624f9432b8f27bcde1df6678e42b9677253da06b18d04edb2f3cb7",
  mesh: "0x1afec38b34ce7869599418821183945d49396b4a5fff5be8e711d9f9123f99c4",
  registerSlide: "0x527c825eb434ecbf66fff62e1b64483b928f86b75382a36e041daa4b05255ef3",
  prizeCoin: "0x0237e666415b817798a0ad9f05309fc64a04a56b77f0371f5751de32f3713858",
  scratchPanel: "0x875ae74f69601afba770e3dc593a8b695af6d5bd36f9f39030f777a496a6e1b6",
  scratchTicket: "0xf6e9b01b67f5e9f72b81079f8b5dbbbd70fbb1bd95d55a0acf30dfe641daa627",
} as const satisfies Record<string, MaterialLayer["material"]>

type Rgb = [number, number, number]

const rgb = (hex: string): Rgb => [0, 2, 4].map((at) => Math.round((parseInt(hex.slice(at, at + 2), 16) / 255) * 1000) / 1000) as Rgb

// The Berlin Night palette the design draws with: amber, green and blue 500, amethyst 500 and zinc 600.
const AMBER = rgb("F59E0B")
const GREEN = rgb("22C55E")
const BLUE = rgb("4D8DFF")
const AMETHYST = rgb("7C3AED")
const ZINC_600 = rgb("585B62")

export type MeshTone = "warning" | "success" | "off"

// The design shows the gradient at 55% under a card and 35% under one that is off.
const MESH: Record<MeshTone, { tone: Rgb; strength: number }> = {
  warning: { tone: AMBER, strength: 0.55 },
  success: { tone: GREEN, strength: 0.55 },
  off: { tone: ZINC_600, strength: 0.35 },
}

/** The glass of an art well: a light that follows the tilt of the phone, and a rim. */
export function glassWell(child: RenderNode, size: { height: number; radius: number }): RenderNode {
  return materials([{ material: MATERIAL_IDS.glassWell, args: [{ tag: "float", value: size.radius / size.height }] }], child)
}

/** The foil of a won prize: a band of the four accent colours, dodged over the ticket, that slides with the tilt. */
export function foil(child: RenderNode): RenderNode {
  return materials(
    [
      {
        material: MATERIAL_IDS.foil,
        args: [
          { tag: "vec3", value: AMBER },
          { tag: "vec3", value: GREEN },
          { tag: "vec3", value: BLUE },
          { tag: "vec3", value: AMETHYST },
          { tag: "float", value: 0.35 },
        ],
      },
    ],
    child,
  )
}

/** The moving gradient of the docked card under its surfaces, in the tone of its state, with a light that follows the tilt. */
export function mesh(child: RenderNode, tone: MeshTone): RenderNode {
  const { tone: colour, strength } = MESH[tone]
  return materials(
    [
      {
        material: MATERIAL_IDS.mesh,
        args: [
          { tag: "vec3", value: colour },
          { tag: "float", value: strength },
        ],
      },
    ],
    child,
  )
}

/** The side in points of the middle of the ring of a new member card, where the name takes its own taps. */
export const RING_NAME_CORE = 128.4

/**
 * The stories of the ring of members, as the design names them: `join`, the
 * games fill and merge into the player, who flies into the gap of the ring,
 * and the ring closes and turns. `holds`, the player in the slot at the
 * bottom dims for the game and lights again and the ring never opens.
 * `last`, the player dims and the ring loosens round the slot, flickering.
 * `leaves`, the ring opens at the slot and the player drops out of it, grey,
 * as the gold runs out round the ring.
 */
export type RingStory = "join" | "holds" | "last" | "leaves"

const RING_STORY_CODES: Record<RingStory, number> = { join: 0, holds: 1, last: 2, leaves: 3 }

/**
 * The ring of members over its stage, acting out `story`. For `join` the
 * words of the stage fade in once the ring has closed, pulsing while they
 * wait when `pulse` is set, and the other stories draw no words.
 *
 * It plays once from the moment the card gets its tree, and again on a touch
 * of the stage outside the square of side `core` in its middle once the story
 * has played out. The stage holds the colours of the ring as swatches at the
 * start of its middle row (`RING_SWATCHES`).
 */
export function membershipRing(stage: RenderNode, options: { story: RingStory; pulse: boolean; core: number }): RenderNode {
  const args: MaterialArg[] = [
    { tag: "float", value: RING_STORY_CODES[options.story] },
    { tag: "float", value: options.pulse ? 1 : 0 },
    { tag: "float", value: options.core },
    { tag: "elapsed" },
    { tag: "touch" },
    { tag: "touchState" },
  ]
  return touch([], materials([{ material: MATERIAL_IDS.membershipRing, args }], stage))
}

/**
 * The games still between the player and membership acting out the verdict
 * of the game just played, as circles in a row across the middle of the
 * stage: `counted`, the first fills orange with a glow and stays, otherwise
 * it starts to fill and drains away. It plays once from the moment the card
 * gets its tree and again on a touch once it has played out.
 *
 * The stage holds the colours as swatches along its top (`STORY_SWATCHES`).
 */
export function gamesLeftStory(stage: RenderNode, games: { left: number; counted: boolean }): RenderNode {
  const args: MaterialArg[] = [
    { tag: "float", value: games.left },
    { tag: "float", value: games.counted ? 1 : 0 },
    { tag: "elapsed" },
    { tag: "touch" },
    { tag: "touchState" },
  ]
  return touch([], materials([{ material: MATERIAL_IDS.gamesLeft, args }], stage))
}

/** The colours a story is drawn in, in the order of the swatches its stage holds. */
export const STORY_SWATCHES = ["fg.primary", "fg.secondary", "fg.tertiary", "fg.warning", "fg.success", "bg.surface.nested", "bg.surface.main"] as const satisfies readonly ColorToken[]

/** The side of one swatch of a story in points. */
export const STORY_SWATCH = 2

/** The colours the ring is drawn in, in the order of the swatches its stage holds. */
export const RING_SWATCHES = ["fg.primary", "fg.secondary", "fg.warning"] as const satisfies readonly ColorToken[]

/** The side of one swatch in points. */
export const RING_SWATCH = 2

/** The most pieces of a still row the collectibles row material can tell apart, one bit each. */
export const ROW_SLOTS = 24

/** The pieces at the end of a still row that fly in, and the seconds of their fly-in already played when the tree is built. */
export interface FlyIn {
  incoming: number
  played: number
}

/**
 * A still row of collectibles with the amber glow of the design behind each
 * rare piece, read from the alpha of that piece alone, and the `fly` pieces
 * at its end flying in as orbs of the chest while the others make room.
 *
 * The stage draws the pieces at rest, `top` points under its top edge, in rows
 * of at most `perRow` centred on its middle, inside a row box padded `pad`
 * above and below, and the material finds each piece from the same numbers.
 * The fly-in plays on the time since the tree plus `played`, since the card
 * sends a new tree, which starts that time again, while it plays. A row with
 * nothing to fly in takes no clock, and one with no rare piece among the first
 * `ROW_SLOTS` either needs no material and stays as it is.
 */
export function collectiblesRow(
  stage: RenderNode,
  layout: { height: number; side: number; gap: number; top: number; pad: number; perRow: number; rare: boolean[]; fly?: FlyIn },
): RenderNode {
  const mask = layout.rare.slice(0, ROW_SLOTS).reduce((bits, rare, index) => (rare ? bits + 2 ** index : bits), 0)
  const fly = layout.fly && layout.fly.incoming > 0 && layout.rare.length <= ROW_SLOTS ? layout.fly : undefined
  if (mask === 0 && !fly) return stage
  const args: MaterialArg[] = [
    { tag: "vec4", value: [layout.height, layout.side, layout.gap, layout.top] },
    { tag: "vec3", value: [layout.rare.length, layout.perRow, layout.pad] },
    { tag: "float", value: mask },
    { tag: "vec2", value: fly ? [fly.incoming, fly.played] : [0, 0] },
    fly ? { tag: "elapsed" } : { tag: "float", value: -1 },
  ]
  return materials([{ material: MATERIAL_IDS.collectiblesRow, args }], stage)
}

/** The letters of the date row of the scratch ticket, in their order on its picture. */
export const TICKET_DATE_LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789"

/** The most letters of a date the scratch ticket prints, four to an argument. */
export const TICKET_DATE_SLOTS = 24

/** Where the foil of a ticket is: still on, or coming off since `played` seconds before the tree was built. */
export type TicketReveal = { played: number } | null

/**
 * The daily dollar ticket: the card comes in, leans under the finger, the
 * holo glitter over its silver panel slides with the finger and a scratch
 * throws steel flakes off the panel, and once scratched (`reveal`) the foil
 * comes off with the pop of the card, and for a win (`won`) the flash, the
 * flakes, the pellets and the bounce of the design.
 *
 * The stage draws the card art with the row of date letters at its top left,
 * in the margin of the art, and the material prints `date` in those letters.
 * A letter the row does not hold prints as a space. The panel, the prize
 * under it and the hand over it are the `scratchPanel` over this one, and
 * both lie in the `scratchCardTouch` of the card.
 */
export function scratchTicket(stage: RenderNode, layout: { width: number; height: number; won: boolean; date: string; reveal: TicketReveal }): RenderNode {
  const letters = [...layout.date.slice(0, TICKET_DATE_SLOTS)].map((letter) => TICKET_DATE_LETTERS.indexOf(letter))
  const codes = Array.from({ length: TICKET_DATE_SLOTS }, (_, index) => letters[index] ?? -1)
  const date = Array.from({ length: TICKET_DATE_SLOTS / 4 }, (_, index): MaterialArg => ({
    tag: "vec4",
    value: [codes[4 * index]!, codes[4 * index + 1]!, codes[4 * index + 2]!, codes[4 * index + 3]!],
  }))
  const args: MaterialArg[] = [
    { tag: "vec4", value: [layout.width, layout.height, layout.won ? 1 : 0, letters.length] },
    ...date,
    { tag: "vec2", value: layout.reveal ? [1, layout.reveal.played] : [0, 0] },
    { tag: "touch" },
    { tag: "touchState" },
    { tag: "elapsed" },
  ]
  return materials([{ material: MATERIAL_IDS.scratchTicket, args }], stage)
}

// The design lays the panel 56.02 points in and 193.41 down its card of 297.36 by 339.94.
const TICKET_DESIGN = { width: 297.36, height: 339.94 }
const TICKET_PANEL = { x: 56.02, y: 193.41, width: 185.05, height: 94.3 }

/** Where the silver panel lies on a ticket card of this size, in points, as the materials draw it. */
export function ticketPanel(card: { width: number; height: number }): { x: number; y: number; width: number; height: number } {
  const scale = Math.min(card.width / TICKET_DESIGN.width, card.height / TICKET_DESIGN.height)
  const left = (card.width - TICKET_DESIGN.width * scale) / 2
  const top = (card.height - TICKET_DESIGN.height * scale) / 2
  return {
    x: left + TICKET_PANEL.x * scale,
    y: top + TICKET_PANEL.y * scale,
    width: TICKET_PANEL.width * scale,
    height: TICKET_PANEL.height * scale,
  }
}

/**
 * The radius in points the trail of the finger keeps. The brush of the design
 * clears about 9 points either side of a stroke across the panel that its
 * coverage counts, past which its edge is ragged, and five strokes across
 * the panel 18 points apart reveal the prize early in the fourth in both.
 */
export const SCRATCH_RADIUS = 9

/** The share of the panel in per mille the design reveals the prize at. */
export const SCRATCH_COVERS = 580

/**
 * The share of a card of this size in per mille the trail covers once it has
 * covered `SCRATCH_COVERS` of the panel, as the host counts the trail over
 * the whole Touch node.
 */
export function ticketCovers(card: { width: number; height: number }): number {
  const place = ticketPanel(card)
  return Math.round((SCRATCH_COVERS * place.width * place.height) / (card.width * card.height))
}

/**
 * The card of a ticket taking the finger, for the materials of its
 * `scratchTicket` and `scratchPanel` inside: every drag on it stays with it,
 * as the card of the design takes no scroll, the host keeps the trail of the
 * finger, and sends `action` once the trail covers `ticketCovers` of it.
 */
export function scratchCardTouch(card: RenderNode, size: { width: number; height: number }, action: string): RenderNode {
  return touch([], card, "any", { radius: SCRATCH_RADIUS, covers: ticketCovers(size), action })
}

/**
 * The silver panel of a ticket: the foil breaks away onto `face` where the
 * trail of the finger has passed, and the hand pulses over it until the
 * finger first goes down on it. Drawn over the `scratchTicket` of the same
 * card, at its `ticketPanel`, with the same `won` and `reveal`, inside the
 * `scratchCardTouch` of the card.
 *
 * The face is the prize as the design lays it out on the panel, on nothing,
 * with the hand at its top left in a square of side `hand`.
 */
export function scratchPanel(face: RenderNode, layout: { card: { width: number; height: number }; hand: number; won: boolean; reveal: TicketReveal }): RenderNode {
  const place = ticketPanel(layout.card)
  const args: MaterialArg[] = [
    { tag: "vec4", value: [place.x, place.y, place.width, place.height] },
    { tag: "vec4", value: [layout.card.width, layout.card.height, layout.hand, layout.won ? 1 : 0] },
    { tag: "vec2", value: layout.reveal ? [1, layout.reveal.played] : [0, 0] },
    { tag: "trail" },
    { tag: "touch" },
    { tag: "touchState" },
    { tag: "elapsed" },
  ]
  return materials([{ material: MATERIAL_IDS.scratchPanel, args }], face)
}

/** The glyphs of the atlas of the prize coin, in their order on its picture. */
export const COIN_GLYPHS = "0123456789,"

/** The most glyphs of an amount the prize coin engraves, four to an argument. */
export const COIN_SLOTS = 8

/** The side of the square stage of the prize coin in points, the canvas of the design. */
export const COIN_STAGE = 175

/** The whole turns the prize coin makes as it comes in, so it lands face on. */
const COIN_TURNS = 4

/** How long the prize coin takes to come in, the spin of PrizeCoin.jsx of the design, which ends after its jump and its fade. */
export const COIN_ENTRANCE_SECONDS = 1.94

/**
 * The amount as the prize coin engraves it, as in 1,250 for 1250, or null
 * for one it cannot: a part of a dollar, or more glyphs than it has places.
 */
export function coinAmount(amountUsd: number): string | null {
  if (!Number.isInteger(amountUsd) || amountUsd < 0) return null
  const grouped = String(amountUsd).replace(/\B(?=(\d{3})+(?!\d))/g, ",")
  return grouped.length > COIN_SLOTS ? null : grouped
}

/**
 * The prize coin of a win: a brushed silver coin with the amount and CASH
 * raised on a guilloche field, which spins in with four turns onto its face
 * and stays still there.
 *
 * The stage draws the atlas of the letters of the coin, and the material
 * engraves `amount` with them. Each glyph goes as its place in the atlas.
 * The entrance plays on the time since the tree plus `played`, so a card
 * that redraws keeps the coin where it is.
 */
export function prizeCoin(stage: RenderNode, amount: string, played: number): RenderNode {
  const codes = Array.from({ length: COIN_SLOTS }, (_, index) => (index < amount.length ? COIN_GLYPHS.indexOf(amount[index]!) : -1))
  const four = (from: number): MaterialArg => ({ tag: "vec4", value: [codes[from]!, codes[from + 1]!, codes[from + 2]!, codes[from + 3]!] })
  return materials(
    [
      {
        material: MATERIAL_IDS.prizeCoin,
        args: [{ tag: "vec3", value: [COIN_STAGE, COIN_STAGE, COIN_TURNS] }, four(0), four(4), { tag: "float", value: played }, { tag: "elapsed" }],
      },
    ],
    stage,
  )
}

/**
 * The slab of the slide to register in points, as the design lays it in the
 * 370 point dock: 82 tall, 4 in from each side of the card.
 */
export const SLIDE = { width: 362, height: 82, thumbInset: 12, thumb: 56 }

/** The share of the travel of the thumb the finger has to bring it past to register. */
export const SLIDE_REGISTERS_AT = 0.9

/** The left of the words of the slide in points: beside the thumb at rest, once it has gone, and on the You're in card it lands on. */
export const SLIDE_WORDS_LEFT = { rest: 84, gone: 24, done: 16 }

/** Where the slide to register stands: waiting for the finger, the sign-up running, or the player in. */
export type SlidePhase = "rest" | "pending" | "done"

const SLIDE_PHASE_CODES: Record<SlidePhase, number> = { rest: 0, pending: 1, done: 2 }
const SLIDE_AGAIN = 3

const perMille = (points: number) => Math.round((1000 * points) / SLIDE.width)

/**
 * The slide to register: the track, the white thumb with its chevron and the
 * words of `base` beside it, as the slider of the chat design draws them.
 *
 * At rest the thumb follows a finger that went down on it, the first line
 * fades and the words slide over as it goes, and a finger that lets go
 * before `SLIDE_REGISTERS_AT` sends it back. One past it sends `action` once.
 * `pending` draws the sign-up running: the thumb ends its slide and spins.
 * `done` draws the slab with the words alone, in the colours of the base.
 * The base draws the words at the `SLIDE_WORDS_LEFT` of the phase, in white
 * but for `done`, and the swatch of the track at its top left. `grow` is how
 * much each line of the base grows to the size the design sets it in.
 * `held` is where the base of `pending` holds the date as it reads at rest,
 * in its first line, and how much that grows: the design keeps that date
 * until its slide is over, and the base has no third line for it.
 *
 * The host keeps the finger and the fired slide of a Touch node across trees
 * whose props are equal, and draws the old surface with them until the new
 * one is ready. So `pending` keeps the props of the slide it came from, or
 * that first frame would show the thumb back at rest, and the slide cannot
 * fire again while the sign-up runs. A slide at rest `again`, after a refused
 * sign-up, sends the thumb back from the end as the design does, and reaches
 * one per mille further, so the host arms it afresh.
 */
export function registerSlide(
  base: RenderNode,
  options: { phase: SlidePhase; grow: [number, number]; action: string; again?: boolean; held?: { left: number; grow: number } },
): RenderNode {
  const { phase, grow, action, again = false, held } = options
  const left = phase === "pending" ? SLIDE_WORDS_LEFT.gone : phase === "done" ? SLIDE_WORDS_LEFT.done : SLIDE_WORDS_LEFT.rest
  const args: MaterialArg[] = [
    { tag: "float", value: phase === "rest" && again ? SLIDE_AGAIN : SLIDE_PHASE_CODES[phase] },
    { tag: "vec4", value: [grow[0], grow[1], left, SLIDE_REGISTERS_AT] },
    { tag: "vec2", value: held ? [held.left, held.grow] : [0, 1] },
    { tag: "touch" },
    { tag: "touchState" },
    { tag: "elapsed" },
  ]
  const drawn = materials([{ material: MATERIAL_IDS.registerSlide, args }], base)
  if (phase === "done") return touch([], drawn)
  const travel = SLIDE.width - 2 * SLIDE.thumbInset - SLIDE.thumb
  const thumbCentre = SLIDE.thumbInset + SLIDE.thumb / 2
  const from = { x: 0, y: 0, width: perMille(2 * SLIDE.thumbInset + SLIDE.thumb), height: 1000 }
  const reach = perMille(thumbCentre + SLIDE_REGISTERS_AT * travel) + (phase === "rest" && again ? 1 : 0)
  return touch([], drawn, "sideways", undefined, [{ from, to: { x: reach, y: 0, width: 1000 - reach, height: 1000 }, action }])
}
