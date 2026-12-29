# Data flow

What the Humanity home and its worker read, what each read waits on, and what
the screen and the Pocket card show while they wait. Keep this in step with the
code: a PR that adds, re-keys or re-gates a read on the home or in the worker
updates this page.

Two runtimes read the same card. The **app** is the page the host opens under
the card. The **worker** is a headless script the host keeps warm: it draws the
Pocket card. They share no memory, only the
product's host storage (see [Shared storage](#shared-storage)). Both build the
card with the same code in `packages/humanity-shared` (`readHumanityCard`, then
`deriveHumanityCardState`), so neither has a state machine of its own: the
state is derived from the chain on every read, and `STATES.md` documents the
transitions the chain makes.

## The app

All of the app's reads go through TanStack Query (`apps/humanity-app/src/shared/chain/query-client.ts`).
Chain reads use one PAPI client per network that talks to the node through
the host bridge (`packages/humanity-shared/src/chain/connection.ts`). Host reads (accounts,
ring keys, local storage) go through the host SDK. Four query families
are persisted to localStorage for 30 days
(`apps/humanity-app/src/shared/chain/query-persistence.ts`): identity, card, current game and
airdrop standing.

### Dependencies

An arrow means "needs the answer of". Grey boxes are host calls,
blue boxes are chain reads, and green boxes are what the person sees.

```mermaid
flowchart LR
  classDef host fill:#eee,stroke:#999,color:#222
  classDef chain fill:#dbe7ff,stroke:#5163f5,color:#222
  classDef ui fill:#dcf5e3,stroke:#2e9b55,color:#222

  visible([page becomes visible<br/>new foreground session])

  Q1["Q1 identity<br/>host getUserId<br/>[chain, humanity-user-id]"]:::host
  Q2["Q2 game account<br/>host getProductAccount(dim2.tld, 1)<br/>[host, game-account, username]"]:::host
  AA["airdrop account<br/>host getProductAccount #1<br/>(useState, not a query)"]:::host

  Q4["Q4 card<br/>~7–9 serial hops, 3 of them host ring-key calls<br/>[chain, humanity-card, username, game]"]:::chain
  Q6["Q6 current game<br/>~3 hops, ~15 reads<br/>[chain, current-game, account, liteKey]"]:::chain
  Q7["Q7 airdrop standing<br/>~5 serial hops<br/>[chain, airdrop-standing, account]"]:::chain
  Q8["Q8 scratched today?<br/>host local KV<br/>[daily-scratch, address, event]"]:::host
  Q9["Q9 prize settled?<br/>host local KV<br/>[prize-settled, address, event]"]:::host

  REG["auto-register<br/>Score.register, signed as Q2<br/>(a write, not a query)"]:::chain
  gate{{"useCardReady<br/>card read landed<br/>in this session?"}}

  HOME["home column<br/>card · under-card · attendance · story"]:::ui
  GAME["next-game block"]:::ui
  DOLLAR["daily-dollar tile"]:::ui

  visible --> gate
  Q1 --> Q2
  Q1 --> Q4
  Q2 -- "in the key" --> Q4
  Q4 --> gate --> HOME
  Q4 -- "finishing, or a restore ready" --> REG -- "invalidates" --> Q4
  Q4 -- "account + lite key" --> Q6 --> GAME
  AA --> Q7
  Q7 -- "eventId" --> Q8 & Q9
  Q4 -- "address" --> Q8 & Q9
  Q8 & Q9 --> DOLLAR
```

### When each read runs

| | Query | Waits on | Fresh for | Refetch | Persisted | Blocks |
|---|---|---|---|---|---|---|
| Q1 | identity | — | `staleTime: 0` | on focus, on reconnect | yes | the card key |
| Q2 | game account | Q1 | `Infinity` | once per page load | no | the card key |
| Q4 | card | Q1, Q2 (key) | `0` | every 12s, on foreground (first) | yes | **the whole home** |
| Q6 | current game | Q4 data | `0` | every 30s, on foreground (after Q4) | yes | next-game block |
| Q7 | airdrop standing | airdrop account | 30s | every 12s, every best block, on foreground (after Q4) | yes | daily-dollar tile |
| Q8 | scratched today | Q4 address, Q7 event | 30s | — | no | daily-dollar tile |
| Q9 | prize settled | Q4 address, Q7 event | 30s | — | no | settled-win restore |
| Q10 | seat path | Q4 data, only for a seat that is out of the games | 60s | every 60s | no | whether the home offers a sign-up to an archived player |

Q4 carries the standing (`@individuality/standing`): the score row, the game
seat (`Game.Players`, or `Game.ArchivedPlayers` with `archived_since`), the
block's time and the tier in force come from the package's one read
(`readChainStanding`), at the card's finalized block, and the Membership ring
is asked with the key the host holds. The pallet constant
(`Game.NonPlayingKickoutTime`) is read once per `spec_version` and the block
time is measured between the blocks the card was read at
(`packages/humanity-shared/src/card/standing-rules.ts`). The card's own state
is derived with the choice unread; the home derives it again with the
player's choice and, for an archived seat, Q10's seat path
(`use-home-card-state.ts`). A live card whose standing is removed writes the
shared removed record (`humanity.removed`, by the chain's genesis), which
Jollity's chat reads; a ring that answers for the person's own key and does
not hold it suspended clears it, and so does a score row with a recognition
(`use-removed-record.ts`).

The card checks whether the finalized runtime supports `Resources.SigningContext`. The home offers a username upgrade only when this check succeeds. A direct claim link explains when upgrades are unavailable, and the submission checks again before binding or signing.

The 12s and 30s polls also run in the background
(`refetchIntervalInBackground`).

Q6 reads the game at the finalized block, plus the account's
`Game.Players` row at the best block: DIM2 confirms a sign-up at best, so a
registration there counts before finality catches up. An answer that would
offer Register ("not registered") is only shown once Q6 has been read in the
current foreground session (`offersRegister` in `use-weekly-game-data.ts`):
until then the next-game block waits, hidden, since the person may have
registered in DIM2 since and a held-over answer would flip to registered.
Register signs the game account up from here, on the flow DIM2 itself runs
(`@individuality/sign-up`, `features/card/chain/game-sign-up.ts`): the seat's
bind and the name link in the background, then the sign-up with its draw
entries. A host that cannot sign the game account up, or a name this product
cannot link (no PGAS on the game account), hands the sign-up to `dim2.<tld>`.

Humanity signs nothing up by itself: the weekly sign-up is Jollity's chat
worker's (`apps/jollity-worker/README.md`). Where the player stands with the
weekly games comes from `participation` in `@individuality/shared-records`,
over Jollity's record (`jollity.participation`, read from Jollity's storage
like the sign-up record), this product's own (`humanity.participation`, in its
raw host storage beside its sign-up record, where Jollity's worker reads it) and
the game read (`use-participation.ts`, every 2 s while the home is on
screen). Humanity writes only its own record: the player's opt-out or their
skip of one game, and their way back in (I’ll join again or Play after all, and a
sign-up of their own tap here). The next-game block is drawn as the chat's
next-game card, face for face and in its words (`weekly-game-words.ts`): Next
game and its number, the calendar leaf (month and year on a band, the weekday
over the day, or Today on the game’s day, and Starts at over the time), a foot
with how many are in at the left (“558 going”, “558 playing” once the game is
on) and where the player stands at the right (You’re going, Live now or
Skipping this game), then
the button, if the standing has one. A player who takes part reads You’re
going from the start, while the worker signs them up; one the worker gave up
on, or has not signed up by the last minute of the window, sees I’ll be there,
as does one who never signed up; one who opted out sees that card with I’ll
join again. There is no countdown. The count is the game record’s
(`gamePlayerCount` in `@humanity/shared`, read by `use-current-game.ts` from
the `Game.Game` value the SDK already reads, never `Game.GameParticipantCount`);
a read with no count, as in the shuffle, keeps the last count of the same game
(`keepPlayers`), and it rolls to a new value (`RollingNumber.tsx`), only
fading with reduced motion. What the block shows is decided once for this
home and the Jollity chat's card (`nextGame` of `@individuality/standing`),
from the card's standing, the game and the player's choice; the home words it.
While the choice is unread (the records
below, `use-participation.ts`) a game open for sign-up shows no button, as the
player may be one the chat signs up; once read, a later read that fails keeps
the last known choice on screen. Under the block,
outside the block, sits the opt-out line (Opt out
of Polkadot membership, or Opt out of the weekly games for a player with no
Membership to lose: `optOut` of `nextGame`), one quiet line that is all link, for a player who
takes part or skips a game, a removed account included. It turns the block itself into "Take a break?"
(`TakeABreak.tsx`, as the block's other face in `Tray.tsx`: one block that
springs to the height of what it shows, never a second one under it): skip
the next game, or opt out until they join again (a press and hold, or two
presses), or its close mark, Keep playing, which changes nothing. Its
caption says what the picked answer costs, without a number: a skip is a
missed game, and for a member at risk either answer is the one that suspends (`missSuspends`).
A member at risk sees the block's edge coloured and a line
under it (`note` of `nextGame`); one who skips or opted out also gets a sheet once per game
(`AtRiskSheet.tsx`), whose one action takes part again through the same
record. A skip names the game sat out (`skipGameIndex`:
the running game while its play time is ahead, otherwise the one after it),
and is not offered while the game is unread or the player already skips; it
ends by itself once the chain runs a later game. A player
who skips reads only that, with Play after all, and one who opted out the
card of one who never signed up, with I’ll join again, never that a sign-up
of theirs is still on the chain. No line says how the
player got on a game, nor when the chain opens or closes a game's sign-up:
the next game shows its date and time only. It writes nothing while either
record is unknown, and a choice shows once storage took it. The chat card's opt-out line opens the home
with `open=games`, which brings the next-game block into view
(`open-scratch-intent.ts`). The manual flow can also prepare a free or
deposit seat.

The automatic renewal on a foreground visit (`use-weekly-renewal.ts`, the
`renew` of `game-sign-up.ts` and the automatic branch of
`renew-game-registration.ts`) is no longer called; its code stays for now.

One Web Lock per game account serializes membership promotion, the weekly
sign-up, seat binding and each transaction that links the seat
name. Membership releases the lock when its transaction is included in a best
block. A failed dispatch there also keeps the sent receipt. Only a finalized
dispatch failure permits the shorter retry backoff. The membership receipt
carries the signed account nonce. A returning player whose signer still sees
that nonce or an older one gets Register before any approval request or weekly reservation.
Weekly sign-up can wait up to two minutes for the lock, then has two minutes
of its own. Both waits end at game closure, including an earlier close learned
from the chain. The app checks the clock at the host prompt and before releasing
signed bytes even if the timeout callback has been delayed. Other account transactions
share one two-minute deadline for the wait and submission. The signer obtains the nonce
from the chain. Weekly sign-up checks the game index, phase, deadline, seat and
both products’ pending records, including at the real signer. A host record
can stop a signature. The chain seat determines what the card shows.

Both registration paths ask the host for the full prize-draw proof immediately.
If the host returns `NotMember`, its finalized ring may still be catching up
with a promotion. The card then shows “Getting your ticket ready…”. Humanity
looks up the declared People key and, on each finalized block, checks whether
the ring has a root and its included-key count exceeds the player’s slot index.
It retries the host proof once coverage arrives, the read fails, or the wait
expires. The SDK can submit the seat without a ticket if the host cannot prove it.

The initial proof and the wait share a cutoff for starting the retry. It is at
most 45 seconds from preparation and at least 30 seconds before the submission
deadline or registration close. Manual registration counts time spent queuing
for the lock against that budget. A proof requested inside the signing margin
gets the usual single attempt.

Humanity keeps three flags in its own host storage, scoped by genesis, account
and game. One records an approval request from either entry point. A second is
written before a real weekly signature can leave the signer. A third records a Humanity broadcast or successful submission for next-game eligibility. These writes
are monotonic so a slow host write cannot clear a newer decision. An explicit
tap can retry a declined approval. After a signature may have been released,
Register checks the seat and cannot issue a second sign-up for that game.
A seat observed on return updates the card. Only a successful local submission credits Humanity with a landing and triggers its ticket check.
The attempt that reserves release saves the full communication key in the slot Jollity reads.
A separate Web Lock on that slot lasts until the host acknowledges the write, even if the
account submission times out. A later game waits for that write before reserving its own
signature. Humanity checks the game again before releasing the signed transaction.
Other tabs and reloads use the same flags. An unanswered host call, timeout
or disconnection returns the open game to Register. If host setup misses its deadline, a queued tap hands off once. A recovered host can take a fresh tap that visit. Hiding or closing Humanity ends the visit. A foreground return can retry a pre-prompt failure. The next game has its own eligibility check and flags.

Q2 is the game's account, `dim2.<tld>` at index 1 by default
(`GAME_ACCOUNT_INDEX`, overridable with `VITE_GAME_ACCOUNT_INDEX`), the one the
game signs people up on and the score is kept against. It is asked again when
the host reports `Connected` after answering null. Once the card clears the
personhood threshold (the standing is finishing, by its `register` step),
`useAutoRegisterPersonhood` resolves the game account afresh and sends
`Score.register` signed as it. The same hook restores a suspended Membership
(`Score.register` with no key) when `restoreReadiness` of
`@individuality/standing` says to send: suspended by the score, the score
qualifying, a seat still held in `Game.Players`, and no game's sign-up window
open, so it never spends the fee-free allowance ahead of the chat's sign-up.
The hook is handed the game only once it was read since this mount, and the
send reads the standing and the game again itself, at one best block
(`restoreMembership`), so a game persisted by an earlier launch decides nothing.
Both share one record, one backoff and one set of diagnostics. The host allows that only because `dim2`'s
manifest names `peopl` in `trustedProducts` with `context`; the grant in the
other direction, `peopl` naming `dim2` in Humanity's
`apps/humanity-app/deploy/bulletin-deploy.config.ts`, is what lets the game mint proofs with
`peopl`'s keys. The host caches a product's manifest for a day
(`MANIFEST_TTL_SECS` in truapi), so a new grant reaches an existing
install up to a day late. When the registration lands it invalidates the card, and the next read
shows `member`.

### Reopening the card

The host keeps the page alive between opens. Every return into view starts a
new foreground session (`apps/humanity-app/src/shared/session/foreground-session.ts`). Data from
before that session, whether in memory or restored from localStorage, does not
count. So the home stays empty until a card read from this session lands;
if that takes longer than 2.5s it shows the host's own card-opening spinner
(`LoadSpinner`), never a skeleton.

```mermaid
sequenceDiagram
  autonumber
  participant Host
  participant Page as SPA page
  participant Chain as People chain (via host)

  Host->>Page: visibilitychange → visible
  Note over Page: new session · home empty (useCardReady = false)<br/>Q1 refetches beside the card (TanStack focus refetch), and the card does not wait on it
  Page->>Host: ring keys (listRingVrfKeys ×2)
  Page->>Chain: Q4 card: finalized block, then 2 batches, then ring probes
  Page->>Host: ring key (listRingVrfKeys, while pinned)
  Chain-->>Page: card
  Note over Page: home renders · stagger plays
  par after the card, not beside it
    Page->>Chain: Q6 current game
  and
    Page->>Chain: Q7 airdrop standing
  end
  Chain-->>Page: game → next-game block updates (it shows the retained game until then)
  Chain-->>Page: standing → Q8/Q9 → daily-dollar tile rises in
```

Only the home waits for this session's read. A screen the person left in the
middle of (the daily dollar, the promotion) stays up on the card it already had
while the read catches up underneath.

On a cold page load, Q2 also has to answer before the full card read can
start, because its address is part of the card's key. Until then the
card is read with a `pending-game-account` key, which is a short read that
can only say "account unavailable". A paired host relays Q2 to the phone and
can take most of its 30s timeout to answer.

### Where the time goes

What makes the wait longer, most expensive first:

1. **The card is one long serial read.** It reads the finalized block, then
   two dependent batches, then the ring-membership and devicehood probes,
   which include a `StaleRings` map iteration twice. It also makes three host
   `listRingVrfKeys` calls, one of them while the block is pinned. A pin lapse
   re-pins and restarts everything after the first two ring-key calls.
2. **The card key holds a host-resolved account.** On a cold load, the full
   read waits for `getProductAccount` (Q2), which is not persisted.
3. **The foreground refresh puts the card first.** On a return into view the
   handler refetches the game and standing only after the card lands
   (`apps/humanity-app/src/shared/navigation/humanity-action-session.tsx`). Their
   own polls and the standing's best-block refresh keep running meanwhile, and
   on a cold load the standing starts beside the card.
4. **The People client is never idle.** The standing invalidates on every
   best block, the card and standing poll every 12s, the game every 30s, and
   the stranded-prize sweep runs at boot. They all share the one client with
   the gating card read.
5. **Duplicated reads.** The game read runs the game state and `Game.Players`
   twice (`readCurrentGame` and `readLiteSignUpRequirement`). `visibilitychange`,
   `focus` and `pageshow` all fire the foreground handler, and a second one
   cancels the card read already in flight.
6. **Cold client.** Nothing pre-connects. The first chain read pays for the
   bridge handshake, the chainHead follow and the runtime metadata.

## The worker

The worker uses no TanStack Query: plain promises on one one-minute timer,
and nothing caches identity, the game account or the card between reads
(`apps/humanity-worker/src/`).

```mermaid
flowchart LR
  classDef host fill:#eee,stroke:#999,color:#222
  classDef chain fill:#dbe7ff,stroke:#5163f5,color:#222
  classDef ui fill:#dcf5e3,stroke:#2e9b55,color:#222

  face(["face, every 60s while the host<br/>has the card render open<br/>pocket-card.ts"])

  ID["host getUserId"]:::host
  GA["host getProductAccount(dim2.tld, 1)"]:::host
  AA["host getProductAccount(peopl.tld, 1)"]:::host
  CARD["readHumanityCard<br/>(same read as the app's Q4)"]:::chain

  POCKET["Pocket card face"]:::ui

  face --> ID --> GA --> CARD --> POCKET
  face --> AA --> POCKET
```

| Timer | Reads | Writes |
|---|---|---|
| face (60s while the render is open, and fresh when it opens) | identity (twice), airdrop account, game account, the card | the face to the host; `pocket:last-fill` when the stripe moves |

The timer reads the card once a minute while the render is open. The face is
the card through `pocketFaceOf`, the same
function the app uses, so the name is the card's (a claimed name included).
The app hands the worker the face of its own reads through `pocket:face-hint`,
so a change the app sees reaches the card within the worker's 2s poll; see
`apps/humanity-worker/POCKET.md`, "Keeping the face current".

### When the worker runs at all

The host decides, and the product cannot ask (truapi's worker-lifecycle and
Pocket-modality rules). A face changes only
while the host has the card's render open, which it does only while the card
is on screen; there is no background wake and none is planned. Between renders
the host shows the last face it stored.

| | Android | iOS |
|---|---|---|
| Worker runs | while a render is open (the card is on screen in the Pocket) | for the whole session while the card is held |
| App in the background, or Pocket tab left | render and worker stop about 5 s after; chain sockets close | worker kept but suspended with the app |
| Expanded card | shares the list card's render | opens a second render |
| App page after collapsing | kept alive, keeps running hidden | kept, detached, not paused |

Read from the host implementations; the host decides all of this and may
change it.

So a card off screen can be hours or days old when it comes back, and its first
fresh face waits for the worker to boot and read the chain.

## Shared storage

The product's host storage (`createLocalKvStore({ prefix: "humanity" })`) is
the only thing the app and the worker share. It has no change notification, so
a reader polls. Writes from the two runtimes to the same key are not
serialized against each other.

| Key | App | Worker |
|---|---|---|
| `daily-dollar:<airdrop address>` | reads; writes the scratched marker, registrations and its own reminder sweep | — |
| `pocket:last-fill` | — | reads and writes |
| `pocket:face-override:standing` | writes (debug panel) | reads every 2s, debug builds only |
| `standing:rules` | reads and writes: the kickout delay per `spec_version`, and the oldest block read, for the block time | the same |
| `pocket:face-hint:standing` | writes the face of each live card read that changes it | reads every 2s while the card's render is open; writes the face of each of its own reads |
| `daily-scratch:<address>` | reads and writes | — |
| `prize-winnings:<address>` | reads and writes | — |

Everything else the app keeps (the persisted query cache, the last card, hints,
pending claims) is in the page's `localStorage`, which the worker cannot rely on.
