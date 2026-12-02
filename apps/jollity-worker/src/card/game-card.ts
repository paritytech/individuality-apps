// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * The game card in the vocabulary of the host, with every face the one card
 * shows.
 *
 * It is pure, with a `GameSlot` in and a `RenderNode` out. The worker sends
 * the node through `toWire`. Anything visual added here must stay inside
 * render-node.ts, since the host cannot draw what those nodes cannot say.
 *
 * The faces come in two families, deliberately different.
 *
 * Before the game, the card is the Party clock of DIM2: a nested card in a
 * frame of the container colour, with a circle for each game left to
 * membership along the top. The words, and the button where there is one,
 * carry the state. Before the window opens the button is there in grey, so the
 * card holds its shape when it goes live. While the results are pending, the
 * glass well of a finished game counts down to the end of the votes, over the
 * votes on the player.
 *
 * After the game, the card is the results in the words of the native results
 * card. A new member gets the moment of the design. Everyone else gets the
 * layout of the missed card, with the verdict over the date in the grey box
 * and one sentence a line under it.
 *
 * The collectibles and the draw follow in boxes of their own, in the order of
 * the design. The draw is the won ticket, shown once the player has watched
 * the draw or at once while the prize can be claimed, and the card keeps
 * rendering as `payoff()` moves.
 */
import {
  background,
  box,
  bulletinImage,
  button,
  card,
  column,
  fill,
  flexibleSpacer,
  height,
  horizontalSpacer,
  image,
  nil,
  pad,
  row,
  slideToConfirm,
  spacer,
  text,
  touch,
  width,
  type TouchRegion,
  type ColorToken,
  type HorizontalAlignment,
  type Modifier,
  type RenderNode,
} from "./render-node"
import {
  ACTION_OPEN_GAME,
  ACTION_REGISTER,
  ACTION_USERNAME,
  ACTION_STASH,
  ACTION_TURN_ON_CAMERA,
} from "./actions"
import * as copy from "./copy"
import { COIN_ENTRANCE_SECONDS, COIN_STAGE, coinAmount, collectiblesRow, foil, gamesLeftStory, glassWell, membershipRing, mesh, prizeCoin, registerSlide, RING_NAME_CORE, SLIDE, SLIDE_WORDS_LEFT, type SlidePhase, RING_SWATCH, RING_SWATCHES, STORY_SWATCH, STORY_SWATCHES, type FlyIn, type MeshTone, type RingStory } from "./materials"
import { formatCountdown, formatGameDate, formatGameTime, formatPrize, formatPrizeAmount, formatSpokenTime, prizeUnit } from "./format"
import { JOIN_WINDOW_S, payoff, type GameResults, type GameSlot, type Payoff, type SlotCollectable } from "./game-slot"
import { claimRefusalWords } from "@jollity/protocol"
import { type ClaimFailure } from "@individuality/prize"
import { JOIN_LEAD_S } from "@individuality/sign-up/reminder"

/** The transient state of a card, whether a tap is in flight and the notice under it. */
export interface CardUi {
  busy: boolean
  notice: {
    text: string
    /** The host or the phone refuses the reminders of the game, which draws the bell line in the foot. */
    blocked?: true
    tone: "fg.secondary" | "fg.warning" | "fg.error"
    /** I'll be there stays greyed out and takes no tap while the notice holds */
    registerOff?: boolean
  } | null
  /** Set when the stored answer is a refusal, which draws the camera line. */
  camera?: "off"
}

export const IDLE_UI: CardUi = { busy: false, notice: null }

/**
 * The steps of a sign-up from the chat, in order.
 *
 * The name is the wait on the name link (./name-gate.ts), usually done before
 * the tap. The bind comes only for a lite person who needs one. The draws are the wait
 * for the prize draw to open, which the engine spends a block at a time, and
 * the sign is the proof and the signature the host asks for.
 */
export type SignupStep = "reminders" | "name" | "signer" | "route" | "bind" | "draws" | "sign"

const BELL_OFF = { path: "chat-card/bell-off.png", size: 16 }
const CAMERA_OFF = { path: "chat-card/camera-off.png", size: 16 }
// The ticket of a won draw is the rainbow of the design with a notch cut out
// of each side, baked by apps/jollity-app/scripts/bake-prize-ticket.mjs at the width of the
// card of the design and stretched to the width of this one.
const TICKET = { path: "chat-card/prize-ticket.png", height: 136 }
// The letters of the prize coin, which the card host cannot set in the type
// of the design, baked by apps/jollity-app/scripts/bake-coin-letters.mjs into
// an atlas the size of the stage of the coin, which its material reads.
const COIN_LETTERS = "chat-card/coin-letters.png"
// The host draws no icon, so the tick of a vote that is in is a picture,
// baked by apps/jollity-app/scripts/bake-vote-tick.mjs in the ink of the main
// surface, which does not follow a light theme.
const VOTE_TICK = { path: "chat-card/vote-tick.png", size: 16 }
// The CASH wordmark beside a won amount, as the app draws it (#431): the host
// draws text in its own typeface only, so it is baked by
// apps/jollity-app/scripts/bake-cash-wordmark.mjs as one line of the amount, and centred in
// the row it sits on the amount's baseline.
const CASH_WORDMARK = { path: "chat-card/cash-wordmark.png", width: 43, height: 32 }

const FOOT_TAP_WIDTH = 56
// Fits either line of a foot row on one line. iOS would wrap a line sized by
// its text beside a flexible spacer, and Android gives a filled one all the width.
const FOOT_LINE_WIDTH = 192
const BLOCKED_FOOT_PADDING = 8
const CIRCLE_HOLE = 10
const CIRCLE_RING = 2
const CIRCLE_DOT = 4
const CIRCLE_GAP = 5
// Six circles and the caption still fit one row on a 375pt iPhone, and the count says the rest.
const MAX_CIRCLES = 6
// Fits the count of games on one line at body.small on iOS, which measured about
// 133 with one digit and 141 with two, for the same reason as FOOT_LINE_WIDTH.
const GAMES_CAPTION_WIDTH = 168
const LIVE_DOT = 8
// The votes on the player show as tenths of the most that can come, so vote weights read as a share.
const VOTES_OF = 10
const VOTE_CIRCLE = 26
const VOTE_RING = 2

/**
 * A button beside a label rather than under it.
 *
 * It drops the fillWidth of the builder, so the host sizes the button to its
 * text instead of stretching it across the row.
 */
function compact(node: RenderNode): RenderNode {
  if (node.tag !== "Button") return node
  return {
    ...node,
    value: { ...node.value, modifiers: node.value.modifiers.filter((modifier) => modifier.tag !== "fillWidth") },
  }
}

function labelOverDate(label: RenderNode, date: RenderNode, alignment: HorizontalAlignment = "start"): RenderNode {
  return column([label, spacer(2), date], [], { horizontalAlignment: alignment })
}

/** The grey box of a game that is over, its label centred over the date it ended. */
function endedBox(label: string | RenderNode, endedAt: number): RenderNode {
  return column(
    [
      labelOverDate(
        typeof label === "string" ? text(label, { style: "body.medium.regular", color: "fg.primary" }) : label,
        text(formatGameDate(endedAt), { style: "title.medium.regular", color: "fg.primary" }),
        "center",
      ),
    ],
    [fill, pad(20), background("bg.surface.container", 24)],
    { horizontalAlignment: "center" },
  )
}

/** The card with its notice centred under the frame, where it does not crowd the row of the button. */
function withNotice(node: RenderNode, ui: CardUi): RenderNode {
  if (!ui.notice) return node
  return column([node, spacer(4), text(ui.notice.text, { style: "body.small.regular", color: ui.notice.tone })], [fill], {
    horizontalAlignment: "center",
  })
}

/** What a caller can change about the faces. */
export interface CardOptions {
  /**
   * A design exploration that shows a countdown to the game on the sign-up
   * face where the date is.
   *
   * Both looks are kept for now. Pick one and delete this, since the worker
   * never sets it.
   */
  registerCountdown?: boolean
  /** Where the claim of the prize of a results card stands. The worker sends
   *  it by itself, so the card has no Claim button and only says how it went. */
  claim?: ClaimUi
  /** Whether the full username of the player is set, which only the worker reads from the People chain. */
  nameSet?: boolean
  /** Whether the chain can take a username claim yet: the Membership key is in the people ring. */
  nameReady?: boolean
  /** Whether the host docks the card in the footer of the room, whose own padding takes the place of the gap under a card in the feed. */
  docked?: boolean
  /**
   * Whether the host draws a slide to confirm, so I'll be there is a slide
   * rather than a tap. The worker sets it only for a host it knows draws one
   * (`drawsSlideToConfirm` in src/renderer.ts); every other host gets the
   * I'll be there button, which sends the same action.
   */
  slide?: boolean
  /** Whether the host draws materials, so a won prize is the prize coin of the design rather than the ticket. */
  materials?: boolean
  /**
   * Whether the host takes the finger on a Touch node, so a card in the feed
   * of a host that also draws materials registers with the slide of the
   * design. A docked card keeps I'll be there, since the room footer draws
   * no materials and takes no touch.
   */
  touch?: boolean
  /** The pieces at the end of the row of a pending card that fly in, from `flyIn` of the pieces it shows. */
  flyIn?: FlyIn
  /** The seconds of the entrance of the prize coin already played when the tree is built, from `coinPlayed`. */
  coinPlayed?: number
}

/** The 24 under a card in the feed, the gap of the native results card. */
const FEED_GAP_HEIGHT = 24
// The host gives a message 370 pt on a 402 pt phone, where the card of the design is 354 wide.
const DESIGN_INSET = 8
const FEED_GAP: Modifier = { tag: "padding", value: [0, 0, FEED_GAP_HEIGHT, 0] }
const cardFrame = (docked: boolean | undefined): Modifier[] => (docked ? [fill] : [fill, FEED_GAP])

export interface ClaimUi {
  busy: boolean
  failure: ClaimFailure | null
  /** the error a refusal named, which it shows in words */
  refusal?: string
}

export function gameCardNode(slot: GameSlot, ui: CardUi, nowSeconds: number, options: CardOptions = {}): RenderNode {
  const frame = cardFrame(options.docked)
  switch (slot.kind) {
    case "cancelled":
      return column([endedBox(copy.GAME_CANCELLED, slot.startAt)], frame, { horizontalAlignment: "center" })

    // The worker posts a card per game, so no card is ever drawn without one.
    case "none":
      return nil()

    case "next":
      return openingSoon(slot.startAt, { gamesLeft: slot.gamesToMembership, counting: slot.counting, tone: "off" })

    case "register": {
      const blocked = ui.notice?.blocked === true
      const off = Boolean(ui.notice?.registerOff)
      const notice = ui.notice ? registerFoot(ui.notice) : undefined
      const date = options.registerCountdown ? formatCountdown(slot.startAt, nowSeconds) : formatGameTime(slot.startAt)
      if (slidesToRegister(options) && !blocked && !off)
        return partyClock([slideToRegister(date, ui.busy ? "pending" : "rest", ui.notice !== null)], {
          gamesLeft: slot.gamesToMembership,
          counting: slot.counting,
          foot: notice,
          bare: true,
        })
      // The slide stands in for the label, the time and the button: it says the
      // time on its second line. A blocked or greyed-out sign-up keeps the
      // button, whose look carries why, and the slide shows no fill of progress,
      // only the loading state of the host.
      if (options.slide === true && !blocked && !off)
        return partyClock(
          [
            slideToConfirm(copy.SLIDE_TO_REGISTER, ACTION_REGISTER, {
              secondaryText: date,
              confirmedText: copy.REGISTERED,
              accent: "fg.warning",
              loading: ui.busy,
            }),
          ],
          { gamesLeft: slot.gamesToMembership, counting: slot.counting, foot: notice, tone: "warning" },
        )
      if (ui.busy && !blocked && !off) {
        const progress = { gamesLeft: slot.gamesToMembership, counting: slot.counting }
        const face =
          slot.startAt - nowSeconds > JOIN_WINDOW_S
            ? seeYouSoon(slot.startAt, nowSeconds, { ...progress, tone: "success" })
            : leftToJoin(slot.startAt, nowSeconds, progress)
        return withNotice(face, ui)
      }
      return partyClock(
        [
          ...heading(copy.NEXT_GAME, date),
          spacer(12),
          off
            ? actionPill(copy.ILL_BE_THERE, "bg.surface.container", "fg.tertiary")
            : actionPill(copy.ILL_BE_THERE, "fg.warning", "bg.surface.main", ACTION_REGISTER),
        ],
        {
          gamesLeft: slot.gamesToMembership,
          counting: slot.counting,
          foot: notice && blocked && ui.camera === "off" ? [notice, cameraFoot(ui.busy)] : notice,
          footPadding: blocked ? BLOCKED_FOOT_PADDING : undefined,
          tone: off ? "off" : "warning",
        },
      )
    }

    // Before the join, a minute ahead of the start, the card counts down with
    // no button, to the moment the pill of the host counts to. Start playing
    // is the way in from then on.
    case "starting": {
      const progress = { gamesLeft: slot.gamesToMembership, counting: slot.counting }
      if (nowSeconds < slot.startAt - JOIN_LEAD_S) return withNotice(leftToJoin(slot.startAt, nowSeconds, progress), ui)
      return withNotice(
        partyClock(
          [
            ...heading(liveNow(), dateLine(slot.startAt, "fg.warning")),
            spacer(12),
            actionPill(copy.START_PLAYING, "fg.primary", "bg.surface.main", ACTION_OPEN_GAME),
          ],
          { ...progress, tone: "warning" },
        ),
        ui,
      )
    }

    case "registered":
      if (slidesToRegister(options))
        return withNotice(
          partyClock([slideToRegister(formatSpokenTime(slot.startAt, nowSeconds), "done")], {
            gamesLeft: slot.gamesToMembership,
            counting: slot.counting,
            foot: ui.camera === "off" ? cameraFoot(ui.busy) : undefined,
            bare: true,
          }),
          ui,
        )
      return withNotice(
        seeYouSoon(slot.startAt, nowSeconds, {
          gamesLeft: slot.gamesToMembership,
          counting: slot.counting,
          foot: ui.camera === "off" ? cameraFoot(ui.busy) : undefined,
          tone: "success",
        }),
        ui,
      )

    // The game after, where the chain lists one, since nothing is left to tap
    // for this one. Without it, Registration closed where the date was.
    case "closed":
      if (slot.nextStartAt !== undefined)
        return withNotice(openingSoon(slot.nextStartAt, { gamesLeft: slot.gamesToMembership, counting: slot.counting, tone: "off" }), ui)
      return withNotice(
        partyClock(heading(copy.NEXT_GAME, copy.REGISTRATION_CLOSED), { gamesLeft: slot.gamesToMembership, counting: slot.counting, off: true, tone: "off" }),
        ui,
      )

    // The box that says Game finished once the results land counts down to
    // the end of the votes, the votes on the player stand under it, and the
    // line under them says they are coming, over the still row of the
    // collectibles the votes have earned so far, which takes the gap under the
    // card, where the glow of a rare piece spills. The footer keeps to the box,
    // the votes and the line.
    case "pending": {
      const votingEnds = slot.resultsAt !== undefined && nowSeconds < slot.resultsAt ? formatCountdown(slot.resultsAt, nowSeconds) : null
      const earned = slot.earnedSoFar?.length && !options.docked ? slot.earnedSoFar : []
      return column(
        [
          votingEnds === null ? finishedWell(copy.RESULTS_PENDING) : finishedWell(copy.VOTING_ENDS_IN, votingEnds),
          spacer(4),
          ...(slot.votes ? [votesRow(slot.votes), spacer(8)] : []),
          earned.length
            ? stillCollectibles(copy.VOTES_COMING, earned, { below: FEED_GAP_HEIGHT, fly: options.flyIn })
            : text(copy.VOTES_COMING, { style: "body.medium.regular", color: "fg.secondary" }),
        ],
        options.docked ? frame : [fill, { tag: "padding", value: [0, DESIGN_INSET, earned.length ? 0 : FEED_GAP_HEIGHT, DESIGN_INSET] }],
        { horizontalAlignment: "center", verticalArrangement: "spaceBetween" },
      )
    }

    // Never registered and registered but no show read the same to the player.
    // Only a player whose report landed is told they played.
    // The verdict sits under the grey box, and the box keeps what comes next.
    case "missed": {
      // A non-member who never signed up neither failed nor owes a game, so
      // the card says only that the game went by, and only in the feed.
      if (slot.reason === "never-registered" && !slot.member && !slot.membershipPaused) {
        const missedLine = options.docked ? [] : [spacer(4), statusLine(copy.MISSED, "fg.secondary")]
        return column([endedBox(copy.GAME_ENDED, slot.endedAt), ...missedLine], frame, {
          horizontalAlignment: "center",
          verticalArrangement: "spaceBetween",
        })
      }
      const standing = slot.member && !slot.membershipPaused
      const [verdict, next] = standing
        ? memberMissedLines(slot.missesLeft, slot.reason === "not-passed")
        : missedLines(slot.membershipPaused, slot.gamesToMembership, slot.reason === "not-passed")
      const earned = slot.earned ? playedEarned(slot.earned) : []
      if ((standing || slot.membershipPaused) && !options.docked) {
        const story = placeStory(slot.membershipPaused ? "leaves" : slot.missesLeft === 0 ? "last" : "holds", options.materials ?? false)
        const lines = [lineBox(verdict), ...earned, ...(next === null ? [] : [spacer(4), lineBox(next)])]
        return endedLayout(copy.GAME_ENDED, slot.endedAt, lines, [], { docked: false, story: story ?? undefined })
      }
      return column(
        [
          endedBox(copy.GAME_ENDED, slot.endedAt),
          spacer(4),
          statusLine(verdict, "fg.secondary"),
          ...earned,
          ...(next === null ? [] : [statusLine(next, "fg.secondary")]),
        ],
        // 4 under the box and 24 below the card, the gaps of the native results card.
        frame,
        // Space between drops the default spacing iOS puts between the box and the lines.
        { horizontalAlignment: "center", verticalArrangement: "spaceBetween" },
      )
    }

    case "results":
      return resultsCard(slot.results, options.claim, options.nameSet, options.nameReady, options.docked, options.materials, options.coinPlayed)
  }
}

/**
 * A member the chain did not suspend is still a member, so the card warns
 * only when no miss is left. One who played reads the words of a member's
 * failed game, that this one got away.
 */
function memberMissedLines(missesLeft: number | null, played: boolean): [string, string | null] {
  const last = missesLeft === 0 ? copy.LAST_MISS : null
  return played ? [copy.GOT_AWAY, last ?? copy.NEXT_CHANCE] : [copy.MISSED, last]
}

function missedLines(membershipPaused: boolean, gamesToMembership: number | null, played: boolean): [string, string] {
  const next = membershipPaused
    ? played ? copy.PLAYED_PAUSED : copy.MISSED_PAUSED
    : gamesToMembership !== null && gamesToMembership > 0
      ? copy.MISSED_PLAY_N_MORE(gamesToMembership)
      : copy.PLAY_AGAIN
  if (played) return [copy.PLAYED_NOT_PASSED, next]
  return [membershipPaused ? copy.MISSED : copy.MISSED_OR_FAILED, next]
}

function playedEarned(count: number): RenderNode[] {
  return [
    statusLine(copy.PLAYED_EARNED(count), "fg.secondary"),
    statusLine(copy.PLAYED_CLAIM_IN_STASH(count), "fg.secondary"),
    spacer(8),
    button(copy.OPEN_STASH, ACTION_STASH, "secondary"),
    spacer(8),
  ]
}

/** The amount of a won draw, "$200" and the CASH wordmark; a build that names the prize anything else writes its word. */
function wonAmount(amountUsd: number, ink: ColorToken): RenderNode {
  if (prizeUnit() !== "CASH") return text(formatPrize(amountUsd), { style: "headline.large", color: ink })
  return row(
    [
      text(formatPrizeAmount(amountUsd), { style: "headline.large", color: ink }),
      horizontalSpacer(6),
      image(CASH_WORDMARK.path, [width(CASH_WORDMARK.width), height(CASH_WORDMARK.height)], "fill"),
    ],
    "center",
    [],
  )
}

/**
 * The won ticket of the chat design, dark text over the rainbow picture.
 *
 * The design sets the label at 12, the amount at 32 and the line at 16. The
 * host has no 32 or 16, so the card sets them at 12, 24 and 18.
 *
 * The label of the design reads "Prize draw" and then the draw, and the card
 * leaves the draw out.
 *
 * The design inks the text in `--fg-primary-inverted`, which is the surface
 * colour of its theme, zinc-950 on the dark one. No host token is a fixed
 * dark, and `bg.surface.main` is the surface colour of the host theme, so it
 * follows the design on a light theme too.
 */
function wonTicket(amountUsd: number): RenderNode {
  const ink: ColorToken = "bg.surface.main"
  const lines = column(
    [
      text(copy.PRIZE_DRAW, { style: "body.medium.regular", color: ink }),
      spacer(12),
      wonAmount(amountUsd, ink),
      spacer(12),
      text(copy.YOU_WON, { style: "title.medium.regular", color: ink }),
    ],
    [fill, { tag: "padding", value: [16, 20, 16, 20] }],
    { horizontalAlignment: "center", verticalArrangement: "spaceBetween" },
  )
  return foil(box([image(TICKET.path, [fill, height(TICKET.height)], "fill"), lines], [fill]))
}

/**
 * The results, in the words of the native results card.
 *
 * A new member gets the moment of the design. Everyone else gets the verdict
 * over the date in the grey box and one sentence a line under it: a standing
 * member who passed is told of the membership, one who did not that this one
 * got away, and a non-member reads the lines of the missed card, since
 * native says the same for a miss and a fail.
 */
export function resultsCard(
  results: GameResults,
  claim?: ClaimUi,
  nameSet = false,
  nameReady = false,
  docked = false,
  materials = false,
  coinPlayed = 0,
): RenderNode {
  const sheet = drawSheet(results, payoff(results), claim, materials ? { coinPlayed } : null)
  const { member, justBecameMember, gamesToMembership } = results.membership
  if (justBecameMember) return newMemberCard(results, sheet, nameSet, nameReady, docked)
  const ended = { docked }
  if (member) {
    return results.passed
      ? endedCard(results, copy.GAME_FINISHED, [copy.GOT_MEMBERSHIP], sheet, ended)
      : endedCard(results, copy.GAME_ENDED, [copy.GOT_AWAY, copy.NEXT_CHANCE], sheet, { docked, story: placeStory("holds", materials) ?? undefined })
  }
  if (!results.passed) return endedCard(results, copy.GAME_ENDED, missedLines(false, gamesToMembership, true), sheet, ended)
  if (gamesToMembership === null || gamesToMembership <= 0) return endedCard(results, copy.GAME_FINISHED, [copy.PLAY_AGAIN], sheet, ended)
  const story = gamesStory(gamesToMembership, true, materials)
  return endedCard(results, copy.GAME_FINISHED, [copy.N_MORE_TO_MEMBER(gamesToMembership)], sheet, { docked, story })
}

/**
 * The card of a game that is over, as the Extended worker look of the chat design has it.
 *
 * The verdict sits over the date in the glass well, the lines stand under the
 * well, then the story that acts them out when there is one, the
 * collectibles still in a row, and the draw. The card is inset to the 354
 * points of the design, and the row takes the gap under the card when it
 * comes last, since the glow of a rare piece spills into it.
 */
function endedCard(results: GameResults, verdict: string, lines: string[], sheet: RenderNode[], options: { docked: boolean; story?: RenderNode }): RenderNode {
  const rowLast = sheet.length === 0 && earnedPieces(results).length > 0 && earnedCount(results) !== 0
  const earned = earnedRow(results, rowLast && !options.docked ? FEED_GAP_HEIGHT : 0)
  const boxes = lines.flatMap((line, index) => (index ? [spacer(4), lineBox(line)] : [lineBox(line)]))
  return endedLayout(verdict, results.endedAt, boxes, [...(earned ? [spacer(4), earned] : []), ...sheet], { ...options, rowLast })
}

/**
 * The verdict over the date in the glass well, the lines under it, the story
 * that acts them out when there is one, then what comes `after`, inset to the
 * 354 points of the design. `rowLast` leaves the gap under the card to a still
 * row that comes last.
 */
function endedLayout(verdict: string, endedAt: number, lines: RenderNode[], after: RenderNode[], options: { docked: boolean; story?: RenderNode; rowLast?: boolean }): RenderNode {
  const gap = options.docked ? 0 : FEED_GAP_HEIGHT
  return column(
    [
      finishedWell(verdict, formatGameDate(endedAt)),
      spacer(4),
      ...lines,
      ...(options.story ? [spacer(4 + STORY_MARGIN), options.story, spacer(STORY_MARGIN)] : []),
      ...after,
    ],
    options.docked ? [fill] : [fill, { tag: "padding", value: [0, DESIGN_INSET, options.rowLast ? 0 : gap, DESIGN_INSET] }],
    { horizontalAlignment: "center", verticalArrangement: "spaceBetween" },
  )
}

/** A line under the well, in the 20 point line box of the design, which the host would set a few points shorter. */
function lineBox(line: string): RenderNode {
  return column([text(line, { style: "body.medium.regular", color: "fg.secondary" })], [fill, height(STILL_ROW.line)], {
    horizontalAlignment: "center",
    verticalArrangement: "center",
  })
}

/** How many collectibles a game earned, from the claims, or null until they are counted. */
const earnedCount = (results: GameResults): number | null => results.earned ?? results.collectables?.length ?? null

/** The pieces a game earned whose pictures are read. */
const earnedPieces = (results: GameResults): SlotCollectable[] => results.collectables ?? []

/**
 * What a game earned, under the lines: the count over the pieces still in a
 * row, or the count alone until the pictures are read, and nothing for a game
 * that earned nothing or whose count is not read yet. `below` is the gap under
 * the card, which the row takes when it comes last.
 */
function earnedRow(results: GameResults, below: number): RenderNode | null {
  const count = earnedCount(results)
  if (!count) return null
  const pieces = earnedPieces(results)
  if (!pieces.length) return lineBox(copy.EARNED_COLLECTIBLES(count))
  return stillCollectibles(copy.EARNED_COLLECTIBLES(count), pieces, { below })
}

/** The margin the design keeps above and below a story, beside the 4 between the children of the card. */
const STORY_MARGIN = 8

/** The stage of the games to membership, as tall as the design draws it. */
const GAMES_STAGE = 64

/** The circles of the games stage: 20 points across with a 2 point line, 30 points apart from middle to middle. */
const GAMES_CIRCLE = { side: 20, line: 2, apart: 30 }

/**
 * The games still between the player and membership acting out the game just
 * played, the `games` story of the design: `counted`, the first circle fills
 * orange and stays, otherwise it starts to fill and drains away. A host that
 * draws no materials gets the circles as the story ends.
 *
 * `left` is the games to go after this one, so a counted game draws one circle more.
 */
export function gamesStory(left: number, counted: boolean, materials: boolean): RenderNode {
  if (!materials) return gamesAtRest(left, counted)
  const swatches = row(
    STORY_SWATCHES.map((color) => column([], [width(STORY_SWATCH), height(STORY_SWATCH), background(color, 0)])),
    "spaceBetween",
    [width(STORY_SWATCH * STORY_SWATCHES.length), height(STORY_SWATCH)],
  )
  const stage = column([swatches], [fill, height(GAMES_STAGE)], { horizontalAlignment: "start", verticalArrangement: "start" })
  return gamesLeftStory(stage, { left, counted })
}

/**
 * The circles of the games story as it ends, the first filled when the game counted.
 *
 * The host draws a border outside the shape, so a circle is a padded hole in
 * the colour of the chat around which its line shows.
 */
function gamesAtRest(left: number, counted: boolean): RenderNode {
  const { side, line, apart } = GAMES_CIRCLE
  const outer = side + line
  const hole = side - line
  const open = () => column([column([spacer(hole)], [width(hole), height(hole), background("bg.surface.main", hole / 2)])], [pad(line), background("fg.secondary", outer / 2)])
  const circles = Array.from({ length: left + (counted ? 1 : 0) }, (_, index) => (index === 0 && counted ? filledDot(outer, "fg.warning") : open()))
  return column([inline(circles.flatMap((node, index) => (index ? [horizontalSpacer(apart - outer), node] : [node])))], [fill, height(GAMES_STAGE)], {
    horizontalAlignment: "center",
    verticalArrangement: "center",
  })
}

/**
 * The card of a game that made the player a member, as the Extended worker look of the chat design has it.
 *
 * Game finished over the date in the grey box, the membership a line under it,
 * then the ring of members closing around the player, with the name in its
 * middle, the collectibles still in a row under it, and the prize draw last when there is one. Until the
 * people ring holds the member's key the name cannot be claimed, so the middle
 * says the membership is finishing, and once the full username is set it says so.
 * The row takes the gap under the card when it comes last, as on the other cards.
 */
function newMemberCard(results: GameResults, sheet: RenderNode[], nameSet: boolean, nameReady: boolean, docked: boolean): RenderNode {
  const rowLast = sheet.length === 0 && earnedPieces(results).length > 0 && earnedCount(results) !== 0
  return column(
    [
      finishedWell(copy.GAME_FINISHED, formatGameDate(results.endedAt)),
      spacer(4),
      text(copy.GOT_MEMBERSHIP, { style: "body.medium.regular", color: "fg.secondary" }),
      spacer(12),
      ringStage(nameSet, nameReady),
      spacer(12),
      newMemberCollectibles(results, rowLast && !docked ? FEED_GAP_HEIGHT : 0),
      ...sheet,
    ],
    rowLast ? [fill] : cardFrame(docked),
    { horizontalAlignment: "center", verticalArrangement: "spaceBetween" },
  )
}

/** The grey box of a finished game, a glass well as tall as the design draws it. */
const FINISHED_WELL = { height: 132, radius: 24 }

/** The line boxes of the label and the line of the well, as tall as the design sets them, which the host would set a few points shorter. */
const WELL_LINES = { label: 20, line: 24 }

/** The well with its label over its line, a date or a countdown, or the label alone. */
function finishedWell(label: string, line?: string): RenderNode {
  const inner = FINISHED_WELL.height - 40
  const inBox = (node: RenderNode, tall: number) => column([node], [fill, height(tall)], { horizontalAlignment: "center", verticalArrangement: "center" })
  const words = inBox(text(label, { style: "body.medium.regular", color: "fg.primary" }), WELL_LINES.label)
  const box = column(
    [line === undefined ? words : labelOverDate(words, inBox(text(line, { style: "title.medium.regular", color: "fg.primary" }), WELL_LINES.line), "center")],
    [fill, height(inner), pad(20), background("bg.surface.container", FINISHED_WELL.radius)],
    { horizontalAlignment: "center", verticalArrangement: "center" },
  )
  return glassWell(box, FINISHED_WELL)
}

/** The height of the stage the ring of a new member card closes on. */
const RING_STAGE = 208

/** The side of the middle of the ring, which the design draws 38 points inside four fifths of the stage. */
const RING_CORE = 128

/** The whole of a Touch node, in the per mille its regions are given in. */
const WHOLE: TouchRegion = { x: 0, y: 0, width: 1000, height: 1000 }

/**
 * The ring of members over a stage that holds the words of its middle.
 *
 * The middle takes the tap on the name, as the button of the design does. A
 * host that takes touch sends it from the Touch node over the middle. Any
 * other host gets the clear button under it, which lies outside the Materials
 * node, since iOS hides the children of a drawn Materials node from taps.
 */
function ringStage(nameSet: boolean, nameReady: boolean): RenderNode {
  const offered = nameReady && !nameSet
  const words = nameSet ? copy.NAME_UPGRADED : nameReady ? copy.MEMBER_NAME : copy.NAME_PENDING
  const middle = column(
    words.map((line) => text(line, { style: "body.medium.regular", color: offered ? "fg.secondary" : "fg.tertiary" })),
    [fill],
    { horizontalAlignment: "center", verticalArrangement: "spaceBetween" },
  )
  const ring = membershipRing(box([middle, ringSwatches()], [fill, height(RING_STAGE)], "centerStart"), { story: "join", pulse: !nameSet, core: RING_NAME_CORE })
  if (!offered) return ring
  const name = box([button(NAME_TAP_AREA, ACTION_USERNAME, "text")], [width(RING_CORE), height(RING_CORE)])
  return box([ring, touch([{ region: WHOLE, action: ACTION_USERNAME }], name)], [fill, height(RING_STAGE)])
}

/** The colours of the ring, which its stage holds at the start of its middle row. */
function ringSwatches(): RenderNode {
  return row(
    RING_SWATCHES.map((color) => column([], [width(RING_SWATCH), height(RING_SWATCH), background(color, 0)])),
    "spaceBetween",
    [width(RING_SWATCH * RING_SWATCHES.length), height(RING_SWATCH)],
  )
}

/**
 * The ring of members acting out a story of `membershipRing` on a stage as
 * tall as the design draws it, with nothing in its middle. A touch plays it
 * again once it has played out. A host that draws no materials gets no story.
 */
export function placeStory(story: RingStory, materials: boolean): RenderNode | null {
  if (!materials) return null
  return membershipRing(box([ringSwatches()], [fill, height(RING_STAGE)], "centerStart"), { story, pulse: false, core: 0 })
}

/**
 * The collectibles of a new member card: the count over the pieces still in
 * a row, the count alone until the chest is read, and the box that says so for
 * a game that earned nothing.
 */
function newMemberCollectibles(results: GameResults, below: number): RenderNode {
  const count = earnedCount(results)
  if (count === 0) return noRewardsBox()
  const pieces = earnedPieces(results)
  if (!pieces.length) return text(copy.EARNED_COLLECTIBLES(count), { style: "body.medium.regular", color: "fg.secondary" })
  return stillCollectibles(copy.EARNED_COLLECTIBLES(count), pieces, { below })
}

/**
 * The still row of the design: 64 pt pieces 12 pt apart, centred under the
 * line over them, wrapping as the 354 pt card of the design wraps them, four
 * to a row.
 */
export const STILL_ROW = { side: 64, gap: 12, width: 354, pad: 8, line: 20, lineGap: 8 }

/** How many pieces each row of the still row holds, in order. */
export function stillRows(count: number): number[] {
  const perRow = Math.max(1, Math.floor((STILL_ROW.width + STILL_ROW.gap) / (STILL_ROW.side + STILL_ROW.gap)))
  return Array.from({ length: Math.ceil(count / perRow) }, (_, index) => Math.min(perRow, count - index * perRow))
}

/**
 * A line with the collectibles of a card still in a row under it, as the
 * cards of the design show what a game earned, with the amber glow behind a
 * rare piece.
 *
 * The line sits in the 20 pt line box of the design, which the host would
 * set a few points shorter. The glow and the orbs of a fly-in spill over the
 * line, so the stage holds it, and `below` is the empty room under the row
 * the card would otherwise leave, which the stage takes over for the same
 * reason. `fly` flies in the last pieces of the row.
 */
export function stillCollectibles(line: string, collectables: SlotCollectable[], room: { below?: number; fly?: FlyIn } = {}): RenderNode {
  const { side, gap, pad: rowPad, line: lineHeight, lineGap } = STILL_ROW
  const top = lineHeight + lineGap + rowPad
  const bottom = rowPad + (room.below ?? 0)
  const counts = stillRows(collectables.length)
  let start = 0
  const rows = counts.map((count, index) => {
    const pieces = collectables.slice(start, start + count).map((collectable) =>
      collectable.image ? bulletinImage(collectable.image, [width(side), height(side)], "contain") : horizontalSpacer(side),
    )
    start += count
    const children = pieces.flatMap((piece, at) => (at ? [horizontalSpacer(gap), piece] : [piece]))
    const pieceRow = row(children, count === 1 ? "center" : "spaceBetween", [width(count * side + (count - 1) * gap), height(side)])
    return index ? [spacer(gap), pieceRow] : [pieceRow]
  })
  const words = column([text(line, { style: "body.medium.regular", color: "fg.secondary" })], [fill, height(lineHeight)], {
    horizontalAlignment: "center",
    verticalArrangement: "center",
  })
  const stageHeight = top + counts.length * side + (counts.length - 1) * gap + bottom
  const stage = column([words, spacer(top - lineHeight), ...rows.flat(), spacer(bottom)], [fill, height(stageHeight)], {
    horizontalAlignment: "center",
    verticalArrangement: "spaceBetween",
  })
  return collectiblesRow(stage, {
    height: stageHeight,
    side,
    gap,
    top,
    pad: rowPad,
    perRow: counts[0] ?? 1,
    rare: collectables.map((collectable) => collectable.rarity === "rare"),
    ...(room.fly ? { fly: room.fly } : {}),
  })
}

/** The pieces a pending card shows, in its order, how many at the end joined last, and when they joined, in ms. */
export interface ShownPieces {
  pieces: SlotCollectable[]
  incoming: number
  since: number
}

const pieceKey = (piece: SlotCollectable) => piece.image ?? piece.name

/**
 * The pieces a pending card shows once `pieces` are read at `nowMs`: the
 * ones it showed before keep their places and the new ones join the end,
 * where they fly in. The first row a card shows has nothing to fly in, as in
 * the design, where only a piece that joins a row on screen flies.
 */
export function showPieces(shown: ShownPieces | undefined, pieces: SlotCollectable[], nowMs: number): ShownPieces {
  if (!shown?.pieces.length) return { pieces, incoming: 0, since: nowMs }
  const left = [...pieces]
  const kept = shown.pieces.flatMap((piece) => {
    const at = left.findIndex((candidate) => pieceKey(candidate) === pieceKey(piece))
    return at < 0 ? [] : left.splice(at, 1)
  })
  if (left.length) return { pieces: [...kept, ...left], incoming: left.length, since: nowMs }
  return kept.length === shown.pieces.length ? shown : { pieces: kept, incoming: 0, since: nowMs }
}

/** How long a fly-in of `incoming` pieces plays, as CollectiblesRow.jsx of the design times it: the last orb lands, then pops out for 0.8 s. */
export const flyInSeconds = (incoming: number) => 0.6 + 0.24 * (incoming - 1) + 0.95 + 0.8

/** Whether the card of `slot` draws the prize coin on a host that draws materials. */
export function showsPrizeCoin(slot: GameSlot): boolean {
  if (slot.kind !== "results") return false
  const remaining = payoff(slot.results)
  const amountUsd = remaining.draw === "members-only" ? null : wonAmountUsd(slot.results, remaining)
  return amountUsd !== null && coinEngraves(amountUsd) !== null
}

/** The seconds of its entrance a prize coin a card first showed at `sinceMs` has played at `nowMs`, up to the whole entrance, after which the tree stays the same. */
export const coinPlayed = (sinceMs: number, nowMs: number) => Math.min(COIN_ENTRANCE_SECONDS, Math.max(0, (nowMs - sinceMs) / 1000))

/** The fly-in a pending card draws at `nowMs`, until its last piece has landed and popped out. */
export function flyIn(shown: ShownPieces, nowMs: number): FlyIn | undefined {
  const played = (nowMs - shown.since) / 1000
  return shown.incoming > 0 && played < flyInSeconds(shown.incoming) ? { incoming: shown.incoming, played } : undefined
}

/** The box of a new member card whose game earned nothing, in the words of the native results card. */
function noRewardsBox(): RenderNode {
  return column([text(copy.NO_REWARDS, { style: "body.medium.regular", color: "fg.primary" })], [fill, pad(16), background("bg.surface.container", 20)], {
    horizontalAlignment: "center",
    verticalArrangement: "spaceBetween",
  })
}

/**
 * The amount of a won draw once the draw is watched, claimable, claimed or over, and null before.
 *
 * It is null for a draw still ahead, for a held draw not yet watched, for a
 * lost one, without a ticket, and for a win the chain will not pay the
 * player: the card never says they won what they cannot have.
 */
function wonAmountUsd(results: GameResults, remaining: Payoff): number | null {
  const prize = results.prize
  if (!prize?.won) return null
  switch (remaining.draw) {
    case "claim":
    case "claimed":
    case "revealed":
      return prize.amountUsd
    default:
      return null
  }
}

/**
 * The prize part of the card: the won prize 4 under what comes before it, with
 * where its claim stands under it, or the lines of a player the chain will not
 * pay, or nothing. On a host that draws materials, `coin` is the clock of the
 * coin of the design, which is the prize, and on any other host the ticket is.
 */
function drawSheet(results: GameResults, remaining: Payoff, claim: ClaimUi | undefined, coin: { coinPlayed: number } | null): RenderNode[] {
  if (remaining.draw === "members-only") return notEligibleLines()
  const amountUsd = wonAmountUsd(results, remaining)
  if (amountUsd === null) return []
  const sheet = coin ? coinSheet(amountUsd, remaining, coin.coinPlayed, claim) : null
  if (sheet) return sheet
  const ticket = wonTicket(amountUsd)
  if (remaining.draw === "claimed") return [spacer(4), ticket, spacer(8), statusLine(copy.CLAIMED, "fg.secondary")]
  return [spacer(4), ticket, ...(remaining.draw === "claim" && claim ? claimStatus(claim) : [])]
}

/**
 * The prize coin of the Extended worker look: You won the prize over the coin,
 * and where its claim stands under it, or null for a prize the coin cannot
 * engrave, which keeps the ticket.
 *
 * The design sets the line 12 over the coin, says that the claim is under way
 * in 12 tertiary right under it, says nothing once it landed, and leaves 8
 * below. The host draws the line shorter than the 20 of the design, so the
 * coin goes 13 under it, which puts it as far under the letters as the 8 of
 * the design does. A claim that did not land says so in the words of the
 * ticket.
 */
function coinSheet(amountUsd: number, remaining: Payoff, played: number, claim?: ClaimUi): RenderNode[] | null {
  const amount = coinEngraves(amountUsd)
  if (amount === null) return null
  const stage = image(COIN_LETTERS, [width(COIN_STAGE), height(COIN_STAGE)], "fill")
  const coin = [spacer(4), text(copy.YOU_WON, { style: "body.medium.regular", color: "fg.secondary" }), spacer(13), prizeCoin(stage, amount, played)]
  if (remaining.draw !== "claim" || !claim) return [...coin, spacer(8)]
  if (claim.busy) return [...coin, text(copy.CLAIMING, { style: "body.small.regular", color: "fg.tertiary" }), spacer(8)]
  return [...coin, ...(claim.failure ? claimStatus(claim) : [spacer(8)])]
}

/** The amount as the prize coin engraves it, or null for a prize the coin cannot show, which keeps the ticket. */
const coinEngraves = (amountUsd: number) => (prizeUnit() === "CASH" ? coinAmount(amountUsd) : null)

/** Why there is no prize for this player: one sentence a line, as the missed card has them. */
function notEligibleLines(): RenderNode[] {
  return [spacer(8), statusLine(copy.NOT_ELIGIBLE, "fg.secondary"), statusLine(copy.MEMBERS_ONLY, "fg.secondary")]
}

const statusLine = (line: string, color: "fg.secondary" | "fg.error") => text(line, { style: "body.medium.regular", color })

const CLAIM_NOTICE: Record<Exclude<ClaimFailure, "refused">, string> = {
  cancelled: copy.CLAIM_CANCELLED,
  failed: copy.CLAIM_FAILED,
}

/**
 * Where the worker's claim stands, under the won ticket: under way, or why it
 * did not land. A refusal is the chain's last word; any other failure leaves
 * the claim to the app's draw screen, which sends it by itself too.
 */
function claimStatus(claim: ClaimUi): RenderNode[] {
  if (claim.busy) return [spacer(8), statusLine(copy.CLAIMING, "fg.secondary")]
  if (!claim.failure) return []
  if (claim.failure === "refused") return [spacer(8), statusLine(claimRefusalWords(claim.refusal ?? ""), "fg.error")]
  return [spacer(8), statusLine(CLAIM_NOTICE[claim.failure], "fg.error"), statusLine(copy.CLAIM_IN_APP, "fg.secondary")]
}

/** The same node pinned to a width, with one modifier added to its own. */
/**
 * A pill of the registration design, a label on a colour.
 *
 * The iOS host draws a button white, grey or clear, always with light text on
 * a colour and 12px corners. The orange Register of the design with its dark
 * label is therefore this pill, and a clear button laid over it takes the tap.
 */
/**
 * The label of the clear button over a pill.
 *
 * iOS takes a tap only where a clear button draws its label, so the label is
 * spaces that cover most of the pill rather than nothing.
 */
const TAP_AREA = " ".repeat(28)
/** The same for the button across the slab, about 261pt of spaces, so the ends of a wider pill take no tap on iOS. */
const ACTION_TAP_AREA = " ".repeat(60)
/** The same for the name in the middle of the ring of a new member card, about as wide as its words. */
const NAME_TAP_AREA = " ".repeat(26)

/**
 * The Party clock of the design: a nested card in a frame of the container
 * colour, a circle for each game still between a candidate and membership
 * along the top of the frame, and a line in its foot when there is one.
 *
 * The frame carries no state colour: the words and the button of the card
 * do. A member, or a player whose games are unknown, gets no circles.
 */
function partyClock(
  content: RenderNode[],
  options: {
    gamesLeft?: number | null
    caption?: (count: number) => string
    counting?: boolean
    off?: boolean
    foot?: RenderNode | RenderNode[]
    footPadding?: number
    /** The tone of the moving gradient under the card, and none for a card with no gradient. */
    tone?: MeshTone
    /** Whether the content draws its own slab, with no padding and no surface round it. */
    bare?: boolean
  } = {},
): RenderNode {
  const games = options.gamesLeft ? gamesRow(options.gamesLeft, options) : null
  const slab = options.bare
    ? column(content, [fill], { horizontalAlignment: "start", verticalArrangement: "spaceBetween" })
    : column(content, [fill, pad(16), background("bg.surface.nested", 20)], { horizontalAlignment: "start", verticalArrangement: "spaceBetween" })
  const foot = options.foot ? column([options.foot].flat(), [fill, pad(options.footPadding ?? 12)], { horizontalAlignment: "start" }) : null
  const clock = column([games, slab, foot].filter((node) => node !== null), [fill, pad(4), background("bg.surface.container", 24)], {
    horizontalAlignment: "start",
    verticalArrangement: "spaceBetween",
  })
  return options.tone ? mesh(clock, options.tone) : clock
}

/** The slab of the countdown to the join, and the line boxes of its label and its time, as the design sets them. */
const COUNTDOWN_SLAB = { height: 82, radius: 20, inset: 20, label: 22, gap: 2, line: 36 }

/**
 * The light lines and the sheen of the glass of the slab, baked by
 * apps/jollity-app/scripts/bake-dock-glass.mjs, since the room footer of the
 * iOS host draws a Materials node plain.
 */
const DOCK_GLASS = {
  left: { path: "chat-card/dock-glass-left.png", width: 130 },
  middle: "chat-card/dock-glass-middle.png",
  right: { path: "chat-card/dock-glass-right.png", width: 24 },
}

/**
 * The countdown to the join: the circles of the games left over a glass slab
 * with Left to join over the time, and no frame round them.
 */
function leftToJoin(startAt: number, nowSeconds: number, progress: { gamesLeft?: number | null; counting?: boolean }): RenderNode {
  const countdown = formatCountdown(startAt - JOIN_LEAD_S, nowSeconds)
  const { height: tall, radius, inset, label, gap, line } = COUNTDOWN_SLAB
  const inBox = (node: RenderNode, boxHeight: number) => column([node], [fill, height(boxHeight)], { horizontalAlignment: "start", verticalArrangement: "center" })
  const words = column(
    [
      inBox(text(copy.LEFT_TO_JOIN, { style: "body.large.regular", color: "fg.secondary" }), label),
      spacer(gap),
      inBox(text(countdown, { style: "headline.large", color: "fg.primary" }), line),
    ],
    [fill, height(label + gap + line), { tag: "padding", value: [(tall - label - gap - line) / 2, inset, (tall - label - gap - line) / 2, inset] }],
    { horizontalAlignment: "start", verticalArrangement: "spaceBetween" },
  )
  const { left, middle, right } = DOCK_GLASS
  const slab = column([spacer(tall)], [fill, height(tall), background("bg.surface.container", radius)])
  const lines = column([image(middle, [fill, height(tall)], "fill")], [fill, height(tall), { tag: "padding", value: [0, right.width, 0, left.width] }])
  const leftEnd = box([image(left.path, [width(left.width), height(tall)], "fill")], [fill, height(tall)], "centerStart")
  const rightEnd = box([image(right.path, [width(right.width), height(tall)], "fill")], [fill, height(tall)], "centerEnd")
  const games = progress.gamesLeft ? gamesRow(progress.gamesLeft, { caption: copy.GAMES_LEFT, counting: progress.counting }) : null
  return column([games, box([slab, lines, leftEnd, rightEnd, words], [fill])].filter((node) => node !== null), [fill, pad(4)], {
    horizontalAlignment: "start",
    verticalArrangement: "spaceBetween",
  })
}

/**
 * Whether the card registers with the slide of the design, in the feed of a
 * host that draws materials and takes the finger. The slide lands on the
 * plain card of a registered player, which such a host draws on the slab of
 * the slide, with no gradient under it.
 */
function slidesToRegister(options: CardOptions): boolean {
  return options.materials === true && options.touch === true && options.docked !== true
}

/**
 * The line boxes of the label of the slide, 22 tall and 4.6 apart, as the
 * design sets them, how far the host sets its letters lower in a line box than
 * the design does, which the base takes back, and how far right of
 * Registering the base holds the date as it reads at rest.
 */
const SLIDE_LINES = { line: 22, gap: 4.6, rightAtRest: 16, hostDrop: 2, held: 136 }

/**
 * How much the material grows each line of the slide so its letters stand as
 * tall as the type of the design: Slide to register, Registering and the date
 * while the sign-up runs are 18 point regular, set in body.large.regular, the
 * date at rest is 18 point semibold, set in title.medium.regular, and See you
 * soon is 16 point, which body.large.regular already is.
 */
export const SLIDE_GROW = { regular: 1.125, date: 1.1, label: 1 }

/**
 * The slide to register of the chat design, over the words it moves: Slide to
 * register over the date at rest, Registering over the date while the sign-up
 * runs, and See you soon over the start time in words once the player is in,
 * the swatch of the track at the top left. `again` is a slide back at rest after a refusal.
 */
function slideToRegister(date: string, phase: SlidePhase, again = false): RenderNode {
  const { line, gap, rightAtRest, hostDrop, held } = SLIDE_LINES
  const left = SLIDE_WORDS_LEFT[phase === "pending" ? "gone" : phase]
  const inBox = (node: RenderNode, from = 0) =>
    column([node], [fill, height(line), { tag: "padding", value: [0, 0, 0, from] }], { horizontalAlignment: "start", verticalArrangement: "center" })
  const regular = (words: string) => text(words, { style: "body.large.regular", color: "fg.primary" })
  const atRest = text(date, { style: "title.medium.regular", color: "fg.primary" })
  const first =
    phase === "done"
      ? inBox(text(copy.SEE_YOU_SOON, { style: "body.large.regular", color: "fg.success" }))
      : phase === "pending"
        ? box([inBox(regular(copy.REGISTERING)), inBox(atRest, held)], [fill, height(line)], "centerStart")
        : inBox(regular(copy.SLIDE_TO_REGISTER))
  const second = inBox(phase === "pending" ? regular(date) : atRest)
  const swatch = 2
  const above = (SLIDE.height - 2 * line - gap) / 2
  const words = column(
    [first, spacer(gap), second],
    [fill, height(2 * line + gap), { tag: "padding", value: [above - swatch - hostDrop, rightAtRest, above + hostDrop, left] }],
    { horizontalAlignment: "start", verticalArrangement: "spaceBetween" },
  )
  const track = column([], [width(swatch), height(swatch), background("bg.surface.nested", 0)])
  const base = column([track, words], [fill, height(SLIDE.height)], { horizontalAlignment: "start", verticalArrangement: "spaceBetween" })
  const grow: [number, number] = [phase === "done" ? SLIDE_GROW.label : SLIDE_GROW.regular, phase === "pending" ? SLIDE_GROW.regular : SLIDE_GROW.date]
  return registerSlide(base, { phase, grow, action: ACTION_REGISTER, again, held: phase === "pending" ? { left: left + held, grow: SLIDE_GROW.date } : undefined })
}

/** The label over the big line of the card, a date, a countdown or a verdict. */
function heading(label: string | RenderNode, line: string | RenderNode): RenderNode[] {
  return [
    typeof label === "string" ? text(label, { style: "body.large.regular", color: "fg.secondary" }) : label,
    spacer(2),
    typeof line === "string" ? text(line, { style: "title.medium.regular", color: "fg.primary" }) : line,
  ]
}

function openingSoon(startAt: number, options: Parameters<typeof partyClock>[1]): RenderNode {
  return partyClock([...heading(copy.NEXT_GAME, dateLine(startAt)), spacer(12), actionPill(copy.OPENING_SOON, "bg.surface.container", "fg.tertiary")], options)
}

function seeYouSoon(startAt: number, nowSeconds: number, options: Parameters<typeof partyClock>[1]): RenderNode {
  return partyClock(heading(text(copy.SEE_YOU_SOON, { style: "body.large.regular", color: "fg.success" }), formatSpokenTime(startAt, nowSeconds)), options)
}

function votesRow(votes: { received: number; most: number }): RenderNode {
  const tenthsIn = votes.most > 0 ? Math.min(VOTES_OF, Math.floor((votes.received * VOTES_OF) / votes.most)) : 0
  return row(Array.from({ length: VOTES_OF }, (_, i) => (i < tenthsIn ? voteIn() : voteToCome())))
}

function voteToCome(): RenderNode {
  const hole = VOTE_CIRCLE - 2 * VOTE_RING
  return column([column([spacer(hole)], [width(hole), height(hole), background("bg.surface.main", hole / 2)])], [
    pad(VOTE_RING),
    background("fg.tertiary", VOTE_CIRCLE / 2),
  ])
}

function voteIn(): RenderNode {
  return box([filledDot(VOTE_CIRCLE, "fg.warning"), image(VOTE_TICK.path, [width(VOTE_TICK.size), height(VOTE_TICK.size)], "fill")])
}

/** The date of a game, in the size of every line under the label. */
function dateLine(startAt: number, color: ColorToken = "fg.primary"): RenderNode {
  return text(formatGameTime(startAt), { style: "title.medium.regular", color })
}

/**
 * The circles of the games left, with how many in words at the right.
 *
 * While the results of a game are pending, its circle holds a dot and the
 * words go, since the count changes once the results land.
 */
function gamesRow(gamesLeft: number, look: { caption?: (count: number) => string; counting?: boolean; off?: boolean }): RenderNode {
  const ink: ColorToken = look.off ? "fg.tertiary" : "fg.secondary"
  const circles = Array.from({ length: Math.min(gamesLeft, MAX_CIRCLES) }, (_, i) =>
    look.counting && i === 0 ? circle("fg.warning", true) : circle(ink, false),
  )
  return row(
    [
      inline(circles.flatMap((node, i) => (i === 0 ? [node] : [horizontalSpacer(CIRCLE_GAP), node]))),
      ...(look.counting ? [] : [
            flexibleSpacer(),
            column([text((look.caption ?? copy.GAMES_TO_MEMBERSHIP)(gamesLeft), { style: "body.small.regular", color: ink })], [width(GAMES_CAPTION_WIDTH)], {
              horizontalAlignment: "end",
            }),
          ]),
    ],
    "start",
    [fill, { tag: "padding", value: [4, 12, 6, 12] }],
  )
}

/**
 * A ring, with a dot in it when `dot`.
 *
 * The host draws a border outside the shape, so the ring is a padded circle
 * in its colour around one in the colour of the frame.
 */
function circle(ink: ColorToken, dot: boolean): RenderNode {
  const hole = column(dot ? [filledDot(CIRCLE_DOT, ink)] : [spacer(CIRCLE_HOLE)], [
    width(CIRCLE_HOLE),
    height(CIRCLE_HOLE),
    background("bg.surface.container", CIRCLE_HOLE / 2),
  ])
  return column([hole], [pad(CIRCLE_RING), background(ink, CIRCLE_HOLE / 2 + CIRCLE_RING)])
}

function filledDot(size: number, ink: ColorToken): RenderNode {
  return column([spacer(size)], [width(size), height(size), background(ink, size / 2)])
}

/** The red dot and Live now, over the start of a game that has begun. */
function liveNow(): RenderNode {
  return inline([
    filledDot(LIVE_DOT, "fg.error"),
    horizontalSpacer(6),
    text(copy.LIVE_NOW, { style: "body.large.regular", color: "fg.primary" }),
  ])
}

/** The line of the foot, 12px as the design has it. */
function footLine(line: string, ink: ColorToken): RenderNode {
  return text(line, { style: "body.medium.regular", color: ink })
}
function registerFoot(notice: NonNullable<CardUi["notice"]>): RenderNode {
  if (!notice.blocked) return footLine(notice.text, notice.tone)
  return footRow(BELL_OFF, notice.text)
}
function cameraFoot(busy: boolean): RenderNode {
  return footRow(CAMERA_OFF, copy.CAMERA_OFF, { label: copy.TURN_ON, action: ACTION_TURN_ON_CAMERA, busy })
}
/**
 * A picture and a line at the left, and a word that takes a tap at the right edge when there is one.
 *
 * A filled column here would leave the word no width on Android, which measures
 * the children of a row in order, so the flexible spacer does the pushing.
 */
function footRow(picture: { path: string; size: number }, line: string, tap?: { label: string; action: string; busy: boolean }): RenderNode {
  return row(
    [
      image(picture.path, [width(picture.size), height(picture.size)], "fill"),
      horizontalSpacer(8),
      column([text(line, { style: "body.small.regular", color: "fg.secondary" })], [width(FOOT_LINE_WIDTH)], { horizontalAlignment: "start" }),
      ...(tap
        ? [
            flexibleSpacer(),
            box([
              text(tap.label, { style: "body.large.regular", color: tap.busy ? "fg.tertiary" : "fg.warning" }),
              fixedWidth(compact(button(TAP_AREA, tap.action, "text", { enabled: !tap.busy })), FOOT_TAP_WIDTH),
            ]),
          ]
        : []),
    ],
    "start",
  )
}

/**
 * Children side by side with only the spacers between them.
 *
 * Space between drops the default spacing iOS puts between the children of a
 * row, and a row that does not fill has no room to spread them.
 */
function inline(children: RenderNode[]): RenderNode {
  return { tag: "Row", value: { modifiers: [], props: { verticalAlignment: "center", horizontalArrangement: "spaceBetween" }, children } }
}

/**
 * The button of the card, a pill across the slab, with dark text, that takes a
 * tap through a clear button laid over it when given an action.
 */
function actionPill(label: string, tone: ColorToken, ink: ColorToken, action?: string): RenderNode {
  const face = pill(label, tone, ink)
  if (!action) return face
  return box([face, button(ACTION_TAP_AREA, action, "text")], [fill])
}

function pill(label: string, tone: ColorToken, ink: ColorToken): RenderNode {
  return column([text(label, { style: "title.medium.regular", color: ink })], [fill, { tag: "padding", value: [12, 16, 12, 16] }, background(tone, 24)], {
    horizontalAlignment: "center",
  })
}

function fixedWidth(node: RenderNode, width: number): RenderNode {
  if (node.tag === "Nil" || node.tag === "String") return node
  return { ...node, value: { ...node.value, modifiers: [...node.value.modifiers, { tag: "width", value: width }] } } as RenderNode
}

/** The bordered shell, which the older welcome card of the worker still uses. */
export { card }
