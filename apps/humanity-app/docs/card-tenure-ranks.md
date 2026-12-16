# Card tenure ranks

The ranks a member's card is meant to move through as they stay a member,
and how the card looks at each one. The materials card draws them
(`RANK_DESIGNS` in `packages/humanity-shared/src/card-looks/designs.ts`, see
[the card looks' guide](../../../packages/humanity-shared/src/card-looks/README.md));
the flat card does not yet. This page is where the design was worked out.

The names, weeks and looks come from the product notes quoted in full at the
end. The values under "The card so far" are a first pass, drawn with the
materials card's shaders in a design prototype. Treat them as a starting
point, not a spec.

## How a card earns its rank

- A rank counts the **games a member attended while recognised**, which the
  runtime keeps on the participant record as
  `Score.Participants[..].attended_games_while_recognized`. The card reads that
  number and nothing else (`tenureGames` on the card's member states,
  `packages/humanity-shared/src/card/humanity-card-state.ts`).
- **One game is one week.** The notes give the ranks in weeks and years; a
  production network plays one game a week, so a week of tenure is one game
  and Veteran, a year, is 52. `packages/humanity-shared/src/card-looks/tenure.ts`
  writes the ladder that way (`weeks(13)`, `years(1)`) and converts it with
  `GAMES_PER_WEEK`, the one place time becomes games.
- **Test networks climb faster, on purpose.** Previewnet and Paseo play games
  far more often than once a week, so the same ladder takes days there
  instead of a year. Nothing scales it back: the ladder counts games.
- It only grows. A missed week adds nothing and takes nothing away, so a rank
  is never lost; the streak, which restarts at a miss, is a different number.
- A game missed doesn't count, and nor does one played while **Suspended**,
  when the member is not recognised. A game played under **Caution** counts:
  Caution is only a warning, and the member is still recognised.
- A member with no participant record (recognised by another method and never
  in the games), or on a runtime that does not keep the count, has a tenure
  that is not known. The card is the first rank's metal and its status line
  reads plain "Member", so it never claims a rank nothing backs. A recorded
  tenure of 0 games is known, and is the first rank, "Fresh Member".
- Every member card keeps the same layout, lettering, mark and QR. Only the
  card's material changes from rank to rank.
- The status line names the rank: "Fresh Member", "Strong Member" and so on,
  or plain "Member" where the tenure is not known.

## The ranks to support first

| Rank             | Weeks (games) | The notes                                                        | The card so far                                                       |
| :--------------- | ------------: | :--------------------------------------------------------------- | :-------------------------------------------------------------------- |
| Fresh Member     |             1 | Mid-silver, a bit shiny, noise-floor texture                     | Mid-silver, brushed and grainy, a faint white sheen                   |
| Returning Member |             2 | Mid-silver with a pink sheen                                     | The same silver with a pink sheen                                     |
| Regular Member   |             4 | Mid-silver with a green-blue sheen                               | The same silver with a green-blue sheen                               |
| Familiar Member  |             8 | Mid-silver with a blue-purple sheen                              | The same silver with a blue-purple sheen                              |
| Reliable Member  |            13 | Dark silver, smooth, only slightly shiny, subtle polka stippling | Dark silver, a faint white sheen, a polka stipple behind the wordmark |
| Strong Member    |            26 | Dark silver with a rose-gold sheen                               | The same dark silver with a rose-gold sheen                           |
| Enduring Member  |            39 | Dark silver with an aubergine sheen                              | The same dark silver with an aubergine sheen                          |
| Veteran Member   |   52 (1 year) | Black                                                            | Black, a faint white sheen                                            |

The values, in the terms of a card design
(`packages/humanity-shared/src/card-looks/designs.ts`, which holds the
values the card draws today). The coloured sheen and the stipple are
arguments of the body material
(`packages/humanity-shared/src/card-looks/materials/card-body.glsl`).

| Family      | Body (`tint` → `tint2`) | `frost` | `relief` | Ink       | Mark           | QR        |
| :---------- | :---------------------- | ------: | -------: | :-------- | :------------- | :-------- |
| Mid-silver  | `#C9CDD2` → `#8E939A`   |     0.5 |      1.8 | `#1C1E22` | foil `#565C64` | `#555A62` |
| Dark silver | `#3B3E45` → `#1F2126`   |    0.35 |      1.6 | `#FFFFFF` | foil `#C8CCD2` | `#C9CCD2` |
| Black       | `#2C2E33` → `#0D0E11`   |       0 |        2 | `#EDEDEF` | foil `#D9DCE0` | `#8E9299` |

Reliable draws its dark silver a step lighter, `#50545B` → `#2B2E33`, so the
step from it down to Veteran's black stays plain.

Two of these values changed after the first pass, for legibility:

- **The dark silver is darker.** The first pass's `#80858D` → `#4A4E55`,
  with Strong's and Enduring's strong, light sheens, printed the white name
  at about 2:1 on those two cards. The metal is now dark enough that the name
  reads at 4:1 or better and the status line at 3:1 or better on all three
  dark silver ranks, at rest, tilted and at the catch, on the materials card
  and the flat card alike. The ink went to pure white (`#F0F1F3` before), the
  QR glyph to `#C9CCD2` (`#B4B8BF`), and Strong's and Enduring's sheens are
  fainter (below). A first step to `#45484F` → `#24262B` still left Strong's
  status line just under 3:1, so the family's metal is a step darker than
  that; Reliable keeps a lighter one of its own.
- **The silvers' foil mark is a mid grey.** The first pass's near-white foil
  (`#E3E6EA`) all but vanished on the light metal at rest, at about 1.2:1.
  `#565C64` shows at rest as a mid grey of about `#9DA3AB`, about 2:1 (the
  foil's sweep lifts it over its colour), and still turns the rank's colour
  at the catch.

Each rank but Fresh, Reliable and Veteran has a colour of its own, and the
colour shows in three places, so neighbouring ranks are easy to tell apart:

- **The sheen.** The one soft band of light is the rank's sheen colour.
- **A cast in the body.** The body's shadow side (`tint2`) is mixed 16% toward
  the rank colour, and its light side (`tint`) 6% on mid-silver, 8% on dark
  silver.
- **The mark.** The foil Polkadot mark turns the rank colour, but only when the
  card is tilted the right way. At rest it stays silver.

| Rank      | Sheen colour | Sheen amount | Rank colour | Extra               |
| :-------- | :----------- | -----------: | :---------- | :------------------ |
| Fresh     | `#FFFFFF`    |          0.3 |             |                     |
| Returning | `#FF9EC8`    |          0.8 | `#FF5FA2`   |                     |
| Regular   | `#7FE0D2`    |          0.8 | `#22C7B0`   |                     |
| Familiar  | `#9C8CFF`    |         0.85 | `#7A62FF`   |                     |
| Reliable  | `#FFFFFF`    |         0.15 |             | polka stipple, 0.35 |
| Strong    | `#F2A37C`    |          0.4 | `#EE9A70`   | polka stipple, 0.35 |
| Enduring  | `#C46BB0`    |         0.45 | `#B4479A`   | polka stipple, 0.35 |
| Veteran   | `#FFFFFF`    |         0.15 |             |                     |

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

Before membership the card is white plastic. Devicehood is plain. A
candidate then moves through one rank per game played out of the six needed to
become a member. Each rank warms the accent, and the progress stripe fills one
more segment. The accent colours the mark (printed, not foil), the stripe and
a faint sheen. Today's candidate card is smoky plastic with the progress
stripe, and today's Devicehood card is frosted white plastic.

| Card       | Status line          | Played | Body (`tint` → `tint2`) | Accent    |
| :--------- | :------------------- | -----: | :---------------------- | :-------- |
| Devicehood | Devicehood           |        | `#F4F5F6` → `#D6D8DC`   | `#8E939A` |
| Spark      | Candidate · Spark    |    1/6 | `#F4F5F6` → `#DCDDD6`   | `#E7B416` |
| Ignition   | Candidate · Ignition |    2/6 | `#F4F5F6` → `#DEDAD2`   | `#E9961B` |
| Flame      | Candidate · Flame    |    3/6 | `#F4F5F6` → `#E0D6CF`   | `#E8701E` |
| Fire       | Candidate · Fire     |    4/6 | `#F4F5F6` → `#E1D2D1`   | `#D23A33` |
| Blaze      | Candidate · Blaze    |    5/6 | `#F4F5F6` → `#DDCDD0`   | `#8A2233` |

These cards must look cheaper than any member card, so that membership is the
step up. Where a member card is metal with a raised wordmark and a foil mark,
the cards before membership are matte plastic, printed:

- **Matte.** `frost` 0.9, a coat of 0.12, a sheen of 0.06 in the accent
  colour. Ink `#2E3036`, QR `#9CA1AA`.
- **The mark is printed** in the accent colour, never foil.
- **The wordmark is printed flat.** No relief: it's printed in an ink a
  shade off the card, `#BCC0C6` mixed 22% toward the accent, at 0.7, with a
  light metallic sweep (foil 0.18). A version pressed into the card
  (`relief` -1.6) was compared and dropped.

The notes' "background/texture variation" per rank isn't designed yet.

## Decided so far

- **Printed before membership, raised for members.** Devicehood and the
  candidate cards are printed flat. Only member cards get a raised wordmark
  and a foil mark.
- **Satin ink on every card.** The name, status line, QR and stripe are
  printed in a satin ink. A soft band of sheen slides across the ink as the
  card tilts, separately from the card's own light, so it reads as ink on the
  card rather than part of it.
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
