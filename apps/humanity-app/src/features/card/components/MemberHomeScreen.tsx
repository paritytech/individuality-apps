// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/** Member home — the Humanity card home screen, and the whole of the
 *  onboarding: a person lands on the real screen with one verb and learns
 *  the product by using it. Every state renders, in this order: the card
 *  (only when the debug panel's card toggle shows it — by default the host
 *  draws the card in its Pocket from the worker and this screen opens
 *  beneath it), the line under it, for a person new to the games a word on
 *  Membership that points to the Jollity chat (in place of the next game),
 *  the next game (the one verb), and a member's rows. Blocks
 *  that have nothing to say return null. Everything shown comes from chain
 *  reads; no fake timestamps, balances, dates, or product data.
 *
 *  What the next-game block shows, the line under it, which opt-out line
 *  sits beneath, whether missing the game suspends and the game an at-risk
 *  member must play are decided once for this home and the Jollity chat
 *  (`nextGame` of `@individuality/standing`); this screen words and lays
 *  them out. A member at risk sees the block's edge coloured and a line
 *  under it; one who sits the game out by a skip or an opt-out also gets the
 *  sheet, once per game (`AtRiskSheet`).
 *
 *  Under the next game, for a player who takes part or skips a game, sits
 *  the quiet opt-out line (of Polkadot membership, or of the weekly games
 *  for a player with no Membership to lose), which turns the next-game block
 *  itself into "Take a break?" (`TakeABreak`, `Tray`). The view never
 *  scrolls, so while it is open the home
 *  makes room for it: the blocks below it fade out and give up their height
 *  first, the card gives up the rest (all of it on a short screen, where it
 *  fades too), and the column keeps clear of the host's game pill at the
 *  bottom of the screen (`.is-asking` in `home.css`). */
import { useEffect, useRef, useState, type CSSProperties } from "react";
import { animate, stagger, type AnimationPlaybackControlsWithThen } from "motion";
import { nextGame, type MissCost } from "@individuality/standing";
import type { Participation } from "@individuality/shared-records";

import { Screen } from "@shared/components/chrome.tsx";
import { placeAt, showSettled, useReducedMotion } from "@shared/hooks/motion.ts";
import { power3InOut, power3Out } from "@shared/motion/ease.ts";
import { cardStateTag, type HumanityCardState } from "@humanity/shared/card/humanity-card-state.ts";
import type { CurrentGameResult } from "@features/card/domain/current-game.ts";
import type { RegisterForGameState } from "@features/card/hooks/use-register-for-game.ts";
import type { ParticipationControl } from "@features/card/hooks/use-participation.ts";
import type { LeaveGameControl } from "@features/card/hooks/use-leave-game.ts";
import { LEAVE_GAME_OWED, LEAVE_GAME_RETRY, leaveGameCaption } from "@features/card/domain/take-a-break.ts";
import { openGamesPending, settleOpenGames } from "@shared/navigation/open-scratch-intent.ts";
import { useDebugStore } from "@features/debug/debug-store.ts";
import { MemberCard } from "./MemberCard.tsx";
import { DailyDollarTile, NameClaimRow, UnderCard } from "./home-blocks.tsx";
import { BecomeMember } from "./BecomeMember.tsx";
import { AttendanceRow } from "./AttendanceRow.tsx";
import { WeeklyGameBlock } from "./WeeklyGameBlock.tsx";
import { BreakPanel, OptOutLine } from "./TakeABreak.tsx";
import { OnboardingHint } from "./OnboardingHint.tsx";
import { AtRiskSheet } from "./AtRiskSheet.tsx";
import { openGame } from "@features/card/domain/game-link.ts";
import {
  answerAtRiskSheet,
  readAtRiskSheetAnswered,
} from "@features/card/storage/at-risk-sheet-store.ts";
import { useOnboardingHint } from "@features/card/hooks/use-onboarding-hint.ts";
import type { OnboardingHintId } from "@features/card/storage/onboarding-hints-store.ts";
import { onboardingHintCopy } from "@features/card/domain/onboarding-hints.ts";
import { atRiskGameAt, NEXT_GAME_RULES, playersOf, toGameRead } from "@features/card/domain/weekly-game-view.ts";
import {
  calendarDaysBetween,
  formatAroundDate,
  formatCardClock,
  formatGameDay,
  formatGameWeekday,
} from "@features/card/domain/game-schedule.ts";
import { useNowSeconds } from "@shared/hooks/use-now-seconds.ts";
import {
  firstGameConfirmedNote,
  gameNote,
  homeAmbient,
  homeSub,
  homeTitle,
  mayClaimDaily,
} from "@features/card/domain/card-journey-hints.ts";

interface UsernameClaimOffer {
  /** The numbered name on the card today. */
  currentUsername: string;
  onOpen: () => void;
}

/** A fixture's choice: a player with no act on record. */
const NO_CHOICE: Participation = { state: "new" };

export interface MemberHomeScreenProps {
  /** Where the player stands, derived with their choice on the weekly games
   *  (`deriveHumanityCardState` with `participation`'s choice): the seat
   *  reads playing or sitting out by it. */
  state: HumanityCardState;
  accountAddress: string;
  /** The connected user's primary DotNS username for the card's identity
   *  label. Omitted in fixture mode, where the card shows the short address. */
  displayName?: string;
  /** The username's finalized owner, for the card's `data-account` hook;
   *  null or omitted when the name has none. */
  ownerAccount?: string | null;
  /** The live weekly game result, or null while it has not resolved. The
   *  account-unavailable arm is passed through, not flattened to null. */
  game: CurrentGameResult | null;
  gamePending: boolean;
  /** True only when the game read itself failed. */
  gameUnavailable: boolean;
  onOpenPrize: () => void;
  /** False once today's ticket has been consumed: the daily-dollar tile is
   *  gone until a new one exists. */
  dailyPrizeAvailable: boolean;
  /** The name upgrade, when it is on offer to this card. */
  usernameClaim?: UsernameClaimOffer;
  /** What the code on the card's back says; null draws the back without one. */
  qrPayload?: string | null;
  /** Called once per completed turn of the card. */
  onFlip?: () => void;
  /** Whether this visit may show an onboarding hint, and whether what it
   *  shows is remembered (fixture screens keep it in memory). */
  hints?: { enabled: boolean; persist?: boolean; only?: OnboardingHintId };
  /** Whether the sheet of a member at risk who sits the game out may lay
   *  over the home, and whether answering it is remembered (fixture screens
   *  do not). */
  atRiskSheet?: { enabled: boolean; persist?: boolean };
  /** The live registration session. Fixtures only draw the button. */
  signUp?: RegisterForGameState;
  /** The player's choice on the weekly games. Fixtures draw a new player. */
  participation?: ParticipationControl;
  /** Where the automatic `Score.register` stands, as one quiet line, or
   *  null when there is nothing to say (`useAutoRegisterPersonhood`). */
  membershipNote?: string | null;
  /** Leaving a game the chain holds the player for, at a skip or an
   *  opt-out while its sign-up is open (`Game.unregister`). Fixtures have
   *  none: their answers record the choice alone. */
  leave?: LeaveGameControl;
  /** What one more recorded miss costs the player (`missCost`), for the
   *  words of leaving a game; null when the standing has no number. */
  missCost?: MissCost | null;
}

/** The card rises into place first, then the page builds beneath it: the
 *  same arrival every time, whichever state the card is in. */
const CARD_RISE = { y: 22, duration: 0.58, ease: power3InOut };
const BLOCKS_FROM = 0.36;
const BLOCK_FROM = { opacity: 0, y: 18, scale: 0.985 };
const BLOCK_RISE = {
  opacity: [BLOCK_FROM.opacity, 1],
  y: [BLOCK_FROM.y, 0],
  scale: [BLOCK_FROM.scale, 1],
};
const BLOCK_TIMING = { duration: 0.55, ease: power3Out };
/** Too short for the card beside an open "Take a break?": it fades out and gives up its height. */
const SHORT_SCREEN = "(max-height: 760px)";
/** How long a page opened from the chat's opt-out line waits for its line before it stops asking for Take a break?. */
const BREAK_ASK_WAIT_MS = 15_000;

export function MemberHomeScreen({
  state,
  accountAddress,
  displayName,
  ownerAccount,
  game,
  gamePending,
  gameUnavailable,
  onOpenPrize,
  dailyPrizeAvailable,
  usernameClaim,
  qrPayload = null,
  onFlip,
  hints = { enabled: false },
  atRiskSheet = { enabled: false },
  signUp,
  participation,
  membershipNote = null,
  leave,
  missCost = null,
}: MemberHomeScreenProps) {
  // The chat card's Opt out opens the home with its weekly games in view, and
  // Take a break? already open on them, so the tap there is not asked again.
  const [gamesAsked, setGamesAsked] = useState(openGamesPending);
  const [breakAsked, setBreakAsked] = useState(gamesAsked);
  const cardWrapRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  /** Blocks the entrance moved into place; one mounting later fades in alone. */
  const entered = useRef(new WeakSet<Element>());
  const cardHidden = useDebugStore((state) => state.cardHidden);
  const reduced = useReducedMotion();
  const stage = state.stage;
  /** Set up by the Polkadot app: everyone but a new person the lite ring does not hold. */
  const enrolled = state.stage !== "new" || state.devicehood;
  // A failed game read must not leave stale schedule labels behind: drop the
  // game entirely so the weekday and countdown go quiet and the weekly block
  // renders its unavailable state.
  const shownGame = gameUnavailable ? null : game;
  const scheduled = shownGame != null && shownGame.kind === "game" ? shownGame : null;
  const now = useNowSeconds(scheduled?.gameDateSeconds);
  // Whether the entrance has finished moving things into place: a tip
  // measured before then would point at where a block was, not where it is.
  const [settled, setSettled] = useState(false);
  const [cardFlipped, setCardFlipped] = useState(false);

  useEffect(() => {
    const cardWrap = cardWrapRef.current;
    const body = bodyRef.current;
    if (body == null) return;
    // The card is drawn only when the debug toggle shows it; the blocks
    // under it are everything else in the column.
    const rest = Array.from(body.children).filter(
      (child): child is HTMLElement => child instanceof HTMLElement && child !== cardWrap,
    );
    for (const block of rest) entered.current.add(block);
    if (reduced) {
      showSettled(cardWrap == null ? rest : [cardWrap, ...rest]);
      setSettled(true);
      return;
    }
    if (cardWrap != null) placeAt([cardWrap], { opacity: 0, y: CARD_RISE.y });
    placeAt(rest, BLOCK_FROM);
    const entrance: AnimationPlaybackControlsWithThen[] = [];
    if (cardWrap != null) {
      entrance.push(
        animate(
          cardWrap,
          { opacity: [0, 1], y: [CARD_RISE.y, 0] },
          { duration: CARD_RISE.duration, ease: CARD_RISE.ease },
        ),
      );
    }
    if (rest.length > 0) {
      entrance.push(
        animate(rest, BLOCK_RISE, {
          ...BLOCK_TIMING,
          delay: stagger(0.07, { startDelay: cardWrap == null ? 0 : BLOCKS_FROM }),
        }),
      );
    }
    let live = true;
    void Promise.all(entrance).then(() => {
      if (live) setSettled(true);
    });
    return () => {
      live = false;
      for (const animation of entrance) animation.stop();
    };
  }, [reduced, cardHidden]);

  const showDollar = mayClaimDaily(state) && dailyPrizeAvailable;

  // A block that mounts after the entrance, such as the next game once its
  // read lands, the registration note or the daily-dollar tile, rises in
  // alone instead of popping in.
  const lateRises = useRef<AnimationPlaybackControlsWithThen[]>([]);
  useEffect(() => {
    const body = bodyRef.current;
    if (body == null || reduced) return;
    const late = Array.from(body.children).filter(
      (child): child is HTMLElement =>
        child instanceof HTMLElement &&
        child !== cardWrapRef.current &&
        // The onboarding tip floats over the column with its own fade.
        child.getAttribute("role") !== "tooltip" &&
        !entered.current.has(child),
    );
    if (late.length === 0) return;
    for (const block of late) entered.current.add(block);
    placeAt(late, BLOCK_FROM);
    const rise = animate(late, BLOCK_RISE, BLOCK_TIMING);
    lateRises.current.push(rise);
    void rise.then(() => {
      lateRises.current = lateRises.current.filter((r) => r !== rise);
    });
  });
  useEffect(
    () => () => {
      for (const rise of lateRises.current) rise.stop();
    },
    [],
  );

  const early = stage === "new" || stage === "candidate";
  const showName = usernameClaim != null && stage === "member";
  // What the block shows, decided with the standing, the game and the choice.
  const block = nextGame(
    state,
    toGameRead(gamePending ? null : shownGame, signUp?.registering === true),
    participation?.standing ?? NO_CHOICE,
    now,
    NEXT_GAME_RULES,
  );
  /**
   * A person new to the games who never took part (stage new, no act and no
   * seat): the home points them to the Jollity chat, where they learn the
   * game and join it with one tap, and shows them no next-game block, which
   * would have nothing for them to act on (the owner's call of 22 Dec). Once
   * they took part, in the chat or anywhere, or the chain holds them for the
   * game, or a sign-up of theirs is on its way, the block is theirs as
   * anyone's.
   */
  const held = block.mode === "confirmed" || block.mode === "play-now";
  const newcomer =
    stage === "new" &&
    enrolled &&
    !held &&
    signUp?.registering !== true &&
    (participation == null || participation.standing.state === "new" || participation.standing.state === "unknown");
  /** The next-game block: none for a removed Membership, which plays no more games (the title and the line under the card say why), and none for a newcomer. */
  const showsGame = enrolled && state.stage !== "removed" && !newcomer;
  const register = () => {
    if (block.mode === "registration-open") signUp?.register();
    else openGame();
  };

  // The quiet line under the next game, and whether its panel is open.
  const optOut = showsGame && participation != null ? block.optOut : null;
  // The game the chain holds the player for while its sign-up is open, as
  // the block names it (`confirmed`): a skip or an opt-out takes them off its
  // list, which is final for it.
  const heldOpen = block.mode === "confirmed" ? (block.game?.index ?? null) : null;
  const leaving =
    leave != null && heldOpen !== null
      ? { caption: leaveGameCaption(missCost, block.missSuspends), onLeave: () => leave.leave(heldOpen) }
      : null;
  // A leave on its way, or landed before the game and the card are read
  // again: the chain takes no second sign-up for that game, so nothing here
  // offers to take part in it (Play after all, the sheet's Take part).
  const leftGame = (index: number | null | undefined) =>
    leave != null && index != null && leave.gameIndex === index && (leave.leaving || leave.left);
  const shownBlock =
    leftGame(block.game?.index) && block.action?.does === "take-part" ? { ...block, action: null } : block;
  // The player sits that game out and the chain still holds them for it: a
  // leave that failed, or a sign-up that landed after the skip. The line says
  // so and offers the leave again, until one is on its way or done.
  const sitsOutHeld = participation?.standing.state === "skipping-held" || participation?.standing.state === "opted-out-held";
  const leaveOwed =
    leave != null && heldOpen !== null && sitsOutHeld && !(leave.gameIndex === heldOpen && (leave.leaving || leave.left));
  const leaveError = leaveOwed ? (leave.error != null && leave.gameIndex === heldOpen ? leave.error : LEAVE_GAME_OWED) : null;
  const leaveAgain = leaveOwed ? { label: LEAVE_GAME_RETRY, onAct: () => leave.leave(heldOpen) } : null;
  const breakShown = optOut != null;
  const [askingBreak, setAskingBreak] = useState(false);
  const asking = askingBreak && breakShown;
  // An answer that takes the line away (an opt-out) leaves nothing to reopen.
  useEffect(() => {
    if (!breakShown) setAskingBreak(false);
  }, [breakShown]);
  // Opened from the chat's opt-out line: Take a break? opens as soon as the
  // line it belongs to is offered. A line not offered by then (a standing
  // with nothing to opt out of) drops the ask, so it never opens later on its own.
  const breakReady = breakShown && participation != null;
  useEffect(() => {
    if (!breakAsked) return;
    if (breakReady) {
      setAskingBreak(true);
      setBreakAsked(false);
      return;
    }
    const giveUp = setTimeout(() => setBreakAsked(false), BREAK_ASK_WAIT_MS);
    return () => clearTimeout(giveUp);
  }, [breakAsked, breakReady]);

  // While the panel is open, the blocks below it fade out and take no taps,
  // and on a short screen the card does too; they come back as it closes.
  // Their height is CSS (`.is-asking`), which lets the panel push them down
  // and out rather than under the host's pill.
  const madeRoom = useRef(false);
  useEffect(() => {
    const body = bodyRef.current;
    if (body == null || (!asking && !madeRoom.current)) return;
    madeRoom.current = asking;
    let targets: HTMLElement[];
    if (asking) {
      const panel = body.querySelector(":scope > .take-break");
      targets = [];
      for (let next = panel?.nextElementSibling; next != null; next = next.nextElementSibling) {
        if (next instanceof HTMLElement && next.getAttribute("role") !== "tooltip") targets.push(next);
      }
      const card = cardWrapRef.current;
      if (card != null && window.matchMedia?.(SHORT_SCREEN).matches === true) targets.push(card);
    } else {
      targets = Array.from(body.querySelectorAll<HTMLElement>(":scope > [data-made-room]"));
    }
    for (const target of targets) {
      target.toggleAttribute("inert", asking);
      target.toggleAttribute("data-made-room", asking);
    }
    if (targets.length === 0) return;
    const fade = animate(targets, { opacity: asking ? 0 : 1 }, { duration: 0.2, ease: "easeOut", delay: asking ? 0 : 0.1 });
    return () => fade.stop();
  }, [asking]);
  const hint = useOnboardingHint(
    {
      // Both point at the card, so neither has anything to point at while it is hidden.
      card: !cardHidden,
      register: showsGame && block.mode === "registration-open",
      stripe: !cardHidden && enrolled && early,
    },
    // Tips are for a newcomer; a member has seen this screen many times.
    { enabled: hints.enabled && early, persist: hints.persist ?? true, only: hints.only },
  );

  // The game a member at risk must play to keep their Membership, in local
  // calendar days from now. The line under the card names its day; a week or
  // more out, the weekday alone would read as this week's, so it carries a
  // date. No game ahead names no day at all.
  const mustPlay = block.mustPlay;
  const aheadAt = atRiskGameAt(block);
  // the game the chain runs shut without them: it can only be missed now, and `nextGame` says so
  const aheadShut = block.note === "missed-game-suspends" && block.shut !== null ? formatCardClock(block.shut.startAt) : null;
  const daysLeft = aheadAt == null ? null : Math.max(0, calendarDaysBetween(now, aheadAt));
  const when =
    aheadAt == null || daysLeft == null
      ? null
      : daysLeft === 0
        ? "today"
        : daysLeft === 1
          ? "tomorrow"
          : daysLeft < 7
            ? `this ${formatGameWeekday(aheadAt)}`
            : `on ${formatGameDay(aheadAt)}`;
  // Around when a seat that is out can be removed, where the chain gives a date.
  const removalAt = "seat" in state && state.seat === "out" ? (state.deadline?.aroundMs ?? null) : null;
  const removalDate = removalAt == null ? null : formatAroundDate(removalAt);
  // At risk and sitting the game out by their own choice (a skip or an
  // opt-out): the sheet, once per game, put away for good by either answer.
  // Not for a game taking part again cannot bring them into.
  const [sheetAnswered, setSheetAnswered] = useState<number | null>(() =>
    atRiskSheet.persist === false ? null : readAtRiskSheetAnswered(),
  );
  const sheet =
    atRiskSheet.enabled &&
    participation != null &&
    mustPlay != null &&
    mustPlay.sittingOut &&
    mustPlay.savable &&
    !leftGame(mustPlay.gameIndex) &&
    sheetAnswered !== mustPlay.gameIndex
      ? mustPlay
      : null;
  const putSheetAway = (gameIndex: number) => {
    if (atRiskSheet.persist !== false) answerAtRiskSheet(gameIndex);
    setSheetAnswered(gameIndex);
  };
  const answerSheet = () => {
    if (sheet != null) putSheetAway(sheet.gameIndex);
  };
  // The line under the game: `nextGame` says which.
  const note = leaveError ?? (block.note == null ? undefined : (gameNote(block.note) ?? undefined));

  // The home's light sits on the one verb: the next-game block glows in the
  // card's colour instead of a wash pinned to the top of the screen.
  const glow = { "--ambient-c": homeAmbient(state) } as CSSProperties;

  return (
    <Screen>
      <div
        className={asking ? "body-col member-home-col is-asking" : "body-col member-home-col"}
        ref={bodyRef}
        style={glow}
        data-testid="humanity-home"
        data-card-state={cardStateTag(state)}
        data-seat={"seat" in state ? state.seat : undefined}
        data-at-risk={block.tone === "at-risk" ? "" : undefined}
      >
        {!cardHidden && (
          <div className="card-wrap" ref={cardWrapRef}>
            <MemberCard
              state={state}
              accountAddress={accountAddress}
              displayName={displayName}
              ownerAccount={ownerAccount}
              interactive
              qrPayload={qrPayload}
              onFlip={onFlip}
              onFaceChange={(back) => {
                setCardFlipped(back);
                // Turning the card over is what the card tip asks for.
                if (back) hint.retireId("card");
              }}
            />
          </div>
        )}

        <UnderCard title={homeTitle(state)} sub={homeSub(state, { when, removalDate, shutAt: aheadShut, left: mustPlay != null && (!mustPlay.savable || leftGame(mustPlay.gameIndex)) })} />

        {/* Above the next game: finishing the membership is what this home
            is doing for the person right now. */}
        {membershipNote != null && (
          <p className="block-note membership-note">
            {membershipNote}
          </p>
        )}

        {newcomer && <BecomeMember />}

        {showsGame && (
          <WeeklyGameBlock
            block={shownBlock}
            players={playersOf(shownGame, block)}
            nowSeconds={now}
            confirmedNote={stage === "new" ? firstGameConfirmedNote() : undefined}
            tone={block.tone === "at-risk" ? "at-risk" : undefined}
            note={note}
            noteAction={leaveAgain}
            onOpenGame={() => hint.retireId("register")}
            onRegister={register}
            registerError={signUp?.error}
            participation={participation}
            bringIntoView={gamesAsked}
            onBroughtIntoView={() => {
              settleOpenGames();
              setGamesAsked(false);
            }}
            tray={
              optOut != null && participation != null
                ? {
                    open: asking,
                    panel: (
                      <BreakPanel
                        open={asking}
                        onClose={() => setAskingBreak(false)}
                        game={shownGame}
                        nowSeconds={now}
                        control={participation}
                        kind={optOut}
                        missSuspends={block.missSuspends}
                        leaving={leaving}
                        // the panel warned of the suspension already: the sheet does not ask again right after
                        onAnswered={() => {
                          if (block.missSuspends && block.mustPlay != null) putSheetAway(block.mustPlay.gameIndex);
                        }}
                      />
                    ),
                  }
                : undefined
            }
          />
        )}

        {optOut != null && participation != null && (
          <OptOutLine open={asking} onOpen={() => setAskingBreak(true)} control={participation} kind={optOut} />
        )}

        {showDollar && <DailyDollarTile onOpen={onOpenPrize} />}

        <AttendanceRow state={state} />

        {showName && (
          <NameClaimRow
            currentUsername={usernameClaim.currentUsername}
            onOpen={usernameClaim.onOpen}
          />
        )}

        {hint.active != null && settled && !cardFlipped && sheet == null && !asking && (
          <OnboardingHint
            // A new tip is a new element, so it fades in like the first.
            key={hint.active}
            id={hint.active}
            {...onboardingHintCopy(hint.active)}
            columnRef={bodyRef}
            // The stripe sits on the card's bottom edge: the tip points down at
            // it from the card's face rather than up from the text below.
            prefer={hint.active === "stripe" ? "above" : "below"}
            onDismiss={hint.retire}
          />
        )}
      </div>
      {sheet != null && (
        <AtRiskSheet
          key={sheet.gameIndex}
          today={daysLeft === 0}
          acting={participation?.acting}
          onTakePart={() => {
            answerSheet();
            void participation?.act("take-part");
          }}
          onLater={answerSheet}
        />
      )}
    </Screen>
  );
}
