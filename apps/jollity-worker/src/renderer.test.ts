// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Tests `toWire` and the payload codec, which are both pure.
 *
 * The cards are written in the dotted vocabulary of src/card, and a
 * wrong mapping onto the PascalCase shape of truapi would hide here until a
 * card rendered wrong on a phone.
 */
import { RendererNode as RendererNodeCodec, type RendererNode } from "@parity/truapi"
import { describe, expect, it } from "vitest"
import { background, border, box, button, card, column, image, materials, pad, row, slideToConfirm, spacer, text, touch, type RenderNode } from "./card"
import {
  admitMaterials,
  admitTouch,
  touchTaken,
  materialsDrawn,
  decPayload,
  drawsSlideToConfirm,
  encPayload,
  singleBits,
  SLIDE_TO_CONFIRM_SINCE,
  toWire,
  type GameCardData,
  type WelcomeData,
} from "./renderer"

type WireButton = { value: { props: { variant?: string } } }

describe("payload codec works", () => {
  it("round-trips a GameCardData payload through bytes", () => {
    // Given
    const data: GameCardData = { gamePlayTime: 1_700_000_000 }

    // When
    const bytes = encPayload(data)
    const decoded = decPayload<GameCardData>(bytes)

    // Then
    expect(decoded).toEqual(data)
  })

  it("round-trips a WelcomeData payload through bytes", () => {
    const data: WelcomeData = { v: 1 }
    expect(decPayload<WelcomeData>(encPayload(data))).toEqual(data)
  })

  it("encodes one byte per character, ASCII JSON with no UTF-8 sequences", () => {
    // Given
    const payload = { gameKey: "abc" }
    const json = JSON.stringify(payload)

    // When
    const bytes = encPayload(payload)

    // Then
    expect(bytes.length).toBe(json.length)
  })
})

describe("toWire works", () => {
  it("maps the color and typography tokens of a Text, and wraps its String", () => {
    // Given
    const node = text("hi", { style: "body.small.regular", color: "fg.warning" })

    // When
    const wire = toWire(node)

    // Then
    expect(wire).toEqual({
      tag: "Text",
      value: {
        modifiers: [],
        props: { style: "BodySmallRegular", color: "FgWarning" },
        children: [{ tag: "String", value: { text: "hi" } }],
      },
    })
  })

  it("maps a Box to the Box of truapi with its alignment, keeping its children in order", () => {
    // Given
    const node = box([text("under"), text("over")], [pad(4)], "centerStart")

    // When
    const wire = toWire(node) as { tag: string; value: { props: unknown; children: { tag: string }[] } }

    // Then
    expect(wire.tag).toBe("Box")
    expect(wire.value.props).toEqual({ contentAlignment: "CenterStart" })
    expect(wire.value.children.map((child) => child.tag)).toEqual(["Text", "Text"])
  })

  it("names an archive Image by its path, and maps its fit", () => {
    // Given
    const node = image("chat-intro/no-bots.png", [{ tag: "height", value: 212 }], "cover")

    // When
    const wire = toWire(node)

    // Then
    expect(wire).toEqual({
      tag: "Image",
      value: {
        modifiers: [{ tag: "Height", value: 212 }],
        props: { source: { tag: "Archive", value: "chat-intro/no-bots.png" }, fit: "Cover" },
      },
    })
  })

  it("keeps a Spacer to its modifiers", () => {
    // Given
    const node = spacer(6)

    // When
    const wire = toWire(node)

    // Then
    expect(wire).toEqual({ tag: "Spacer", value: { modifiers: [{ tag: "Height", value: 6 }] } })
  })

  it("sends a secondary button as Primary, since iOS draws Secondary white on white", () => {
    // Given
    const primary = button("Register", "jollity.register", "primary")
    const secondary = button("Register", "jollity.register", "secondary")
    const textButton = button("Register", "jollity.register", "text")

    // When
    const primaryWire = toWire(primary) as WireButton
    const secondaryWire = toWire(secondary) as WireButton
    const textWire = toWire(textButton) as WireButton

    // Then
    expect(primaryWire.value.props.variant).toBe("Primary")
    expect(secondaryWire.value.props.variant).toBe("Primary")
    expect(textWire.value.props.variant).toBe("Text")
  })

  it("carries the properties of a button and gives it no children", () => {
    // Given
    const node = button("Register", "jollity.register", "primary", { loading: true, enabled: false })

    // When
    const wire = toWire(node)

    // Then
    expect(wire).toEqual({
      tag: "Button",
      value: {
        modifiers: [{ tag: "FillWidth", value: true }],
        props: { text: "Register", variant: "Primary", enabled: false, loading: true, clickAction: "jollity.register" },
        children: [],
      },
    })
  })

  it("turns the padding tuple into the Dimensions struct, and the shapes into truapi shapes", () => {
    // Given
    const node: RenderNode = column([], [
      pad(20),
      background("bg.surface.container", 16),
      border(2, "fg.tertiary", 16),
      { tag: "background", value: { color: "fg.success", shape: { tag: "Circle", value: undefined } } },
    ])

    // When
    const wire = toWire(node) as { value: { modifiers: unknown[] } }

    // Then
    expect(wire.value.modifiers).toEqual([
      { tag: "Padding", value: { top: 20, end: 20, bottom: 20, start: 20 } },
      { tag: "Background", value: { color: "BgSurfaceContainer", shape: { tag: "Rounded", value: 16 } } },
      { tag: "Border", value: { width: 2, color: "FgTertiary", shape: { tag: "Rounded", value: 16 } } },
      { tag: "Background", value: { color: "FgSuccess", shape: { tag: "Circle" } } },
    ])
  })

  it("maps the arrangement and alignment of rows and columns", () => {
    // Given
    const emptyRow = row([])
    const emptyColumn = column([])

    // When
    const rowWire = toWire(emptyRow)
    const columnWire = toWire(emptyColumn)

    // Then
    expect(rowWire).toMatchObject({ value: { props: { horizontalArrangement: "SpaceBetween" } } })
    expect(columnWire).toMatchObject({ value: { props: { horizontalAlignment: "Center" } } })
  })

  it("maps a whole card, children included", () => {
    // Given
    const node = card([text("x")], true)

    // When
    const wire = toWire(node) as { tag: string; value: { children: { tag: string }[] } }

    // Then
    expect(wire.tag).toBe("Column")
    expect(wire.value.children.map((child) => child.tag)).toEqual(["Text"])
  })
})

describe("the slide to confirm goes out only where a host draws it", () => {
  it("maps a slide onto the SlideToConfirm of the renderer protocol, with no children", () => {
    // Given
    const node = slideToConfirm("Slide to register", "register", {
      secondaryText: "Oct 7 at 4:00 PM",
      confirmedText: "Registered",
      variant: "reveal",
      accent: "fg.warning",
    })

    // When
    const wire = toWire(node) as unknown

    // Then
    expect(wire).toEqual({
      tag: "SlideToConfirm",
      value: {
        modifiers: [{ tag: "FillWidth", value: true }],
        props: {
          text: "Slide to register",
          secondaryText: "Oct 7 at 4:00 PM",
          confirmedText: "Registered",
          variant: "Reveal",
          accent: "FgWarning",
          enabled: true,
          loading: false,
          confirmed: false,
          confirmAction: "register",
        },
      },
    })
  })

  // The truapi this worker is built with predates the node, and no release
  // carries it yet, so today every host gets the Register button.
  it("lists no host yet, so every host gets the Register button", () => {
    expect(SLIDE_TO_CONFIRM_SINCE).toEqual({})
    expect(drawsSlideToConfirm({ name: "Polkadot", version: "2.0.0", platform: "Android", truapiVersion: "9.0.0" })).toBe(false)
  })

  it("admits a host on a listed platform whose truapi carries the node, and only while the worker can write it", () => {
    // Given
    const since = { Android: "0.32.0" }
    const writes = () => true
    const android = (truapiVersion: string) => ({ name: "Polkadot", version: "2.0.0", platform: "Android", truapiVersion })

    // When / Then
    expect(drawsSlideToConfirm(android("0.32.0"), since, writes)).toBe(true)
    expect(drawsSlideToConfirm(android("0.33.1"), since, writes)).toBe(true)
    expect(drawsSlideToConfirm(android("1.0.0"), since, writes)).toBe(true)
    expect(drawsSlideToConfirm(android("0.32.1-rc.1"), since, writes)).toBe(true)
    expect(drawsSlideToConfirm(android("0.32.0"), since, () => false)).toBe(false)
  })

  it("falls back to the button for an older, unknown or other host", () => {
    // Given
    const since = { Android: "0.32.0" }
    const writes = () => true

    // When / Then
    expect(drawsSlideToConfirm(null, since, writes)).toBe(false)
    expect(drawsSlideToConfirm({ name: "", version: "older than truapi 0.27" }, since, writes)).toBe(false)
    expect(drawsSlideToConfirm({ name: "Polkadot", version: "2.0.0", platform: "Android", truapiVersion: "0.31.9" }, since, writes)).toBe(false)
    expect(drawsSlideToConfirm({ name: "Polkadot", version: "2.0.0", platform: "Android", truapiVersion: "" }, since, writes)).toBe(false)
    expect(drawsSlideToConfirm({ name: "Polkadot", version: "2.0.0", platform: "Android", truapiVersion: "next" }, since, writes)).toBe(false)
    // A prerelease of the first release may predate the node.
    expect(drawsSlideToConfirm({ name: "Polkadot", version: "2.0.0", platform: "Android", truapiVersion: "0.32.0-rc.1" }, since, writes)).toBe(false)
    expect(drawsSlideToConfirm({ name: "Polkadot", version: "2.0.0", platform: "Ios", truapiVersion: "0.40.0" }, since, writes)).toBe(false)
    expect(drawsSlideToConfirm({ name: "Polkadot", version: "2.0.0", platform: "toString", truapiVersion: "0.40.0" }, since, writes)).toBe(false)
  })

  // The codec of the worker is the last guard. A node it cannot write would
  // fail the whole card, not just the slide. truapi 0.32.0 cannot write it, and
  // a truapi that carries the node writes it as renderer variant 12.
  it("admits the slide only where the truapi codec the worker is built with writes the node", () => {
    // Given
    const probe = { tag: "SlideToConfirm", value: { modifiers: [], props: { text: "" } } }
    let writes: boolean
    try {
      writes = RendererNodeCodec.enc(probe as unknown as RendererNode)[0] === 12
    } catch {
      writes = false
    }

    // When
    const admitted = drawsSlideToConfirm({ name: "Polkadot", version: "2.0.0", platform: "Android", truapiVersion: "0.32.0" }, { Android: "0.32.0" })

    // Then
    expect(admitted).toBe(writes)
  })
})

describe("materials go out only to a host that draws them", () => {
  const MATERIAL = `0x${"ab".repeat(32)}` as const
  const layered = (child: RenderNode) =>
    materials(
      [
        {
          material: MATERIAL,
          args: [
            { tag: "vec3", value: [1, 0.5, 0] },
            { tag: "vec4", value: [304, 0.5, -1, 2] },
            { tag: "float", value: 0.35 },
          ],
        },
      ],
      child,
    )

  it("draws the child alone for a host that does not draw materials, the same tree as without them", () => {
    // Given
    const child = column([text("Next game")], [pad(4)])

    // When
    const wire = toWire(layered(child), false)

    // Then
    expect(wire).toEqual(toWire(child, false))
  })

  it("writes each layer and its arguments as single-precision bit patterns for a host that draws them", () => {
    // Given
    const child = text("Next game")

    // When
    const wire = toWire(column([layered(child)]), true) as unknown as { value: { children: unknown[] } }

    // Then
    expect(wire.value.children[0]).toEqual({
      tag: "Materials",
      value: {
        props: {
          layers: [
            {
              material: MATERIAL,
              args: [
                { tag: "Vec3", value: [0x3f800000, 0x3f000000, 0] },
                { tag: "Vec4", value: [0x43980000, 0x3f000000, 0xbf800000, 0x40000000] },
                { tag: "Float", value: 0x3eb33333 },
              ],
            },
          ],
          bleed: 0,
        },
        children: [toWire(child, true)],
      },
    })
  })

  it("draws a node over its bounds alone unless it asks for a bleed, and keeps the tree of one that does not ask", () => {
    // Given
    const child = text("Next game")

    // When
    const plain = layered(child)
    const bled = materials([{ material: MATERIAL, args: [] }], child, 24)

    // Then
    expect(plain).not.toHaveProperty("value.props.bleed")
    expect(toWire(plain, true)).toMatchObject({ tag: "Materials", value: { props: { bleed: 0 } } })
    expect(toWire(bled, true)).toMatchObject({ tag: "Materials", value: { props: { bleed: 24 } } })
  })

  it("writes a bleed as the whole points the host allows, from 0 to 64", () => {
    // Given
    const bledBy = (bleed: number) => toWire(materials([{ material: MATERIAL, args: [] }], text("x"), bleed), true) as unknown as { value: { props: { bleed: number } } }

    // When
    const written = [-4, 0, 12.6, 64, 80].map((bleed) => bledBy(bleed).value.props.bleed)

    // Then
    expect(written).toEqual([0, 0, 13, 64, 64])
  })

  it("writes the medium body weight only for a host that draws materials, and the regular one for any other", () => {
    // Given
    const node = text("Daily Dollar", { style: "body.medium.medium" })

    // When
    const drawn = toWire(node, true)
    const plain = toWire(node, false)
    const inside = toWire(materials([{ material: MATERIAL, args: [] }], node), false)

    // Then
    expect(drawn).toMatchObject({ tag: "Text", value: { props: { style: "BodyMediumMedium" } } })
    expect(plain).toMatchObject({ tag: "Text", value: { props: { style: "BodyMediumRegular" } } })
    expect(inside).toEqual(plain)
  })

  it("spells a number as the bits of its nearest single", () => {
    expect(singleBits(1)).toBe(0x3f800000)
    expect(singleBits(-2)).toBe(0xc0000000)
    expect(singleBits(0.1)).toBe(0x3dcccccd)
  })

  it("admits materials only when the host said yes and the codec of the worker writes the node", () => {
    try {
      expect(admitMaterials(true, () => true)).toBe(true)
      expect(materialsDrawn()).toBe(true)
      expect(toWire(layered(text("x"))) as unknown).toMatchObject({ tag: "Materials" })
      expect(admitMaterials(true, () => false)).toBe(false)
      expect(admitMaterials(false, () => true)).toBe(false)
      expect(materialsDrawn()).toBe(false)
      expect(toWire(layered(text("x")))).toEqual(toWire(text("x")))
    } finally {
      admitMaterials(false)
    }
  })

  // The truapi this worker is built with writes the node without its bleed, so no host gets materials until it is bumped.
  it("admits no host with the truapi this worker is built with", () => {
    expect(admitMaterials(true)).toBe(false)
  })
})

describe("touch goes out only to a host that takes it", () => {
  const MATERIAL = `0x${"cd".repeat(32)}` as const
  const NAME = { region: { x: 100, y: 0, width: 800, height: 1000 }, action: "jollity.username" }
  const touched = (child: RenderNode) =>
    touch([NAME], materials([{ material: MATERIAL, args: [{ tag: "float", value: 1 }, { tag: "elapsed" }, { tag: "touch" }, { tag: "touchState" }] }], child))

  it("draws the child of a Touch node alone, and gives each touch argument the value it reads before any touch, to a host that draws materials but takes no touch", () => {
    // Given
    const child = text("Set up your")

    // When
    const wire = toWire(touched(child), true, false)

    // Then
    expect(wire).toEqual({
      tag: "Materials",
      value: {
        props: {
          layers: [
            {
              material: MATERIAL,
              args: [
                { tag: "Float", value: singleBits(1) },
                { tag: "Float", value: singleBits(-1) },
                { tag: "Vec4", value: [0, 0, 0, 0] },
                { tag: "Vec2", value: [0, singleBits(-1)] },
              ],
            },
          ],
          bleed: 0,
        },
        children: [toWire(child, true, false)],
      },
    })
  })

  it("keeps every drag from the scroll of the chat for a Touch node that asks for any drag", () => {
    // Given
    const child = text("Set up your")

    // When
    const wire = toWire(touch([], materials([{ material: MATERIAL, args: [{ tag: "touch" }] }], child), "any"), true, true)

    // Then
    expect(wire).toMatchObject({ tag: "Touch", value: { props: { drag: "Any", trail: undefined, triggers: [] } } })
  })

  it("draws neither touch nor materials for a host that draws no materials", () => {
    // Given
    const child = text("Set up your")

    // When
    const wire = toWire(touched(child), false, true)

    // Then
    expect(wire).toEqual(toWire(child, false, false))
  })

  it("writes the Touch node with its taps, sideways drags and no trail, and asks the host to fill the touch arguments", () => {
    // Given
    const child = text("Set up your")

    // When
    const wire = toWire(touched(child), true, true)

    // Then
    expect(wire).toEqual({
      tag: "Touch",
      value: {
        props: { drag: "Horizontal", trail: undefined, triggers: [{ when: { tag: "Tap", value: NAME.region }, action: NAME.action }], replay: undefined },
        children: [
          {
            tag: "Materials",
            value: {
              props: {
                layers: [
                  {
                    material: MATERIAL,
                    args: [
                      { tag: "Float", value: singleBits(1) },
                      { tag: "Elapsed", value: undefined },
                      { tag: "Touch", value: undefined },
                      { tag: "TouchState", value: undefined },
                    ],
                  },
                ],
                bleed: 0,
              },
              children: [toWire(child, true, true)],
            },
          },
        ],
      },
    })
  })

  it("writes a trail as the radius of the node and a TrailCovers trigger after the taps, and fills a trail argument with the trail of the node", () => {
    // Given
    const child = text("$1")
    const scratch = { radius: 16, covers: 580, action: "scratched" }

    // When
    const wire = toWire(touch([NAME], materials([{ material: MATERIAL, args: [{ tag: "trail" }] }], child), "any", scratch), true, true)

    // Then
    expect(wire).toMatchObject({
      tag: "Touch",
      value: {
        props: {
          drag: "Any",
          trail: { radius: 16 },
          triggers: [
            { when: { tag: "Tap", value: NAME.region }, action: NAME.action },
            { when: { tag: "TrailCovers", value: 580 }, action: "scratched" },
          ],
        },
        children: [{ tag: "Materials", value: { props: { layers: [{ material: MATERIAL, args: [{ tag: "SamplerFloat", value: { tag: "Trail" } }] }] } } }],
      },
    })
  })

  it("writes a slide as a Drag trigger from its region to its region", () => {
    // Given
    const from = { x: 0, y: 0, width: 221, height: 1000 }
    const to = { x: 812, y: 0, width: 188, height: 1000 }

    // When
    const wire = toWire(touch([], materials([{ material: MATERIAL, args: [] }], text("Slide")), "sideways", undefined, [{ from, to, action: "jollity.register" }]), true, true)

    // Then
    expect(wire).toMatchObject({
      tag: "Touch",
      value: { props: { drag: "Horizontal", trail: undefined, triggers: [{ when: { tag: "Drag", value: { from, to } }, action: "jollity.register" }] } },
    })
  })

  it("writes the replay clock of a Touch node, and asks the host to fill a replay argument from it", () => {
    // Given
    const child = text("$1")

    // When
    const wire = toWire(touch([], materials([{ material: MATERIAL, args: [{ tag: "replay" }] }], child), "sideways", undefined, undefined, { length: 2400 }), true, true)

    // Then
    expect(wire).toMatchObject({
      tag: "Touch",
      value: {
        props: { drag: "Horizontal", trail: undefined, triggers: [], replay: { length: 2400 } },
        children: [{ tag: "Materials", value: { props: { layers: [{ material: MATERIAL, args: [{ tag: "Replay", value: undefined }] }], bleed: 0 } } }],
      },
    })
  })

  it("keeps no replay clock on a Touch node that asks for none, the tree it had before", () => {
    // Given
    const node = touched(text("Set up your"))

    // When
    const wire = toWire(node, true, true) as unknown as { value: { props: Record<string, unknown> } }

    // Then
    expect(node).not.toHaveProperty("value.props.replay")
    expect(wire.value.props).toHaveProperty("replay", undefined)
  })

  it("gives a replay argument -1 for a host that draws materials but takes no touch", () => {
    // Given
    const node = touch([], materials([{ material: MATERIAL, args: [{ tag: "replay" }] }], text("$1")), "sideways", undefined, undefined, { length: 2400 })

    // When
    const wire = toWire(node, true, false)

    // Then
    expect(wire).toMatchObject({ tag: "Materials", value: { props: { layers: [{ args: [{ tag: "Float", value: singleBits(-1) }] }] } } })
  })

  it("reports touch taken only while the host also draws materials", () => {
    try {
      admitMaterials(true, () => true)
      admitTouch(true, () => true)
      expect(touchTaken()).toBe(true)
      admitMaterials(false)
      expect(touchTaken()).toBe(false)
    } finally {
      admitMaterials(false)
      admitTouch(false)
    }
  })

  it("admits touch only for a host that draws materials, said yes and whose touch the codec of the worker writes", () => {
    try {
      admitMaterials(true, () => true)
      expect(admitTouch(true, () => true)).toBe(true)
      expect(toWire(touched(text("x"))) as unknown).toMatchObject({ tag: "Touch" })
      expect(admitTouch(true, () => false)).toBe(false)
      expect(admitTouch(false, () => true)).toBe(false)
      expect(toWire(touched(text("x"))) as unknown).toMatchObject({ tag: "Materials" })
      admitMaterials(false)
      expect(admitTouch(true, () => true)).toBe(false)
    } finally {
      admitMaterials(false)
      admitTouch(false)
    }
  })

  // The truapi this worker is built with predates the node, so no host gets touch until it is bumped.
  it("admits no host with the truapi this worker is built with", () => {
    try {
      admitMaterials(true, () => true)
      expect(admitTouch(true)).toBe(false)
    } finally {
      admitMaterials(false)
      admitTouch(false)
    }
  })
})
