// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * How the Daily Dollar lines are drawn: Humanity's chat cards in the shape of
 * the intro rules, a picture of the ticket on top, the line under it, then
 * the button. The picture tells the story: a ticket to scratch, a winner, or
 * not today.
 *
 * A ticket's button becomes a grey "Scratched" pill once the person has
 * scratched it, or "Expired" once its claim window has shut; a posted message
 * cannot be edited, so the card works that out each time it is drawn.
 *
 * On a host that draws materials and takes touch, a ticket is the scratch
 * card of the design instead: the card with its date and the silver panel
 * with the hand, whose foil the finger scratches off onto the prize under it.
 * Once the scratch has cleared enough of it the host sends `SCRATCH_ACTION_ID`
 * and the worker draws the foil coming off. A ticket scratched before shows
 * its prize at rest.
 */
import {
  DARK_THEME_ART_WELL,
  artCard,
  box,
  button,
  column,
  doneButton,
  fill,
  height,
  horizontalSpacer,
  image,
  row,
  scratchCardTouch,
  scratchPanel,
  scratchTicket,
  spacer,
  text,
  ticketPanel,
  width,
  type Arrangement,
  type ColorToken,
  type HorizontalAlignment,
  type Modifier,
  type RenderNode,
  type TicketReveal,
} from "../card"
import type { ChatButton, ChatLine, DailyDollarCard } from "./registry"

const GAP = 12

/** The ticket pictures, one per kind of line. */
const DAILY_DOLLAR_ART: Record<DailyDollarCard["kind"], string> = {
  ticket: "chat-card/dd-scratch.png",
  won: "chat-card/dd-won.png",
  miss: "chat-card/dd-miss.png",
}

// The card of the design at its size in the feed, and the hand over its panel.
const TICKET = { width: 298, height: 340, hand: 34 }
const TICKET_ART = "chat-card/dd-ticket.png"
const TICKET_HAND = "chat-card/dd-touch.png"
const TICKET_DATE_LETTERS = { path: "chat-card/dd-date-letters.png", width: 185, height: 10 }
// The prize under the foil as the design lays it out on the panel: the amount it bakes is $1.
const BAKED_AMOUNT = "$1"
const FACE_WON = "chat-card/dd-face-dollar.png"
const FACE_MISS = "chat-card/dd-face-not-today.png"

/** The action the host sends once the finger has scratched enough of the panel off. */
export const SCRATCH_ACTION_ID = "scratched"

/** What the scratch of a ticket shows: the prize it won, or that it did not win. */
export type TicketFace = { won: true; prize: string } | { won: false }

/** The day of a draw as the ticket prints it, as in THURSDAY 10 SEPTEMBER, on the clock of the phone. */
export function ticketDate(drawTimeSeconds: number): string {
  const parts = new Intl.DateTimeFormat("en-GB", { weekday: "long", day: "numeric", month: "long" }).formatToParts(new Date(drawTimeSeconds * 1_000))
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((entry) => entry.type === type)?.value ?? ""
  return `${part("weekday")} ${part("day")} ${part("month")}`.toUpperCase()
}

function prizeFace(face: TicketFace, size: Modifier[]): RenderNode {
  if (!face.won) return image(FACE_MISS, size, "fill")
  if (face.prize === BAKED_AMOUNT) return image(FACE_WON, size, "fill")
  return column(
    [text(face.prize, { style: "headline.large", color: "fg.primary" }), text("added to your dollars", { style: "body.small.regular", color: "fg.secondary" })],
    size,
  )
}

/**
 * The scratch card of the design for a draw: the card with its date, and the
 * silver panel over `face`, which a finger scratches off. `reveal` says
 * whether the foil is coming off, and since when.
 */
export function scratchTicketCard(drawTimeSeconds: number, face: TicketFace, reveal: TicketReveal): RenderNode {
  const size = [width(TICKET.width), height(TICKET.height)]
  const layer = (child: RenderNode, horizontalAlignment: HorizontalAlignment, verticalArrangement: Arrangement, modifiers = size) =>
    column([child], modifiers, { horizontalAlignment, verticalArrangement })
  const stage = box(
    [
      image(TICKET_ART, size, "contain"),
      layer(image(TICKET_DATE_LETTERS.path, [width(TICKET_DATE_LETTERS.width), height(TICKET_DATE_LETTERS.height)], "fill"), "start", "start"),
    ],
    size,
  )
  const place = ticketPanel(TICKET)
  const onPanel = [width(place.width), height(place.height)]
  const facing = box(
    [prizeFace(face, onPanel), layer(image(TICKET_HAND, [width(TICKET.hand), height(TICKET.hand)], "fill"), "start", "start", onPanel)],
    onPanel,
  )
  const panel = scratchPanel(facing, { card: TICKET, hand: TICKET.hand, won: face.won, reveal })
  const ticket = box(
    [
      scratchTicket(stage, { width: TICKET.width, height: TICKET.height, won: face.won, date: ticketDate(drawTimeSeconds), reveal }),
      column([spacer(place.y), row([horizontalSpacer(place.x), panel], "start", [])], size, { horizontalAlignment: "start", verticalArrangement: "start" }),
    ],
    size,
  )
  // The line of the design pads the ticket 8 points above and below.
  return column([spacer(8), scratchCardTouch(ticket, TICKET, SCRATCH_ACTION_ID), spacer(8)], [fill], { horizontalAlignment: "center" })
}

/** Why a ticket's button is greyed out. */
export type TicketClosed = "scratched" | "expired"

const TICKET_CLOSED_LABEL: Record<TicketClosed, string> = { scratched: "Scratched", expired: "Expired" }

function buttons(list: readonly ChatButton[] | undefined, closed: TicketClosed | null): RenderNode[] {
  return (list ?? []).flatMap(({ actionId, title }) => [
    spacer(GAP),
    closed ? doneButton(TICKET_CLOSED_LABEL[closed]) : button(title, actionId),
  ])
}

/** How a posted line is drawn: whether its ticket is closed, the colour of the art well, and what the host draws. */
export interface LineDraw {
  closed?: TicketClosed | null
  well?: ColorToken
  /** Whether the host draws materials. */
  materials?: boolean
  /** Whether the host takes touch, which the scratch card needs. */
  touch?: boolean
  /** The foil of a ticket coming off, since the scratch that cleared it. */
  reveal?: TicketReveal
}

// A ticket scratched before shows its prize as the reveal leaves it.
const SETTLED: TicketReveal = { played: 60 }

/** The tree for one posted line. A ticket whose prize the line carries is
 *  the scratch card on a host that draws materials and takes touch, and a
 *  line from before the cards is drawn as a card of its words and buttons,
 *  where `closed` greys a ticket's button. */
export function dailyDollarTree(line: ChatLine, draw: LineDraw = {}): RenderNode {
  const { closed = null, well = DARK_THEME_ART_WELL, materials = false, touch = false, reveal = null } = draw
  const card: DailyDollarCard | undefined = line.card
  if (materials && touch && card?.kind === "ticket" && card.prize !== undefined && closed !== "expired") {
    const face: TicketFace = card.prize === null ? { won: false } : { won: true, prize: card.prize }
    return scratchTicketCard(card.drawTimeSeconds, face, reveal ?? (closed === "scratched" ? SETTLED : null))
  }
  return artCard(card == null ? null : DAILY_DOLLAR_ART[card.kind], line.text, buttons(line.buttons, closed), well)
}
