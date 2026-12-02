// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * The wire end of the cards: the node tree of src/card turned into the
 * `RendererNode` of truapi, and the codec of the Custom message payload.
 *
 * The cards are built in the vocabulary of `render-node.ts` in
 * src/card. That vocabulary is dotted and
 * lowercase, the shape of the older `@novasamatech` host stack, and `toWire` maps it onto
 * the PascalCase tags and props of truapi. Both chat runtimes of the iOS app
 * take the truapi shape, since the native one is reached through the adapter
 * of product-sdk-host.
 *
 * The payload is opaque bytes that only this worker writes and reads, so it
 * stays a small ASCII-JSON codec rather than SCALE.
 */
import { RendererNode as RendererNodeCodec } from "@parity/truapi"
import type {
  Arrangement as WireArrangement,
  ButtonVariant as WireButtonVariant,
  ColorToken as WireColorToken,
  ContentAlignment as WireContentAlignment,
  HorizontalAlignment as WireHorizontal,
  ImageFit as WireImageFit,
  Modifier as WireModifier,
  RendererNode,
  Shape as WireShape,
  TypographyStyle as TruapiTypography,
  VerticalAlignment as WireVertical,
} from "@parity/truapi"
import { MAX_BLEED } from "./card/render-node"
import type {
  Arrangement,
  ButtonVariant,
  ColorToken,
  ContentAlignment,
  HorizontalAlignment,
  ImageFit,
  MaterialArg,
  Modifier,
  RenderNode,
  Shape,
  SlideVariant,
  Typography,
  VerticalAlignment,
} from "./card"
import type { WorkerHostInfo } from "./host"

const COLOR: Record<ColorToken, WireColorToken> = {
  "fg.primary": "FgPrimary",
  "fg.secondary": "FgSecondary",
  "fg.tertiary": "FgTertiary",
  "bg.surface.main": "BgSurfaceMain",
  "bg.surface.container": "BgSurfaceContainer",
  "bg.surface.nested": "BgSurfaceNested",
  "fg.success": "FgSuccess",
  "fg.error": "FgError",
  "fg.warning": "FgWarning",
}

/** The typography styles of truapi, with the medium body weight of trinity-user-agents 05d95fb5e6 that 0.27.0 lacks. */
type WireTypography = TruapiTypography | "BodyMediumMedium"

const TYPOGRAPHY: Record<Typography, WireTypography> = {
  "headline.large": "HeadlineLarge",
  "title.medium.regular": "TitleMediumRegular",
  "body.large.regular": "BodyLargeRegular",
  "body.medium.regular": "BodyMediumRegular",
  "body.small.regular": "BodySmallRegular",
  "body.medium.medium": "BodyMediumMedium",
}

/** The wire style of `style`, where a host that draws no materials gets the regular weight for the medium one, since it predates it. */
function wireTypography(style: Typography, drawsMaterials: boolean): TruapiTypography {
  const wire = !drawsMaterials && style === "body.medium.medium" ? "BodyMediumRegular" : TYPOGRAPHY[style]
  return wire as TruapiTypography
}

// iOS draws a Secondary button white on white on a card surface, which made
// How it works invisible on a device. Every button goes out Primary until
// that changes, and the variant stays in the tree.
const VARIANT: Record<ButtonVariant, WireButtonVariant> = {
  primary: "Primary",
  secondary: "Primary",
  text: "Text",
}

const HORIZONTAL: Record<HorizontalAlignment, WireHorizontal> = { start: "Start", center: "Center", end: "End" }
const CONTENT: Record<ContentAlignment, WireContentAlignment> = {
  center: "Center",
  centerStart: "CenterStart",
  centerEnd: "CenterEnd",
}
const VERTICAL: Record<VerticalAlignment, WireVertical> = { top: "Top", center: "Center", bottom: "Bottom" }
const ARRANGEMENT: Record<Arrangement, WireArrangement> = {
  start: "Start",
  end: "End",
  center: "Center",
  spaceBetween: "SpaceBetween",
  spaceAround: "SpaceAround",
  spaceEvenly: "SpaceEvenly",
}

const FIT: Record<ImageFit, WireImageFit> = {
  none: "None",
  fill: "Fill",
  cover: "Cover",
  contain: "Contain",
  scaleDown: "ScaleDown",
}

function shape(value: Shape | undefined): WireShape | undefined {
  if (!value) return undefined
  return value.tag === "Circle" ? { tag: "Circle" } : { tag: "Rounded", value: value.value }
}

function toWireModifier(modifier: Modifier): WireModifier {
  switch (modifier.tag) {
    case "width":
      return { tag: "Width", value: modifier.value }
    case "height":
      return { tag: "Height", value: modifier.value }
    case "fillWidth":
      return { tag: "FillWidth", value: modifier.value }
    case "padding": {
      const [top, end, bottom, start] = modifier.value
      return { tag: "Padding", value: { top, end, bottom, start } }
    }
    case "background":
      return { tag: "Background", value: { color: COLOR[modifier.value.color], shape: shape(modifier.value.shape) } }
    case "border":
      return {
        tag: "Border",
        value: { width: modifier.value.width, color: COLOR[modifier.value.color], shape: shape(modifier.value.shape) },
      }
  }
}

/**
 * The SlideToConfirm node of the renderer protocol, which truapi 0.32.0, the
 * one this worker ships with, does not carry. truapi writes it as renderer
 * variant 12, after Materials, once a release carries it.
 *
 * The names follow the Android host's `SlideToConfirmProps`
 * (trinity-user-agents, branch feat/renderer-slide-to-confirm,
 * rust/crates/truapi/src/v01/renderer.rs) until the renderer RFC settles
 * them. They live here alone, so a rename is this type and `toWireSlide`.
 * Once truapi carries the node, its own type replaces this one.
 */
type WireSlideToConfirm = {
  tag: "SlideToConfirm"
  value: {
    modifiers: WireModifier[]
    props: {
      text: string
      secondaryText: string | undefined
      confirmedText: string | undefined
      variant: "Thumb" | "Reveal" | undefined
      accent: WireColorToken | undefined
      enabled: boolean | undefined
      loading: boolean | undefined
      confirmed: boolean | undefined
      confirmAction: string | undefined
    }
  }
}

const SLIDE_VARIANT: Record<SlideVariant, WireSlideToConfirm["value"]["props"]["variant"]> = {
  thumb: "Thumb",
  reveal: "Reveal",
}

function toWireSlide(node: Extract<RenderNode, { tag: "SlideToConfirm" }>): WireSlideToConfirm {
  const { text, secondaryText, confirmedText, variant, accent, enabled, loading, confirmed, confirmAction } = node.value.props
  return {
    tag: "SlideToConfirm",
    value: {
      modifiers: node.value.modifiers.map(toWireModifier),
      props: {
        text,
        secondaryText,
        confirmedText,
        variant: variant && SLIDE_VARIANT[variant],
        accent: accent && COLOR[accent],
        enabled,
        loading,
        confirmed,
        confirmAction,
      },
    },
  }
}

/**
 * The Materials node of truapi, which 0.27.0, the
 * one this worker ships with, does not carry. The shapes are the ones the
 * generated client of trinity-user-agents 05d95fb5e6 writes, and their own
 * types replace these once a truapi release carries them.
 */
type WireParameter =
  | { tag: "Float"; value: number }
  | { tag: "Vec2" | "Vec3" | "Vec4"; value: number[] }
  | { tag: "Touch" | "TouchState" | "Elapsed" | "Replay"; value: undefined }
  | { tag: "SamplerFloat"; value: { tag: "Trail" | "Noise"; value: undefined } }

/** The Touch node and its props, which truapi writes as renderer variant 13. */
type WireRegion = { x: number; y: number; width: number; height: number }
type WireTrigger = {
  when: { tag: "Tap"; value: WireRegion } | { tag: "Drag"; value: { from: WireRegion; to: WireRegion } } | { tag: "TrailCovers"; value: number }
  action: string
}
type WireTouch = {
  tag: "Touch"
  value: {
    props: {
      drag: "Horizontal" | "Any"
      trail: { radius: number } | undefined
      triggers: WireTrigger[]
      replay: { length: number } | undefined
    }
    children: RendererNode[]
  }
}

type WireMaterials = {
  tag: "Materials"
  value: { props: { layers: { material: string; args: WireParameter[] }[]; bleed: number }; children: RendererNode[] }
}

const floatBits = new Float32Array(1)
const floatWord = new Uint32Array(floatBits.buffer)

/** A number as the bit pattern of an IEEE 754 single, as truapi carries a material argument. */
export function singleBits(value: number): number {
  floatBits[0] = value
  return floatWord[0]!
}

function toWireArg(arg: MaterialArg, drawsTouch: boolean): WireParameter {
  switch (arg.tag) {
    case "float":
      return { tag: "Float", value: singleBits(arg.value) }
    case "vec2":
      return { tag: "Vec2", value: arg.value.map(singleBits) }
    case "vec3":
      return { tag: "Vec3", value: arg.value.map(singleBits) }
    case "vec4":
      return { tag: "Vec4", value: arg.value.map(singleBits) }
    case "touch":
      return drawsTouch ? { tag: "Touch", value: undefined } : { tag: "Vec4", value: [0, 0, 0, 0].map(singleBits) }
    case "touchState":
      return drawsTouch ? { tag: "TouchState", value: undefined } : { tag: "Vec2", value: [0, -1].map(singleBits) }
    case "elapsed":
      return drawsTouch ? { tag: "Elapsed", value: undefined } : { tag: "Float", value: singleBits(-1) }
    case "replay":
      return drawsTouch ? { tag: "Replay", value: undefined } : { tag: "Float", value: singleBits(-1) }
    case "trail":
      // A card sends a trail only to a host that takes touch, so the noise never stands in for one on a host that draws it.
      return { tag: "SamplerFloat", value: { tag: drawsTouch ? "Trail" : "Noise", value: undefined } }
  }
}

function toWireMaterials(node: Extract<RenderNode, { tag: "Materials" }>, child: RendererNode, drawsTouch: boolean): WireMaterials {
  return {
    tag: "Materials",
    value: {
      props: {
        layers: node.value.props.layers.map(({ material, args }) => ({ material, args: args.map((arg) => toWireArg(arg, drawsTouch)) })),
        bleed: Math.min(Math.max(Math.round(node.value.props.bleed ?? 0), 0), MAX_BLEED),
      },
      children: [child],
    },
  }
}

function toWireTouch(node: Extract<RenderNode, { tag: "Touch" }>, child: RendererNode): WireTouch {
  const { taps, drag, trail, slides = [], replay } = node.value.props
  const triggers: WireTrigger[] = taps.map(({ region, action }) => ({ when: { tag: "Tap", value: region }, action }))
  for (const { from, to, action } of slides) triggers.push({ when: { tag: "Drag", value: { from, to } }, action })
  if (trail) triggers.push({ when: { tag: "TrailCovers", value: trail.covers }, action: trail.action })
  return {
    tag: "Touch",
    value: {
      props: {
        drag: drag === "any" ? "Any" : "Horizontal",
        trail: trail ? { radius: trail.radius } : undefined,
        triggers,
        replay: replay ? { length: replay.length } : undefined,
      },
      children: [child],
    },
  }
}

let materialsEncode: boolean | undefined

/**
 * Whether the truapi codec this worker is built with writes a Materials node
 * with its bleed.
 *
 * truapi 0.32.0 writes the node without the bleed, so a host that reads one
 * would decode the rest of the tree wrong.
 */
function codecWritesMaterials(): boolean {
  if (materialsEncode === undefined) {
    const probe = (bleed: number) =>
      RendererNodeCodec.enc({ tag: "Materials", value: { props: { layers: [], bleed }, children: [] } } satisfies WireMaterials as unknown as RendererNode).join()
    try {
      materialsEncode = probe(0) !== probe(1)
    } catch {
      materialsEncode = false
    }
  }
  return materialsEncode
}

let hostDrawsMaterials = false

/**
 * Sends the host Materials nodes from now on only when the codec of the worker
 * writes the node and the host answered yes to the materials question. A host
 * that cannot read the question answers with an error, which is a no, and a
 * host that cannot decode the node would show no card at all.
 */
export function admitMaterials(hostAnswered: boolean, writes: () => boolean = codecWritesMaterials): boolean {
  hostDrawsMaterials = hostAnswered && writes()
  return hostDrawsMaterials
}

/** Whether the host draws materials, as `admitMaterials` last decided, for a card laid out another way without them. */
export function materialsDrawn(): boolean {
  return hostDrawsMaterials
}

let touchEncode: boolean | undefined

/** Whether the truapi codec this worker is built with can write a Touch node with its replay clock, and the touch arguments. */
function codecWritesTouch(): boolean {
  if (touchEncode === undefined) {
    const args: WireParameter[] = [
      { tag: "Elapsed", value: undefined },
      { tag: "Replay", value: undefined },
    ]
    const materials: WireMaterials = { tag: "Materials", value: { props: { layers: [{ material: `0x${"00".repeat(32)}`, args }], bleed: 0 }, children: [] } }
    const probe: WireTouch = {
      tag: "Touch",
      value: {
        props: { drag: "Horizontal", trail: undefined, triggers: [], replay: { length: 1 } },
        children: [materials as unknown as RendererNode],
      },
    }
    try {
      RendererNodeCodec.enc(probe as unknown as RendererNode)
      touchEncode = true
    } catch {
      touchEncode = false
    }
  }
  return touchEncode
}

let hostTakesTouch = false

/**
 * Sends the host Touch nodes and the touch arguments from now on only when
 * the host draws materials, answered yes to the touch question, and the codec
 * of the worker writes them. Any other host gets the child of each Touch node
 * and the value each touch argument reads before any touch.
 */
export function admitTouch(hostAnswered: boolean, writes: () => boolean = codecWritesTouch): boolean {
  hostTakesTouch = hostDrawsMaterials && hostAnswered && writes()
  return hostTakesTouch
}

/** Whether the host takes touch, as `admitTouch` last decided, for a card laid out another way without it. */
export function touchTaken(): boolean {
  return hostTakesTouch && hostDrawsMaterials
}

/**
 * The hosts that draw a SlideToConfirm, by the platform they report, each with
 * the first truapi release whose runtime carries the node.
 *
 * Only Android draws one so far, and no truapi release carries it yet, so no
 * host is listed and every host gets the Register button. When truapi
 * releases the node, its version goes here, and iOS joins once it draws one.
 */
export const SLIDE_TO_CONFIRM_SINCE: Readonly<Partial<Record<string, string>>> = {}

let slideEncodes: boolean | undefined

/** Whether the truapi codec this worker is built with can write the node at all. */
function codecWritesSlide(): boolean {
  if (slideEncodes === undefined) {
    const probe: WireSlideToConfirm = {
      tag: "SlideToConfirm",
      value: {
        modifiers: [],
        props: {
          text: "",
          secondaryText: undefined,
          confirmedText: undefined,
          variant: undefined,
          accent: undefined,
          enabled: undefined,
          loading: undefined,
          confirmed: undefined,
          confirmAction: undefined,
        },
      },
    }
    try {
      RendererNodeCodec.enc(probe as unknown as RendererNode)
      slideEncodes = true
    } catch {
      slideEncodes = false
    }
  }
  return slideEncodes
}

/**
 * "1.2.3" against "1.2.0", by number, and `undefined` for anything that is not
 * three whole numbers. A prerelease ("0.32.0-rc.1") is below its release, since
 * it may predate what the release carries.
 */
function atLeast(version: string, since: string): boolean | undefined {
  const parse = (value: string) => {
    const parts = /^(\d+)\.(\d+)\.(\d+)(-[0-9A-Za-z.-]+)?(\+[0-9A-Za-z.-]+)?$/.exec(value.trim())
    return parts ? { core: [Number(parts[1]), Number(parts[2]), Number(parts[3])], pre: parts[4] !== undefined } : undefined
  }
  const have = parse(version)
  const need = parse(since)
  if (!have || !need) return undefined
  for (let i = 0; i < 3; i++) if (have.core[i] !== need.core[i]) return have.core[i]! > need.core[i]!
  return !have.pre || need.pre
}

/**
 * Whether this host draws a SlideToConfirm, which is the fallback rule of the
 * Register card: a slide only where the codec of the worker writes the node,
 * the host says which platform and truapi it runs, and that truapi carries
 * the node on a platform that draws it. Anything unknown is a Register button,
 * which sends the same action, since a host that cannot decode the node shows
 * no card at all.
 */
export function drawsSlideToConfirm(
  info: WorkerHostInfo | null,
  since: Readonly<Partial<Record<string, string>>> = SLIDE_TO_CONFIRM_SINCE,
  writes: () => boolean = codecWritesSlide,
): boolean {
  if (!info?.platform || !info.truapiVersion) return false
  const first = Object.hasOwn(since, info.platform) ? since[info.platform] : undefined
  if (!first || atLeast(info.truapiVersion, first) !== true) return false
  return writes()
}

/**
 * A card in the vocabulary of src/card, as the host takes it.
 *
 * `drawsMaterials` is whether the host draws materials, as `admitMaterials`
 * last decided. Any other host gets the child of each Materials node in its
 * place, which is how a host that draws them shows a node it cannot draw.
 */
export function toWire(node: RenderNode, drawsMaterials = hostDrawsMaterials, takesTouch = hostTakesTouch && drawsMaterials): RendererNode {
  switch (node.tag) {
    case "Materials":
      if (!drawsMaterials) return toWire(node.value.children[0], false, false)
      return toWireMaterials(node, toWire(node.value.children[0], true, takesTouch), takesTouch) as unknown as RendererNode
    case "Touch":
      if (!takesTouch || !drawsMaterials) return toWire(node.value.children[0], drawsMaterials, false)
      return toWireTouch(node, toWire(node.value.children[0], drawsMaterials, true)) as unknown as RendererNode
    case "Nil":
      return { tag: "Nil" }
    case "String":
      return { tag: "String", value: { text: node.value } }
    case "Spacer":
      return { tag: "Spacer", value: { modifiers: node.value.modifiers.map(toWireModifier) } }
    case "Column": {
      const { horizontalAlignment, verticalArrangement } = node.value.props
      return {
        tag: "Column",
        value: {
          modifiers: node.value.modifiers.map(toWireModifier),
          props: {
            horizontalAlignment: horizontalAlignment && HORIZONTAL[horizontalAlignment],
            verticalArrangement: verticalArrangement && ARRANGEMENT[verticalArrangement],
          },
          children: node.value.children.map((child) => toWire(child, drawsMaterials, takesTouch)),
        },
      }
    }
    case "Row": {
      const { verticalAlignment, horizontalArrangement } = node.value.props
      return {
        tag: "Row",
        value: {
          modifiers: node.value.modifiers.map(toWireModifier),
          props: {
            verticalAlignment: verticalAlignment && VERTICAL[verticalAlignment],
            horizontalArrangement: horizontalArrangement && ARRANGEMENT[horizontalArrangement],
          },
          children: node.value.children.map((child) => toWire(child, drawsMaterials, takesTouch)),
        },
      }
    }
    case "Box":
      return {
        tag: "Box",
        value: {
          modifiers: node.value.modifiers.map(toWireModifier),
          props: { contentAlignment: node.value.props.contentAlignment && CONTENT[node.value.props.contentAlignment] },
          children: node.value.children.map((child) => toWire(child, drawsMaterials, takesTouch)),
        },
      }
    case "Text": {
      const { style, color } = node.value.props
      return {
        tag: "Text",
        value: {
          modifiers: node.value.modifiers.map(toWireModifier),
          props: { style: style && wireTypography(style, drawsMaterials), color: color && COLOR[color] },
          children: node.value.children.map((child) => toWire(child, drawsMaterials, takesTouch)),
        },
      }
    }
    case "Button": {
      const { text, variant, enabled, loading, clickAction } = node.value.props
      return {
        tag: "Button",
        value: {
          modifiers: node.value.modifiers.map(toWireModifier),
          props: { text, variant: variant && VARIANT[variant], enabled, loading, clickAction },
          children: [],
        },
      }
    }
    case "SlideToConfirm":
      // Sent only to a host `drawsSlideToConfirm` admits, whose truapi has the node this type lacks.
      return toWireSlide(node) as unknown as RendererNode
    case "Image": {
      const { source, fit } = node.value.props
      return {
        tag: "Image",
        value: {
          modifiers: node.value.modifiers.map(toWireModifier),
          props: {
            source: source.tag === "archive" ? { tag: "Archive", value: source.value } : { tag: "Bulletin", value: source.value },
            fit: fit && FIT[fit],
          },
        },
      }
    }
  }
}

/**
 * The game a card belongs to, by its play time in Unix seconds of the chain.
 *
 * The play time names a game before the chain gives it an index, since the
 * schedule admits one game per time. Cards posted before the worker read the
 * chain carry `{ state, deadlineSec, gameKey }` instead and render as ended.
 */
export type GameCardData = { gamePlayTime: number }
export type WelcomeData = { v: number }

/**
 * A rule of the intro with a picture, by the archive path of its picture.
 *
 * The path stays with its rule when INTRO is reordered, where a position would
 * draw an already posted message as another rule.
 */
export type IntroData = { image: string }

export function encPayload(obj: unknown): Uint8Array {
  const s = JSON.stringify(obj)
  const bytes = new Uint8Array(s.length)
  for (let i = 0; i < s.length; i++) bytes[i] = s.charCodeAt(i) & 0xff
  return bytes
}

export function decPayload<T>(bytes: Uint8Array): T {
  let s = ""
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]!)
  return JSON.parse(s) as T
}
