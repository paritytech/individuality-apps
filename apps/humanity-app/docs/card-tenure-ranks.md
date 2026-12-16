# Card tenure ranks

The ranks a member's card is meant to move through as they stay a member,
and how the card would look at each one. Nothing here is built yet: today
every member gets the same emerald glass card (`cardDesignOf` in
`packages/humanity-shared/src/pocket/card-designs.ts`). This page is where
the design is worked out until it is.

The names, weeks and looks come from the product notes quoted in full at the
end. The values under "The card so far" are a first pass, drawn with the
materials card's shaders in a design prototype. Treat them as a starting
point, not a spec.

## How a card earns its rank

- A rank counts the **total weeks a member passed proof of personhood**.
- Weeks under **Caution** or while **Suspended** don't count.
- Every member card keeps the same layout, lettering, mark and QR. Only the
  card's material changes from rank to rank.
- The status line names the rank: "Fresh Member", "Strong Member" and so on.

## The ranks to support first

| Rank             |       Weeks | The notes                                                        | The card so far                                                       |
| :--------------- | ----------: | :--------------------------------------------------------------- | :-------------------------------------------------------------------- |
| Fresh Member     |           1 | Mid-silver, a bit shiny, noise-floor texture                     | Mid-silver, brushed and grainy, a faint white sheen                   |
| Returning Member |           2 | Mid-silver with a pink sheen                                     | The same silver with a pink sheen                                     |
| Regular Member   |           4 | Mid-silver with a green-blue sheen                               | The same silver with a green-blue sheen                               |
| Familiar Member  |           8 | Mid-silver with a blue-purple sheen                              | The same silver with a blue-purple sheen                              |
| Reliable Member  |          13 | Dark silver, smooth, only slightly shiny, subtle polka stippling | Dark silver, a faint white sheen, a polka stipple behind the wordmark |
| Strong Member    |          26 | Dark silver with a rose-gold sheen                               | The same dark silver with a rose-gold sheen                           |
| Enduring Member  |          39 | Dark silver with an aubergine sheen                              | The same dark silver with an aubergine sheen                          |
| Veteran Member   | 52 (1 year) | Black                                                            | Black, a faint white sheen                                            |

The first-pass values, in the terms of a card design
(`packages/humanity-shared/src/pocket/card-designs.ts`). The coloured sheen
and the stipple are new: today's glass material
(`packages/humanity-shared/src/pocket/materials/card-glass.glsl`) has a white
sheen only and no stipple.

| Family      | Body (`tint` → `tint2`) | `frost` | `relief` | Ink       | Mark           |
| :---------- | :---------------------- | ------: | -------: | :-------- | :------------- |
| Mid-silver  | `#C9CDD2` → `#8E939A`   |     0.5 |      1.8 | `#1C1E22` | foil `#E3E6EA` |
| Dark silver | `#80858D` → `#4A4E55`   |    0.35 |      1.6 | `#F0F1F3` | foil `#C8CCD2` |
| Black       | `#2C2E33` → `#0D0E11`   |       0 |        2 | `#EDEDEF` | foil `#D9DCE0` |

| Rank      | Sheen colour | Sheen amount | Extra               |
| :-------- | :----------- | -----------: | :------------------ |
| Fresh     | `#FFFFFF`    |          0.2 |                     |
| Returning | `#FF9EC8`    |         0.55 |                     |
| Regular   | `#7FE0D2`    |         0.55 |                     |
| Familiar  | `#9C8CFF`    |          0.6 |                     |
| Reliable  | `#FFFFFF`    |         0.15 | polka stipple, 0.35 |
| Strong    | `#F4B69A`    |         0.55 | polka stipple, 0.35 |
| Enduring  | `#B46A9E`    |          0.6 | polka stipple, 0.35 |
| Veteran   | `#FFFFFF`    |         0.15 |                     |

On the metal cards the surface is rougher than today's emerald glass:

- **One sheen, not two.** There is one broad, soft diagonal sheen. The
  glass card's second, window-like band is left out.
- **Grain.** A fine noise grain covers the whole card, whatever its frost.
  This is the notes' "noise-floor texture".

## Later ranks

Only a glimpse for now. Each one is black with a GPU effect of its own,
still to be designed.

| Rank            | Weeks in the notes | Years in the notes |
| :-------------- | -----------------: | :----------------- |
| Hero Member     |                 78 | 1.5                |
| Legend Member   |                104 | 2                  |
| Mythic Member   |                208 | 3                  |
| Immortal Member |                312 | 4                  |
| Apex Member     |                416 | 5                  |
| Eternal Member  |                416 | 10                 |

From Mythic on, the weeks and years in the notes don't agree. 208 weeks is
4 years, not 3, and Apex and Eternal both say 416 weeks. Confirm which is
meant before building these.

## Before membership

The candidate journey runs on glossy white plastic, one rank per game played
out of the six needed to become a member. Each rank adds an accent colour and
a texture variation: Spark (1 of 6, yellow), Ignition (2, amber), Flame (3,
orange), Fire (4, red), Blaze (5, maroon). Today's candidate card is smoky
plastic with the progress stripe.

## Decided so far

- **No score marks.** The notes put diagonal score marks across a card to show
  progress within a card family. They're left off. How the card says how far
  along a member is will be worked out separately, together with the wording.
- **Caution doesn't change the card.** A member under Caution is still a
  member, only at risk, so the card keeps its rank, colour and light. Caution
  only adds a mark on top, most likely a sticker. Which sticker is still being
  explored.
- **Suspended greys the card out and cancels it.** The card's own effects are
  turned down (no sheen or glow, frosted, the mark printed flat). Then the
  colour, the shine and most of the contrast are taken out, while the name and
  status stay readable. The card is cancelled the way an ID card is, with a
  punched hole and a cut corner. It keeps its rank, so the status line reads
  "Veteran Member · Suspended".

## The notes, as sent

```text
Ranks come with total number of weeks where PoP was passed. Weeks under caution and when suspended don't count.

Icons to represent rank are tiny versions of ID card, with equivalent materials and GPU FX. Diagonal scores are made across cards to denote progress through the card type.

Basic (Personhood Lite/pre-membership):
Glossy white "plastic" card with subtle Polkadot background. Otherwise plain.
There will be a journey of rank within this "candidate" portion for how close to becoming a member one is.
Active -5 (played 1/6):
Spark
Yellow accent & background/texture variation 1
Active -4 (played 2/6):
Ignition
Amber accent & background/texture variation 2
Active -3 (played 3/6):
Flame
Orange accent & background/texture variation 3
Active -2 (played 4/6):
Fire
Red accent & background/texture variation 4
Active -1 (played 5/6):
Blaze
Maroon accent & background/texture variation 5
Active 1:
Mid-Silver, a bit shiny, noise-floor texture.
Fresh Member
Active 2:
Mid-Silver, a bit shiny, noise-floor texture, with pink sheen (and/or interesting material effect)
Returning Member
Active 4: Mid-Silver with green-blue sheen (and/or interesting material effect)
Regular Member
Active 8: Mid-Silver with blue-purple sheen (and/or interesting material effect)
Familiar Member
Active 13: Dark-Silver, smooth only slightly shiny, subtle polka stipling texture
Reliable Member
Active 26: Dark-Silver with rose-gold sheen (and/or interesting material effect)
Strong Member
Active 39: Dark-Silver with aubergine sheen (and/or interesting material effect)
Enduring Member
Active 52 (1y): Black
Veteran Member
Active 78 (1.5y): Black with interesting GPU effect 1
Hero Member
Active 104 (2y): Black with interesting GPU effect 1
Legend Member
Active 208 (3y): Black with interesting GPU effect 2
Mythic Member
Active 312 (4y): Black with interesting GPU effect 3
Immortal Member
Active 416 (5y): Black with interesting GPU effect 4
Apex Member
Active 416 (10y): Black with interesting GPU effect 5
Eternal Member
```
