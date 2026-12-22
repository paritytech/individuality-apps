# The Pocket card

The product's Pocket card: a live face drawn by the worker, and static faces for the host's approval
sheet.

- `src/pocket-card.ts` registers the card with `getPocketManager().drawCard` and draws it while the
  host has its render open.
- `@humanity/shared/pocket/card-face.ts` decides which of the card's three faces is drawn (below), and
  the faces are built in `@humanity/shared/pocket/` (`card-blueprint.ts`, `humanity-face.ts` for the flat
  face) and `@humanity/shared/card-looks/` (the materials: [its guide](../../packages/humanity-shared/src/card-looks/README.md)),
  all laid out by `card-looks/card-layout.ts`. **The same modules for both surfaces.**
- `public/pocket/*.json` are generated from them — `npm run humanity:pocket:faces` from the repo root. Never
  edit them by hand; the sheet must not disagree with the card it offers.
- `public/pocket/*.png` and the wordmark's slices in `public/pocket/*wordmark-slices/` (the mark, the QR glyph
  and the wordmark, flat in dark and light and traced, and the flat body's `shade.png` and `sheen.png`) are
  rendered from the SVGs in `packages/humanity-shared/src/card-looks/assets/` at the spots `card-looks/card-layout.ts`
  gives them — `npm run humanity:pocket:images`.

## Which face the card shows

The card has three faces, and the same rule picks one on every host (`cardFaceKind` in `card-face.ts`):

| Situation | Face |
| :-- | :-- |
| Not set up: just added, the first read failed, the person has not shared who they are, or their account is unavailable | **Blueprint** |
| Set up, the host draws materials, the art is still being drawn | Whatever the host shows: last time's card, or the blueprint of a card just added |
| Set up, the host draws materials | **Materials**, over the blueprint while the host loads them |
| Set up, the host draws none, reported them failing in the last 10 minutes, or the art failed or took over 10 s | **Flat** |

Every standing has a materials face, Caution and Suspended included.

- **Blueprint** (`card-blueprint.ts`): a drafting sheet of the card in hairlines on the screen's ground, the
  grid and guide circles of an icon template with the mark, QR glyph and wordmark traced where the card
  draws them. It shows nothing about anyone. It is the card's published preview, so it is what a card
  shows from the moment it is added until the worker first draws it, and it is the `Materials` node's
  children, which a host draws while it loads the materials. So the blueprint means the materials card
  is coming. The Polkadot app's iOS and Android apps bundle a copy of `blueprint.json` and the `blueprint-*`
  images (`AssetPinnedPocketCards` in `trinity-user-agents`) as the card's placeholder at first launch: copy
  them there again whenever they change.
- **Materials** (`card-looks/layers.ts`): see [Materials](#materials).
- **Flat** (`humanity-face.ts`): the materials card at rest, for a host that draws none or
  reports them failing (`renderer.failureSubscribe`: an expired material, one it could not check or
  compile). The same look, layout and design's colours, reached with tokens and opacity (`card-looks/flat.ts`). Once the host
  reports a failure for the card the worker draws it flat, and a render opened ten minutes later tries
  the materials again (a missing material may be a fetch that failed offline).

A read that *failed* never replaces a face from a read that worked, so a hiccup never takes a card back to
its blueprint; a read that finds the card *not set up* does, since that is the truth about it (see
"Keeping the face current").

Vite copies `public/` into `dist/` verbatim, so the faces land at `pocket/*.json` inside the worker
archive — where a published `pocket.cards[].preview` path resolves from. No build config change.

## Publishing it

The Polkadot app pins a `humanity` card for the `peopl` product on its own, drawn from a face bundled
with the app: a copy of the blueprint. A host asks this worker to draw
the card only once the worker's record on `worker.<label>.<tld>` lists it, which is the worker entry in
`apps/humanity-app/deploy/bulletin-deploy.config.ts`:

```ts
includes: { chat: false, pocket: true },
pocket: { cards: [{ id: "humanity", title: "Humanity", preview: "pocket/blueprint.json" }] },
```

bulletin-deploy 0.19.x publishes `includes` but drops `pocket`, so `npm run humanity:setup` follows the CLI
with `apps/humanity-app/scripts/publish-pocket-cards.mts`, which adds the cards to the record the CLI just wrote, signed
with the same key. Every deploy runs both; the CLI's next publish removes the cards and this puts them
back a few seconds later. `npm run humanity:pocket:publish -- --env preview --dry-run` (with
`DEPLOY_DOMAIN=<label>.testnet`) shows what is published and what it would write, without signing.
`npm run humanity:dotns:resolve -- worker.<label>.<tld>` shows the live record.

## Simulating a standing

The app's debug panel (`#/debug`, in a build with `VITE_DEBUG_PANEL=true`) writes the picked card
scenario to the product's host storage, and a worker built with the same flag polls it every two
seconds while its card is on screen, so **Candidate**, **Caution** and the rest show up on the
native card as well as in the app. With **Candidate** picked, the panel's **Score** and
**Threshold** steppers move the progress stripe, its heat and the home copy on both cards (past
twelve point is a tenth of the threshold's share of the stripe). With **Membership ready**,
**Member**, **Caution** or **Suspended** picked, the **Tenure** chips pick the rank the card is
drawn at (each rank's first week, carried as the record's games while recognised); Member and
Membership ready also have a **Streak** stepper, the run of weeks the home counts (no card is
ranked by it). **Devicehood** is the plain card. **Read from chain** clears it. A
worker built without the flag compiles that read out, so picking a state in the panel then leaves
the card alone.

A host caches the worker bundle and keeps the worker warm, so after a rebuild restart the host app
before looking at the card again.

## What the format is

A renderer tree, `{ "tag": ..., "value": { modifiers, props, children } }` per node. The vocabulary
is fixed and small: `Nil`, `String`, `Box`, `Column`, `Row`, `Spacer`, `Text`, `Button`, `TextField`,
`Image`, `Effect`.

Two rules that catch most first attempts:

- `Padding` and `Margin` need **`top` and `end`**. `bottom` defaults to `top`, `start` to `end`, so
  `{ "top": 20, "end": 20 }` is 20 all round. Omitting `end` is a missing-field error.
- Sizes are non-negative whole numbers. `16.5` is refused rather than rounded.

## The flat card

The flat face is the materials card at rest, built in the host's vocabulary (`humanity-face.ts`). It asks
`lookOf` for the look, like the materials card, and takes its colours from the same `CardDesign`
through `card-looks/flat.ts`, so a look is restyled once, in `card-looks/designs.ts`, for both. Every part
is where the materials card's art puts it (`card-looks/card-layout.ts`). The vocabulary names no colours, but opacity
composes: the body is `FgPrimary`, `FgSecondary` and a hue token (`FgError`, `FgWarning`, `FgSuccess`)
laid over the `BgSurfaceMain` ground at the opacities closest to the design's colour at rest, with
`shade.png` and `sheen.png` over it for the body's gradient and its sheen. The ink is the ground's near-black
or `FgPrimary`'s near-white at the opacity that lands on the design's ink. Caution adds the amber tab and
Suspended the hole and the cut corner, over the member's unchanged card. How each look maps, and what it
cannot match, is in [the card looks' guide](../../packages/humanity-shared/src/card-looks/README.md#the-flat-card);
`npm run humanity:card:gallery` draws each flat card beside its materials card.

A candidate's progress line is one continuous bar under the status line, at `STRIPE_BOX`, laid out for
the narrowest card (`STRIPE_WIDTH`) and filled by the share of the threshold covered. On the flat face the
worker eases it: the host shows the card's last face before the worker runs, so the worker keeps the share
it last drew (`pocket:last-fill` in the product's storage) and eases from there. An unchanged standing holds
still, a moved one eases across, and a card that has never drawn a line fills in from empty. The materials
card draws it at its standing at once: the line's length is a material argument, but each frame of an ease
would send the whole face again, its inline art included, for the host to decode and keep.

### Gaps to take to the renderer

What the app's card does that no product face can, as of `@parity/product-sdk-renderer` 0.2.0
against the Android host. Each is a protocol change (`truapi` `custom_renderer`), not something to
fake here, and has been raised with the host:

- **Colour.** Nine theme-bound tokens and no literal colour. Greys are reachable only by stacking
  tokens with opacity, which inverts in a light theme (`BgSurfaceMain` and `FgPrimary` swap
  ends, so white plastic draws dark), and hues are limited to red, amber and green: no blue or
  violet, so Familiar's lilac and Enduring's plum draw as greys. The Android host already models a
  `FG_STATIC_WHITE` the core enum cannot reach.
- **Gradients.** None in the vocabulary (stacked bands faking a ramp drew lines on iOS). The body's
  gradient and its sheen are near-black and near-white alpha ramps in the archive (`shade.png`,
  `sheen.png`) stretched over the card, which follow no theme and carry no hue: a rank's coloured
  sheen is a white one over a tinted body. `Effect::Rainbow` is a single fixed six-colour linear
  gradient drawn over its children.
- **Transparency.** Nothing takes paint away: the blending modes have no clear or erase, and there is
  no clip shape. Suspended's hole and cut corner are painted `BgSurfaceMain`, the Pocket's ground,
  where the materials card truly cuts them out.
- **Typography.** Five presets: no serif and nothing above 32sp (the wordmark is an image in the archive for that reason),
  nothing between 16 and the bold 32 (the name is 16 regular against the art's Inter Medium 21), no
  weight choice, no letter-spacing (the status line is tracked 0.4), no `text-transform`, no
  `maxLines`/ellipsis/alignment.
- **Transforms.** No rotate, skew or offset, and no triangle: Suspended's cut corner is a stair of
  1dp rows. The wordmark bleeds off the left edge only because its image is
  cut that way, and off the right as a row of 12dp slices past the narrowest card (`WORDMARK_SLICES`):
  Android fits an image wider than its card into the card instead of clipping it. The blueprint draws one
  crop scaled to the card's width instead (`BLUEPRINT_WORDMARK`), so its letters can move a little when the
  real card takes over. Once Android clips ([issue](https://github.com/paritytech/trinity-user-agents/issues/2827)),
  one image at its real size can serve both, and the blueprint then matches the materials card exactly.
- **Layout.** No flex weight or fractional fill, so the progress line is sized for a 330dp card and
  ends short of the materials line on a wider one. No per-corner radius (the caution tab squares its
  right-hand corners with a second box), no `Clip`.
- **Filters and shadows.** No blur, no drop shadow under the card or the tab, no inset shadow.
- **Image formats.** Android decodes SVG, iOS does not (SwiftUI `AsyncImage`), so a face ships
  PNG or WebP only. The mark, the QR glyph and the wordmark are rendered at 3x from the SVGs in
  `packages/humanity-shared/src/card-looks/assets/`, which do not ship (`npm run humanity:pocket:images`). An image
  takes no colour token, so they do not follow a light theme: the blueprint's white lines would not show
  on one.
- **Images in a dev loop.** `Image` resolves only from Bulletin or the *published* worker archive,
  so a face served from a laptop draws none, and the grain texture cannot be iterated on
  from there.
- **Animation.** None in the format. The progress line's fill is eased by the worker sending about fifteen
  trees over 0.9s (`apps/humanity-worker/src/pocket-card.ts`), which the host decodes, redraws and keeps
  one by one: it works for a short fill, and could not carry anything continuous. The parallax
  tilt has no home.
- **What the worker knows** (ours, not the renderer's). `createPocketCardDeps` in `src/host-deps.ts`
  reads the same card as the app (`readHumanityCard`) and turns it into a face with `pocketFaceOf`
  (`@humanity/shared/pocket/pocket-face-state.ts`), the function the app uses too, so the name and
  the state agree with the app's card. See "Keeping the face current" below.

## Materials

Where the host draws [materials](https://github.com/paritytech/trinity-user-agents/blob/main/docs/rfcs/materials.md)
(the Android and iOS apps with them switched on), the card is a physical object rather than flat greys:
white plastic for Devicehood, plastic whose print darkens as a candidate nears membership, and a metal per
tenure rank for a member, each lit by the phone's tilt; Caution adds a sticker tab on the edge, Suspended
a punched hole and a cut corner. The card on a host that does not draw materials is flat. What each
standing looks like, and how to change it, is in [the card looks' guide](../../packages/humanity-shared/src/card-looks/README.md).

- The worker asks `system.featureSupported(Materials)` once when it starts (`src/host-deps.ts`); no answer
  in two seconds is a no. A host that cannot read a `Materials` node refuses the whole tree, so the node is
  never sent to one.
- `@humanity/shared/card-looks/layers.ts` builds the layers of the card's look (`lookOf` in `look.ts`);
  `card-face.ts` lays them in one `Materials` node over the blueprint, which a host draws while it loads
  them. A host that reports them failing gets the flat card from then on.
- `src/card-art.ts` draws what the card shows (name, status, mark, wordmark, QR glyph, the tab's and the
  punch's masks) with `@humanity/shared/card-looks/art.ts` on a canvas, as inline PNG masks under the
  host's 64 KiB limit. The name and status are set in Inter (`card-looks/assets/inter-400.woff2` and
  `inter-500.woff2`), the font the phone draws the flat card's text in.
- The last layer is drawn over whatever is behind the card, by its alpha, on Android and iOS alike, so the
  suspended card's hole and cut corner are cut out of it and the Pocket shows through.
- **The materials card is the design; the flat card follows it.** Change a look on the materials card
  first, then bring the flat card as close as the host's renderer nodes allow. Never shrink the materials
  card to what the flat card can draw: where the flat card falls short (its text comes only in the SDK's
  presets, so the name is 16 there against the art's 21), the gap stays and is noted in `card-looks/card-layout.ts`.
- The materials are `packages/humanity-shared/src/card-looks/materials/*.glsl`, named by their BLAKE2b-256,
  which the tests check. The host fetches them from the network's Bulletin by that ID, so **each network
  needs them published, and renewed before Bulletin's retention (about 14 days) runs out**; a missing one
  falls back to the flat card. An edited file is a new material with a new ID.
- A candidate's progress line is drawn at its standing, not eased, by its own material, with no image.
- `npm run humanity:card:gallery` draws every look with the same layers in a browser (`card-looks/webgl.ts`)
  into `apps/humanity-app/.card-gallery/cards.png`: see the guide.

### When a card shows materials

For a card that is set up, all of these must hold, or it is flat:

| | |
| :-- | :-- |
| Host | The Android or iOS app, with materials on: both follow the `materials_enabled` remote flag, read at launch (a missing flag is off). An Android debug-menu switch for it is in review ([trinity-user-agents#2391](https://github.com/paritytech/trinity-user-agents/pull/2391)). |
| Standing | Any: every look has a materials face (`card-looks/designs.ts`, [the tenure ranks](../humanity-app/docs/card-tenure-ranks.md)). |
| Materials | All five published on the network's Bulletin and not yet expired. |
| Art | The worker could draw the masks (a canvas, and each PNG under 64 KiB). |

A host that drops materials mid-way draws the blueprint under the stack; one that reports it (a lost or
expired material) gets the flat card from the worker at once. Materials are expected to work wherever a
host says it draws them, so a host that drops them without a report is a host bug.

### Publishing and renewing the materials

`scripts/publish-materials.mjs` submits the five files with a throwaway CLI account, never a personal
mnemonic, and prints the ID each was stored under:

```sh
truapi-host signing-host --network previewnet --session cardmaterials \
  --base-path ~/.cache/humanity-materials-host --auto-accept --product-id localhost:5179 \
  --script apps/humanity-worker/scripts/publish-materials.mjs
```

Run it from the repository root, for `previewnet` and `paseo-next-v2`:

- before a release reaches a network, and after a previewnet reset;
- after editing a `.glsl` file: the edit is a new material, so update `CARD_MATERIALS` in `card-looks/materials.ts` (the test
  names the new hash) and publish;
- every 10 days or so, until hosts renew Bulletin data themselves
  ([RFC #1833](https://github.com/paritytech/trinity-user-agents/pull/1833)). A submit of the same bytes
  stores them again under the same ID.

To check a network without a phone, write any card face from `materialsFace` to a file and run
`truapi-host materials resolve --network <network> <file>`: it prints `ready, <n> layers`, or the layer that
falls back and why (`NotFound` is an unpublished or expired material). `--metal` builds the shaders the
way iOS would.

### Trying it on a phone

In a build with materials on (the remote flag, or on Android **Debug menu → Materials (shaders)** once
[#2391](https://github.com/paritytech/trinity-user-agents/pull/2391) is in), add a card with
`polkadotapp://pocket/add?product=<name>&card=humanity`. A PR's preview is
`<label>-pr<N>-preview.testnet`, on previewnet, which the debug builds run; the iOS debug build answers the
`polkadotappdev://` scheme instead. The nightlies run Paseo, so they take a Paseo name such as staging's
`<label>next.paseo`. The card shows the account's own standing, so trying the other designs takes an
account in that standing.

Colours, the progress line and the tilt response (`TILT`) are arguments in `card-looks/designs.ts`:
changing them needs no publish. The tilt is eased (strong near the resting pose, gentle at the extremes) and never stops: a
card that freezes at full tilt reads as broken.

## Keeping the face current

Two sources feed the face while the host has its render open, and the later read wins:

1. **The worker's own read**, once a minute (`REFRESH_INTERVAL_MS` in `src/pocket-card.ts`), and
   fresh each time the host opens a render. This is what keeps the card current while the app is
   closed.
2. **The app's read**, handed over through the product's host storage under `pocket:face-hint`
   (`@humanity/shared/pocket/pocket-face-hint.ts`). The app writes `{ face, readAt }` whenever a live
   card read made since the page mounted changes what the face would show (`useHumanityCard` →
   `usePocketFaceHint`). The app reads the card every 12s while it is open, and again right after a
   registration or a name claim lands, since those flows invalidate the card query; it writes only
   when the face changes. The worker polls the key every 2s
   (`STORAGE_POLL_INTERVAL_MS`) and draws a hint only when its `readAt` is newer than its own read.

The worker writes the faces of its own reads to the same key, and a write never replaces a later
read's, so the key holds the newest face either side has read (two writers can still interleave
within one storage round trip). A failed read writes nothing and never replaces a face from a read
that worked: it is drawn as the blueprint only while there is nothing better. A read that finds the card
not set up (no shared identity, no account for the game) is a read like any other: it replaces what is
shown with the blueprint and clears the key, so a card never goes on showing someone's standing after
they stop sharing who they are. When the host opens a render again, after the card was off screen or the app
in the background, the worker draws that face at once and its own chain read follows it.

When the face can change at all is the host's call (truapi's Pocket-modality and worker-lifecycle
rules): only an open render can change it, the host opens one only while the card
is on screen, and there is no background wake. On Android the render, and the worker with it,
stops about five seconds after the Pocket leaves the screen or the app goes to the background; on
iOS the worker runs for the session while the card is held, but a face is drawn only while a card
view is visible. Between those, the host shows the last face it stored.

Storage has no change notification and the SDK has no product-initiated redraw, so the poll is
the fastest the app can reach the card. A face changes only when one of the two reads changes
it, and an unchanged face is never sent again: the host stores every face it is sent.
