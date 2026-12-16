# Card looks

What a Humanity card looks like, for every standing, and how it is drawn with
[materials](https://github.com/paritytech/trinity-user-agents/blob/main/docs/rfcs/materials.md).
Read this before changing how a card looks. The Pocket card's wiring (which face a host gets,
publishing the materials, trying it on a phone) is in
[`apps/humanity-worker/POCKET.md`](../../../../apps/humanity-worker/POCKET.md).

## The model

A card is drawn in three steps, each in its own file:

1. **State to look** (`look.ts`): `lookOf(state)` turns a `PocketFaceState` into a `CardLook`, made of
   independent aspects: `stage` (device, candidate, member), `rank` (a member's tenure rank, `tenure.ts`),
   `progress` (a candidate's share of the threshold), `status` (the line under the name) and `overlay`
   (none, caution, suspended). Every surface asks this one function, so none decides a look on its own.
2. **Look to design** (`designs.ts`): the values each aspect is drawn with. `designOf(look)` picks the
   card's `CardDesign` (body, ink, mark, QR, coat, stipple); the candidate's print ramp, the progress
   line, the caution tab and the suspended punch have their own constants.
3. **Design to layers** (`layers.ts`): `cardLayers(look, art)` returns the `MaterialInstance[]` the host
   draws, bottom first, one small function per aspect: `bodyLayer`, `wordmarkPrintLayer`, `nameLayer`,
   `markLayer`, `qrLayer`, `progressLayer`, `coatLayer`, `overlayLayers`.

The masks the layers read (name and status, mark, wordmark, QR glyph, the overlays' shapes) are drawn on a
2D canvas by `art.ts` (`drawCardArt`), as inline PNGs under the host's 64 KiB limit. The worker calls it
from `apps/humanity-worker/src/card-art.ts`; the gallery calls it in a browser.

## What each standing shows

| State (`PocketFaceState.kind`) | Look | Card |
| :-- | :-- | :-- |
| `not-enrolled`, `devicehood` | device, no status | White plastic: name, mark and QR glyph. No wordmark, no line. |
| `candidate` | candidate, `Candidate`, progress | The same plastic, the wordmark printed in an ink that darkens and thickens as progress rises (`candidatePrint`), and the progress line under the status. |
| `membership-ready`, `member` | member, `<Rank> Member` | The rank's metal (`RANK_DESIGNS`) with a raised wordmark, a foil mark that catches the rank's colour at the tilt's edge, and a white sheen or the rank's own. |
| `caution` | member, `<Rank> Member · Caution`, overlay caution | The member's card unchanged, with an amber sticker tab on the right edge. |
| `suspended` | member, `<Rank> Member · Suspended`, overlay suspended | The member's card unchanged, with a punched hole and a cut corner, both truly transparent. |

The ranks (`tenure.ts`): Fresh, Returning, Regular and Familiar are silver; Reliable, Strong and Enduring
dark silver (Reliable stippled); Veteran black. Their colours are in `RANK_DESIGNS`, and the history of
the design is in [the tenure ranks](../../../../apps/humanity-app/docs/card-tenure-ranks.md).

## Changing a look

- **Restyle an aspect.** Change its values in `designs.ts`. These are material arguments, so a change needs
  no publish: run the gallery and compare. Change a `.glsl` only when no argument can say it.
- **Add a rank.** Add it to `TENURE_RANKS` in `tenure.ts`; `RANK_DESIGNS` is a `Record` over the rank ids,
  so the type checker asks for its design. Build it from the `silver`, `darkSilver` or `black` helpers.
- **Add an overlay.** Add it to `CardOverlay` and `lookOf` in `look.ts`, give it a design constant in
  `designs.ts` and a box in `OVERLAY_BOX` (`layers.ts`), draw its mask in `art.ts` (beside `tabMasks` and
  `punchMasks`) and its layers in `overlayLayers`. Overlays draw last, over the coat, and never change the
  card under them.
- **Add an aspect.** A new field on `CardLook` (the shape of `look.ts` is shared with the app and the
  flat face: agree it first), its values in `designs.ts`, and one function in `layers.ts` added to
  `cardLayers`.

The tests in `tests/card-looks/` check every look's layers against their materials' controls (names,
types, order and limits), so a wrong argument fails there rather than on a phone.

## The materials

Five materials in `materials/`, in the Shaderlab format (`// @material 1`, one `// @control` line per
argument, a `vec4 material(vec2 uv)`); the host passes arguments by position, in `@control` order. Each is
named by the BLAKE2b-256 of its bytes (`materials.ts`, checked by `tests/card-looks/materials.test.ts`), so
**an edited file is a new material** that has to be published on each network (POCKET.md, "Publishing and
renewing the materials").

| Material | File | Draws |
| :-- | :-- | :-- |
| body | `card-body.glsl` | The card itself: plastic or metal, its gradient, sheen, frost, the raised wordmark (`relief`), the procedural stipple, lit by the tilt. |
| ink | `card-ink.glsl` | One channel of a mask in a colour: satin band, grain, foil and its catch colour. With `cut` it erases instead (the punch). |
| coat | `card-coat.glsl` | The glossy clear coat over everything beneath it: a softbox reflection and a highlight that slide with the tilt. |
| sticker | `card-sticker.glsl` | The caution tab: a lifted, glossy sticker with its symbol. |
| progress | `card-progress.glsl` | The candidate's progress line, inlaid, with no image. |

The last layer's output is drawn over whatever is behind the card by its alpha, without premultiplication,
on Android and iOS alike (the RFC above; `MaterialsSurface.kt` and `MaterialLayerCompilation.swift` in
`trinity-user-agents`). That is what lets the punch cut the card out.

## The gallery

```sh
npm run humanity:card:gallery
npm run humanity:card:gallery -- --explorer <path to the design explorer's html>
```

Draws every look (device, candidates at five progress points, every rank, caution and suspended on a few
ranks) with `webgl.ts`, the browser renderer that follows the host's Shaderlab semantics (uniforms, noise,
tilt, the last layer's blending), in headless Chromium. It writes a contact sheet at rest, tilted and at
the catch to `apps/humanity-app/.card-gallery/cards.png` and each shot to `.card-gallery/shots/`. With
`--explorer` it shoots the design explorer's cards beside ours. Look at it after every change.

## The three surfaces

- **The materials card** (this folder): the design. Change a look here first.
- **The flat card** (`pocket/humanity-face.ts`), for hosts that draw no materials, follows the materials
  card as far as the host's renderer nodes allow. It still reads the interim colours in
  `pocket/flat-designs.ts` and is to be moved onto `designs.ts`.
- **The app's own card** (`apps/humanity-app/src/features/card/components/MemberCard.tsx`) draws
  this card. It takes the card state the Pocket card's road (`toPocketFaceState`, then `lookOf`, in
  `cardLookOf`), draws the art on a DOM canvas (`drawCardArt`) and the layers with `webgl.ts`, from the
  local `material-sources.ts`, so nothing is fetched (`components/card-canvas.ts`). The back it turns
  over to is the same body and coat with no art, mirrored. It is lit by the device's orientation where
  the page may read it without a prompt, otherwise by a hovering pointer or a dragged finger, with the
  material's idle drift when nothing drives it (none of it under reduced motion), and it draws only on
  demand and only on screen (`hooks/use-card-surface.ts`). Where there is no WebGL2, the materials
  fail, or while they load, it is a small CSS card (`cardFaceOf` in `domain/card-look.ts`,
  `CardFace.tsx`) whose every colour is read from `designs.ts` and every position from
  `pocket/card-layout.ts`: restyle here and both follow. The name and status stay in the DOM for
  screen readers either way. Screenshots of it in every look: see the app's README.
