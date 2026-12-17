// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/** The live weekly-game block. Everything shown comes from the chain read:
 * the game date, countdown, phase and whether this account is registered.
 * "Register" signs the game account up from here (`useRegisterForGame`);
 * playing happens in DIM2, the game's own product, which "Registered" and
 * "Play now" hand off to. Rendering is otherwise driven by
 * `resolveWeeklyGameView`, which owns the deadline/cancellation/unknown
 * rules so they remain unit-testable. The home may colour the block for a
 * caution deadline, swap the chip for the days left, and add a line under
 * the action; the rules above never change.
 *
 * Where the player stands with the weekly games (`participation`) changes the
 * action. A player who takes part, whom Jollity's chat signs up for every
 * game, reads so beside Opt out, in place of Register and Registered. Opt out
 * asks first, in a sheet: skip the next game, opt out of all of them, or
 * nothing. One who opted out keeps Register, with a way back in; one who
 * skips the next game too. One who opted out or skips while on the list of a
 * game reads only that, and may take part again: the list is the chain's
 * detail, not theirs to mind. A new player, or one whose standing is not read
 * yet, sees the block as before. */
import { useState, type ReactNode, type Ref } from "react";
import type { ParticipationAct } from "@individuality/shared-records";

import { Icon } from "@shared/components/icons.tsx";
import type { CurrentGameResult } from "@features/card/domain/current-game.ts";
import { openGame } from "@features/card/domain/game-link.ts";
import { resolveWeeklyGameView, skipGameIndex } from "@features/card/domain/weekly-game-view.ts";
import type { ParticipationControl } from "@features/card/hooks/use-participation.ts";
import { Sheet } from "./Sheet.tsx";

export const TAKING_PART = "You’re signed up for every game automatically.";
export const OPT_OUT = "Opt out";
export const AUTO_SIGNUP_OFF = "Automatic sign-up is off.";
export const TAKE_PART_AGAIN = "Take part again";
export const OPTED_OUT = "You opted out.";
export const SKIPPING = "You’re skipping the next game.";
export const STOP_PLAYING = "Stop playing the weekly games?";
export const MISS_TOO_MANY = "Members who miss too many games lose their Membership.";
export const SKIP_NEXT_GAME = "Skip the next game";
export const OPT_OUT_OF_ALL = "Opt out of all games";
export const CANCEL = "Cancel";
export const NOT_SIGNED_UP_AUTOMATICALLY = "You weren’t signed up automatically for this game. Register to join.";

export interface WeeklyGameBlockProps {
  game: CurrentGameResult | null;
  pending: boolean;
  unavailable: boolean;
  /** The home's single wall-clock sample, in Unix seconds. */
  nowSeconds: number;
  /** True when this account has never played a game; only changes copy. */
  firstGame?: boolean;
  /** A line under a confirmed seat, for the states that promise something. */
  confirmedNote?: string;
  /** Caution colours the block's edge and chip: a deadline, not a date. */
  tone?: "caution";
  /** Replaces the countdown chip, e.g. with the days left in a grace window. */
  chip?: string;
  /** A line under the action in every interactive mode. */
  note?: string;
  /** Called whenever an action hands the person to the game. */
  onOpenGame?: () => void;
  /** Sign up from here. Called by "Register". */
  onRegister?: () => void;
  /** True while the sign-up is being signed and lands. */
  registering?: boolean;
  /** The held button's label when it is not "Registering…", such as while
   *  the seat is being prepared; null for "Registering…". */
  registeringLabel?: string | null;
  /** The safe error from a failed sign-up, shown under the button, which
   *  stays available to try again. `null` means nothing to show. */
  registerError?: string | null;
  /** Where the player stands with the weekly games, and the acts that change
   *  it; none draws the block as for a new player. */
  participation?: ParticipationControl;
  /** Brings the block into view once it is drawn, as the chat card's Opt out asks (`open=games`). */
  bringIntoView?: boolean;
  onBroughtIntoView?: () => void;
}

function Shell({ children, tone, focus }: { children: ReactNode; tone?: "caution"; focus?: Ref<HTMLElement> }) {
  const className = tone === "caution" ? "card-block game-block is-caution" : "card-block game-block";
  return (
    <section className={className} aria-label="Next game" ref={focus}>
      {children}
    </section>
  );
}

/** A line of where the player stands, with the one act that changes it, and what went wrong saving the last. */
function Standing({ line, label, act, control }: { line: string; label: string; act: ParticipationAct; control: ParticipationControl }) {
  return (
    <>
      <div className="block-row block-participation">
        <span className="block-note">{line}</span>
        <button type="button" className="cta-ghost" disabled={control.acting} onClick={() => control.act(act)}>
          {label}
        </button>
      </div>
      <Note text={control.error ?? undefined} />
    </>
  );
}

/**
 * The line of a player who takes part, with Opt out, which asks first: skip
 * the next game (the one the chain runs while its play is ahead on the home's
 * clock, else the one after it, and not offered while the game is unread),
 * opt out of all of them, or cancel, which changes nothing.
 */
function OptOut({ game, nowSeconds, control }: { game: CurrentGameResult | null; nowSeconds: number; control: ParticipationControl }) {
  const [asking, setAsking] = useState(false);
  const choose = (act: ParticipationAct) => {
    setAsking(false);
    control.act(act);
  };
  const skipped = skipGameIndex(game, nowSeconds);
  return (
    <>
      <div className="block-row block-participation">
        <span className="block-note">{TAKING_PART}</span>
        <button type="button" className="cta-ghost" disabled={control.acting} onClick={() => setAsking(true)}>
          {OPT_OUT}
        </button>
      </div>
      <Note text={control.error ?? undefined} />
      {asking && (
        <Sheet title={STOP_PLAYING} sub={MISS_TOO_MANY} onDismiss={() => setAsking(false)}>
          <button type="button" className="cta-pill" disabled={skipped === undefined} onClick={() => skipped !== undefined && choose({ skip: skipped })}>
            {SKIP_NEXT_GAME}
          </button>
          <button type="button" className="cta-pill is-quiet" onClick={() => choose("opt-out")}>
            {OPT_OUT_OF_ALL}
          </button>
          <button type="button" className="cta-ghost" onClick={() => setAsking(false)}>
            {CANCEL}
          </button>
        </Sheet>
      )}
    </>
  );
}

/** For a player who opted out or skips while on the list of this game: no way into it, only back into the weekly games. */
function SittingOutHeld({ line, control }: { line: string; control: ParticipationControl }) {
  return (
    <>
      <div className="block-note">{line}</div>
      <button type="button" className="cta-pill" disabled={control.acting} onClick={() => control.act("take-part")}>
        {TAKE_PART_AGAIN}
      </button>
      <Note text={control.error ?? undefined} />
    </>
  );
}

function Head({
  value,
  chip,
  warn,
  label = "Next game",
}: {
  value: string;
  chip: string;
  warn?: boolean;
  label?: string;
}) {
  return (
    <div className="block-row">
      <div>
        <div className="card-label">{label}</div>
        <div className="card-value">{value}</div>
      </div>
      <span className={warn === true ? "chip is-warning" : "chip"}>{chip}</span>
    </div>
  );
}

function Note({ text }: { text: string | undefined }) {
  return text == null ? null : <div className="block-note">{text}</div>;
}

export function WeeklyGameBlock({
  game,
  pending,
  unavailable,
  nowSeconds,
  firstGame = false,
  confirmedNote,
  tone,
  chip,
  note,
  onOpenGame,
  onRegister,
  registering = false,
  registeringLabel = null,
  registerError = null,
  participation,
  bringIntoView = false,
  onBroughtIntoView,
}: WeeklyGameBlockProps) {
  const view = resolveWeeklyGameView(game, pending, unavailable, nowSeconds, firstGame);
  const warnChip = tone === "caution";
  const open = () => {
    onOpenGame?.();
    openGame();
  };
  const standing = participation?.standing;
  const focus = bringIntoView
    ? (node: HTMLElement | null) => {
        if (node == null) return;
        node.scrollIntoView?.({ block: "center", behavior: "smooth" });
        onBroughtIntoView?.();
      }
    : undefined;
  // The line of a player who takes part, opted out or skips, with what changes it.
  const standingRow =
    participation == null
      ? null
      : standing?.state === "taking-part"
        ? <OptOut game={game} nowSeconds={nowSeconds} control={participation} />
        : standing?.state === "opted-out"
          ? <Standing line={AUTO_SIGNUP_OFF} label={TAKE_PART_AGAIN} act="take-part" control={participation} />
          : standing?.state === "skipping"
            ? <Standing line={SKIPPING} label={TAKE_PART_AGAIN} act="take-part" control={participation} />
            : null;
  // A player who opted out or skips while on the list of this game.
  const heldLine = standing?.state === "opted-out-held" ? OPTED_OUT : standing?.state === "skipping-held" ? SKIPPING : null;
  const takingPart = standing?.state === "taking-part";
  const gaveUp = standing?.state === "taking-part" && standing.game === "gave-up";

  switch (view.mode) {
    // Nothing until the game is read: the block rises in when it lands.
    case "loading":
    case "unavailable":
      return null;

    case "no-game":
      return (
        <Shell tone={tone} focus={focus}>
          <Head value="Not scheduled yet" chip="no date" />
          {standingRow}
          <Note text={note} />
        </Shell>
      );

    case "confirmed":
      if (heldLine != null && participation) {
        return (
          <Shell tone={tone} focus={focus}>
            <Head value={view.value} chip={chip ?? view.chip} warn={warnChip} />
            <SittingOutHeld line={heldLine} control={participation} />
            <Note text={note} />
          </Shell>
        );
      }
      if (takingPart) {
        return (
          <Shell tone={tone} focus={focus}>
            <Head value={view.value} chip={chip ?? view.chip} warn={warnChip} />
            {standingRow}
            <Note text={confirmedNote ?? note} />
          </Shell>
        );
      }
      return (
        <Shell tone={tone} focus={focus}>
          <Head value={view.value} chip={chip ?? view.chip} warn={warnChip} />
          <button
            type="button"
            className="cta-confirmed"
            onClick={open}
            aria-label="Registered, open the game"
          >
            <Icon name="check" size={17} />
            Registered
          </button>
          <Note text={confirmedNote ?? note} />
        </Shell>
      );

    case "registration-open": {
      const label = view.cta;
      // The chat signs a player who takes part up by itself; Register stays
      // for one it gave up on, and for one who opted out.
      if (takingPart && !gaveUp) {
        return (
          <Shell tone={tone} focus={focus}>
            <Head value={view.value} chip={chip ?? view.chip} warn={warnChip} label={view.eyebrow} />
            {standingRow}
            <Note text={note} />
          </Shell>
        );
      }
      return (
        <Shell tone={tone} focus={focus}>
          <Head value={view.value} chip={chip ?? view.chip} warn={warnChip} label={view.eyebrow} />
          <button
            type="button"
            className="cta-pill"
            disabled={registering}
            onClick={onRegister}
            data-hint="register"
            aria-label={registering ? undefined : label}
          >
            {registering ? (registeringLabel ?? "Registering…") : label}
          </button>
          <Note text={registerError ?? (gaveUp ? NOT_SIGNED_UP_AUTOMATICALLY : undefined)} />
          {standingRow}
          <Note text={note} />
        </Shell>
      );
    }

    case "play-now":
      if (heldLine != null && participation) {
        return (
          <Shell tone={tone} focus={focus}>
            <Head value={view.value} chip={chip ?? view.chip} warn={warnChip} />
            <SittingOutHeld line={heldLine} control={participation} />
            <Note text={note} />
          </Shell>
        );
      }
      return (
        <Shell tone={tone} focus={focus}>
          <Head value={view.value} chip={chip ?? view.chip} warn={warnChip} />
          <button
            type="button"
            className="cta-pill"
            onClick={open}
            aria-label={`${view.cta}, open the game`}
          >
            {view.cta}
          </button>
          <Note text={note} />
        </Shell>
      );

    case "results-pending":
      return (
        <Shell tone={tone} focus={focus}>
          <Head value={view.value} chip={chip ?? view.chip} warn={warnChip} />
          <button type="button" className="cta-pill" disabled aria-label={view.cta}>
            {view.cta}
          </button>
          <Note text={note ?? view.note} />
        </Shell>
      );

    case "upcoming":
      return (
        <Shell tone={tone} focus={focus}>
          <Head value={view.value} chip={chip ?? view.chip} warn={warnChip} />
          {standingRow}
          <Note text={note ?? view.note} />
        </Shell>
      );

    case "closed":
    case "cancelled":
      return (
        <Shell tone={tone} focus={focus}>
          <Head value={view.value} chip={view.chip} warn={view.warn} />
          <div className="block-note">{view.note}</div>
        </Shell>
      );

    case "unknown":
      return (
        <Shell tone={tone} focus={focus}>
          <Head value={view.value} chip={chip ?? view.chip} warn={warnChip} />
          <Note text={note} />
        </Shell>
      );
  }
}
