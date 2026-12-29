# Card looks

What a Humanity card looks like, for every standing, and how it is drawn with
[materials](https://github.com/paritytech/trinity-user-agents/blob/main/docs/rfcs/materials.md).
Read this before changing how a card looks. The Pocket card's wiring (which face a host gets,
publishing the materials, trying it on a phone) is in
[`apps/humanity-worker/POCKET.md`](../../../../apps/humanity-worker/POCKET.md).

## The model

A card is drawn in three steps, each in its own file:

1. **State to look** (`look.ts`): `lookOf(standing)` turns a `CardStanding` into a `CardLook`, made of
   independent aspects: `stage` (device, candidate, member), `rank` (a member's tenure rank, `tenure.ts`),
   `progress` (a candidate's share of the threshold), `status` (the line under the name) and `overlay`
   (none, tab, cut). Every surface asks this one function, so none decides a look on its own.
2. **Look to design** (`designs.ts`): the values each aspect is drawn with. `designOf(look)` picks the
   card's `CardDesign` (body, ink, mark, QR, coat, stipple); the candidate's print ramp, the progress
   line, the tab and the punch have their own constants.
3. **Design to layers** (`layers.ts`): `cardLayers(look, art)` returns the `MaterialInstance[]` the host
   draws, bottom first, one small function per aspect: `bodyLayer`, `wordmarkPrintLayer`, `nameLayer`,
   `markLayer`, `qrLayer`, `progressLayer`, `coatLayer`, `overlayLayers`.

The masks the layers read (name and status, mark, wordmark, QR glyph, the overlays' shapes) are drawn on a
2D canvas by `art.ts` (`drawCardArt`), as inline PNGs: for the host under its 64 KiB limit (`HOST_ART`,
a lower scale when a mask comes out larger), for the app's own card at full scale with no cap. The worker
calls it from `apps/humanity-worker/src/card-art.ts`; the gallery and the app call it in a browser. The
brand shapes it draws are the SVG text in `assets.ts`, which the app's CSS card masks with too, so a page
ships them once. Every part sits where `card-layout.ts` puts it, the geometry every surface shares. The
wordmark runs whole to the widest phone's card (`CARD_PHONE_MAX_WIDTH`, 412dp) and fades out over the next
`WORDMARK_FADE` dp, so a wider card sees it end softly; a longer fade means a wider art, and 24dp put the
the art of a card with the tab or the cut past the host's limit at full scale.

Two canvas features `art.ts` leans on are WebKit risks: `ctx.letterSpacing` (the name's and status
line's tracking) and `ctx.filter` (the blur that rounds the wordmark's relief). Safari came to both late;
where one is missing the art still draws, untracked or with a sharp relief. Check them on an iPhone after
touching that code.

This folder stands alone. It imports nothing from `pocket/`, `card/` or the app (the renderer vocabulary
aside, whose types `flat.ts` speaks): they import it. A surface hands `lookOf` its own record of a
standing, which only has to be a `CardStanding` (the Pocket card's stored `PocketFaceState` is one). `eslint.config.mjs` holds the rule, so a reach back fails `npm run humanity:lint`.

## What each standing shows

| Standing (`CardStanding`) | Look | Card |
| :-- | :-- | :-- |
| `new` | device, no status | White plastic: name, mark and QR glyph. No wordmark, no line. |
| `candidate` (any seat) | candidate, `Candidate`, progress | The same plastic, the wordmark printed in an ink that darkens and thickens as progress rises (`candidatePrint`), and the progress line under the status. |
| `member`, no mark (finishing included) | member, `<Rank> Member` | The rank's metal (`RANK_DESIGNS`) with a raised wordmark, a foil mark that catches the rank's colour at the tilt's edge, and a white sheen or the rank's own. |
| `member`, mark `at-risk` | member, `<Rank> Member · At risk`, overlay `tab` | The member's card unchanged, with an amber sticker tab on the right edge. |
| `member`, mark `out` | member, `<Rank> Member · Not playing`, no overlay | The member's card unchanged. |
| `member`, mark `removable` | member, `<Rank> Member · Can be removed`, overlay `tab` | The member's card unchanged, with the tab. |
| `suspended`, restoring | member, `<Rank> Member · Restoring…`, overlay `cut` | The member's card unchanged, with a punched hole and a cut corner, both truly transparent. The hole's upper rim is in shade, or on the black card, where a shade cannot show, a faint light edge (`punchShadeOf`). |
| `suspended` | member, `<Rank> Member · Suspended`, overlay `cut` | The same. |
| `removed` | member, `Membership ended`, overlay `cut` | The same, and the line no longer says Member. |

The standing is `@individuality/standing`'s (stage, seat, at risk); `toPocketFaceState` turns a card's
state into this, the seat before the risk, and this table only says what each looks like. The two
overlays are the only art: the tab and the cut.

A member's rank is their tenure's (`tenureGames`, the games attended while recognised). Where the tenure
is not known (`null`: no participant record, a runtime that does not keep the count, a face stored
before the field existed), the look has no rank: the card is the first rank's metal and its status reads
plain `Member` (`Member · At risk`, `Member · Suspended`), so it never claims a rank nothing backs. A known
0 is the first rank. Each surface turns what it read into `null` once, where it reads it
(`toPocketFaceState`, `sanitizePocketFaceState`); `lookOf` takes it from there.

The ranks (`tenure.ts`): Fresh, Returning, Regular and Familiar are silver; Reliable, Strong and Enduring
dark silver (stippled); Veteran black. A rank's `family` picks its metal (`FAMILY_DESIGNS` in
`designs.ts`), and its `RANK_STYLES` entry says what sets it apart: its sheen, its colour (a cast in the
body and the foil mark's catch), its own `base` metal where it is lighter or darker than the family's
(Reliable's), and `overrides` for any other value of the family it draws differently (its ink, say).
`RANK_DESIGNS` is the two put together. The dark silver and the silvers' foil mark were changed after the
explorer's first pass, so the white ink and the mark read (the reasons and the numbers are in the tenure
ranks doc). The history of the design is in
[the tenure ranks](../../../../apps/humanity-app/docs/card-tenure-ranks.md).

## Changing a look

- **Restyle an aspect.** Change its values in `designs.ts`. These are material arguments, so a change needs
  no publish: run the gallery and compare. Change a `.glsl` only when no argument can say it.
- **Restyle a rank.** Change its `RANK_STYLES` entry, or give it `overrides`; change a family's metal in
  its function (`silver`, `darkSilver`, `black`), which every rank of the family follows.
- **Add, insert or move a rank.** Exactly these, and nothing else (tried by inserting a rank between two
  others: the type checker asked for step 2, and the one test of step 3 failed, no other):
  1. `tenure.ts`: its row in `LADDER`, where its `fromGames` falls (they rise strictly), with its `label`
     and its `family`. Its id becomes a `TenureRankId`.
  2. `designs.ts`: its entry in `RANK_STYLES`. The type checker fails until there is one.
  3. `tests/card-looks/look.test.ts`: the table test "starts each rank where the notes put it", which pins
     the notes' ladder on purpose and is meant to be updated with it. No other test names a rank's
     place: they walk `TENURE_RANKS`.
  4. `apps/humanity-app/docs/card-tenure-ranks.md`: its row in the tables.
  5. Run the gallery and look at the new row, flat column included: it draws every rank of
     `TENURE_RANKS`, as the debug panel lists them and the app's card and the Pocket card draw them.
- **Add an overlay.** Add it to `CardOverlay` and `lookOf` in `look.ts`, give it a design constant in
  `designs.ts` with the `box` its mask is drawn in (the type checker then asks `OVERLAY_BOX` in `layers.ts`
  for it), draw its mask in `art.ts` (beside `tabMasks` and `punchMasks`) and its layers in
  `overlayLayers`, and add its shapes to the box test in `tests/card-looks/layers.test.ts`. Overlays draw
  last, over the coat, and never change the card under them.
- **Add an aspect.** A new field on `CardLook` (the shape of `look.ts` is shared with the app and the
  flat face: agree it first), its values in `designs.ts`, and one function in `layers.ts` added to
  `cardLayers`.

A layer's arguments are given by name (`materialLayer` in `layers.ts`) and laid out in the order of
`CARD_MATERIALS[..].controls` (`materials.ts`), so two arguments of one type cannot trade places unseen.
`tests/card-looks/layers.test.ts` checks, for every look (the device card, candidates, each rank plain,
with the tab and with the cut, and a member whose tenure is not known):

- that each material's `controls` are its file's `// @control` lines, names and types in order, so a named
  argument lands where the host reads it;
- that each layer has one argument per control, of the control's type;
- that each number is finite and within its control's `min` and `max`;
- the stack's materials, in order, and the aspect each layer draws (the fill, the relief, the catch, the
  cut);
- that each overlay's shapes, as `art.ts` draws them, fit their `box` with room for soft edges.

It cannot tell a right value under a wrong name (`relief: float(body.frost)` passes): the gallery is how
that is seen.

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
| sticker | `card-sticker.glsl` | The tab: a lifted, glossy sticker with its symbol. |
| progress | `card-progress.glsl` | The candidate's progress line, inlaid, with no image. |

The last layer's output is drawn over whatever is behind the card by its alpha, without premultiplication,
on Android and iOS alike (the RFC above; `MaterialsSurface.kt` and `MaterialLayerCompilation.swift` in
`trinity-user-agents`). That is what lets the punch cut the card out.

The surfaces that draw a card without a shader (the flat card, the app's CSS card, the Pocket images under
the flat card) copy the body's look at rest, so they read the shaders' numbers from `material-constants.ts`
(`BODY_FIELD`: the gradient's axis, the sheen's direction, centre, width and strength, the radius; the
drift; the progress line's enamel) rather than writing their own. The `.glsl` files cannot import it, so
`tests/card-looks/material-constants.test.ts` checks each literal in them against it.

### After editing a .glsl

An edited file is a new material. In order:

1. `materials.ts`: the material's new `id`. `npm run humanity:test` (`tests/card-looks/materials.test.ts`)
   names the hash.
2. If a literal that `material-constants.ts` holds moved (the test of that name fails), move the constant
   with it, then run `npm run humanity:pocket:images` (`shade.png`, `sheen.png`) and commit what changed
   under `apps/humanity-worker/public/pocket/`.
3. Run the gallery and compare: the materials columns for the edit, the flat column for what the flat card
   copies of it (`FLAT_LIGHT` in `flat.ts` is fitted against the gallery).
4. Publish the new material on every network before a build that names it reaches one (POCKET.md,
   "Publishing and renewing the materials"). The app's card carries the text itself
   (`material-sources.ts`), so it needs nothing more.

## The gallery

```sh
npm run humanity:card:gallery
npm run humanity:card:gallery -- --explorer <path to the design explorer's html>
```

Draws every look (device, candidates at five progress points, every rank, at risk and suspended on a few
ranks) with `webgl.ts`, the browser renderer that follows the host's Shaderlab semantics (uniforms, noise,
tilt, the last layer's blending), in headless Chromium. Beside the card at rest it draws the look's flat
face (`pocket/humanity-face.ts`), laid out as the DOM the way the Android host lays out a renderer tree
(`apps/humanity-app/scripts/card-gallery/flat-face.ts`), in the dark theme, with the worker archive's PNGs.
It writes a contact sheet (at rest, flat, tilted, at the catch) to `apps/humanity-app/.card-gallery/cards.png`
and each shot to `.card-gallery/shots/` (`<look>-flat.png` for the flat one). With `--explorer` it shoots
the design explorer's cards beside ours. Look at it after every change, the flat column included.

## The three surfaces

- **The materials card** (this folder): the design. Change a look here first.
- **The flat card** (`pocket/humanity-face.ts`, coloured by `flat.ts`), for hosts that draw no materials
  or report them failing: the same `lookOf` and the same `designOf`, drawn as the materials card at rest
  as far as the host's renderer nodes allow. Never shrink a look to what the flat card can draw.
- **The app's own card** (`apps/humanity-app/src/features/card/components/MemberCard.tsx`) draws
  this card. It takes the card state the Pocket card's road (`toPocketFaceState`, then `lookOf`, in
  `cardLookOf`), draws the art on a DOM canvas (`drawCardArt`) and the layers with `webgl.ts`, from the
  local `material-sources.ts`, so nothing is fetched (`components/card-canvas.ts`, loaded with
  `import()` so none of it is in the app's first chunk). The noise image the materials read (32768
  BLAKE2b hashes) is made a slice at a time while the page is idle (`noiseImageSoon`) and kept for the
  page. The back it turns over to is the same body and coat with no art, mirrored. It is lit by the
  device's orientation where the page may read it without a prompt, otherwise by a hovering pointer or a
  dragged finger, with the material's idle drift when nothing drives it (none of it under reduced
  motion), and it draws only on demand and only on screen (`domain/card-surface-engine.ts`, which the
  hook `hooks/use-card-surface.ts` feeds; its tests run it frame by frame). Where there is no WebGL2,
  the materials fail, or while they load, it is a small CSS card (`cardFaceOf` in
  `domain/card-look.ts`, `CardFace.tsx`) whose every colour is read from `designs.ts` and every position
  from `card-layout.ts`: restyle here and both follow. The name and status stay in the DOM for screen
  readers either way. The gallery's materials columns are what it draws; to see it in a look, pick the
  look in the app's debug panel (its scenario override, see the app's README).

## The flat card

A host without materials draws a renderer tree: nine theme tokens, opacity, rounded boxes, text in five
presets and images from the worker archive. `flat.ts` turns a look's `CardDesign` into that, and
`pocket/humanity-face.ts` places it at `card-layout.ts`'s spots.

- **Body.** The design's colour at rest at the top of the card (`tint`, lifted by `FLAT_LIGHT.tint` of the
  sheen's colour), reached by laying `FgPrimary`, `FgSecondary`, `FgError`, `FgWarning` and `FgSuccess`
  over the ground at the opacities `fitBody` finds closest in CIELAB. The gradient to `tint2` is
  `shade.png` (the body material's `smoothstep(0.8 y + 0.2 x)` in the ground's near-black) and the
  broad sheen is `sheen.png` (its band at rest, near-white), both stretched over the card at a strength
  from the design. `FLAT_LIGHT`'s constants are fitted against the gallery.
- **Sheen.** `sheen.png` stands for the sheen's strength, not its colour (no token carries most sheens'
  hues): from about 0.15 on Fresh's faint white sheen to `FLAT_LIGHT.sheenMax` (0.4) on the coloured
  silvers, so Fresh and Familiar, whose bodies the tokens draw alike, still differ. On the dark metals it
  is all but gone, as the materials' sheen adds little light there.
- **Ink.** Name, status line, mark, QR glyph, the progress bar and a candidate's wordmark are each drawn in
  the ground's near-black or `FgPrimary`'s near-white, whichever the design's colour is on its body, at
  the opacity that lands on the colour the materials lay (`INK`'s amounts). The mark and QR glyph come in
  both (`mark.png`, `mark-light.png`, `qr.png`, `qr-light.png`).
- **Name.** Cut short with three dots where it would run past `NAME_ROOM`, the room the materials card's
  art cuts it to (`pocket/flat-name.ts`): a renderer node cannot measure or clip text, so its width is
  estimated from Inter Regular's advances at the preset's size.
- **Mark.** A member's foil mark is drawn as it looks at rest (`foilAtRest` in `material-constants.ts`,
  fitted to the gallery): mid grey on the silvers, near-white on the darker metals. It does not take the
  rank's catch colour: the flat card is the card at rest, and the catch is what the materials card shows
  only when the phone turns the right way; at rest the rank is already in the body, and most catch colours
  have no token.
- **Edge.** A member's card has a 1dp `FgPrimary` border at 0.25 opacity, for the lit hairline the body
  material draws round a metal card's edge, so a member's flat card reads finished where the plastic has
  none.
- **Wordmark.** A candidate's print darkens with `progress` from the same ramp as the materials
  (`candidatePrint`); a member's relief is a faint print a fixed step darker than the body. None on the
  device card.
- **Progress line.** One continuous bar in a faint channel at `STRIPE_BOX`, its length the share reached;
  a bar shorter than it is tall fades in as a dot, as on the materials card. The bar is the line's colour
  lifted as the materials' enamel is at rest, its band and lip included (`FLAT_LIGHT.enamel`, `glaze`).
- **The tab** (at risk, can be removed). The member's card unchanged, with the tab at `CAUTION_TAB`'s box: white vinyl, `FgWarning`
  field, the "!" as a bar and a dot.
- **Suspended.** The member's card unchanged, with the hole and the cut corner painted in `BgSurfaceMain`
  (see the gaps), the hole's rims as crescents of its own circle (the upper one a faint light edge on
  Veteran's black, as on the materials card), and the cut as a stair of 1dp rows over a
  lit stair a little wider. Those two stairs are 116 of its 161 nodes, where any other face has under 50;
  the gallery shows the cheaper corners worse (2dp rows saw the lit edge, and without the lit stair the cut
  all but vanishes), so they stay. `humanity-face.test.ts` pins a node budget for every face, Suspended's
  with the punch's own on top: raise it only after looking at the gallery.

What the renderer leaves out, so the flat card cannot match:

- **Hue.** The tokens carry grey, red, amber and green, and no blue or violet. Familiar's lilac comes out a
  cool grey and Enduring's plum a warm one; Returning and Regular keep most of their pink and teal.
- **Transparency.** Nothing can take paint away (no clear or erase blending, no clip shape), so Suspended's
  hole and cut corner show `BgSurfaceMain`, the Pocket's ground, rather than what is really behind the card.
  It matches wherever the Pocket's ground is that token.
- **Light.** No tilt, no coat, no grain or satin: the sheen sits where it rests, the foil never catches, the
  relief is flat, and the dark silvers' stipple (Reliable's, Strong's and Enduring's, 0.35 on each, barely
  visible at rest) is left out.
- **Theme.** The arithmetic is the dark theme's. In a light theme `BgSurfaceMain` and `FgPrimary` swap, so the
  card inverts (white plastic draws dark), while the images keep their colours.
- **Text.** The name is `TitleMediumRegular` (16, regular) against the art's Inter Medium 21: no larger
  preset below the bold 32 and no weight choice. Its cut is an estimate (see "Name"): a font the host
  draws wider than Inter could still reach the QR glyph.
- **Width.** No fractional widths: the progress line is laid out for the narrowest card (`STRIPE_WIDTH`), so
  on a wider card it ends short of where the materials line does.
- **Shapes.** No triangles, rotations or per-corner radii: the cut corner is a stair of 1dp rows, and the
  tab's right-hand corners are squared by a second box.
