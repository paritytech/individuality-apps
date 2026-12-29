// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/** The live weekly-game block, drawn as the Jollity chat's next-game card
 * draws the same game, so a player who sees both knows it is one thing. For a
 * game ahead: Next game and its number, a calendar leaf (the month and the
 * year on its band, the weekday over the day and the start under Starts at),
 * a foot with how many are in at the left and where the player stands at the
 * right (left out when it holds neither), then at most one button, full width. For a game that is over,
 * called off or shut: a small label over a line. Everything shown comes from
 * the chain read; what the block shows is decided once for this home and the
 * chat (`nextGame` of `@individuality/standing`, handed in as `block`), its
 * leaf comes from `weeklyGameFace`, and its words from
 * `weekly-game-words.ts`, the chat's own.
 *
 * The button does one of three things. I'll be there signs the game account
 * up from here (`useRegisterForGame`, through `onRegister`); Start playing
 * hands off to DIM2, the game's own product, where playing happens; Play
 * after all and I'll join again record that the player takes part again, and
 * sign nothing. The game's actions are the game's amber; nothing else on the
 * home is.
 *
 * Where the player stands, and their choice on the weekly games, pick the
 * face. A player who takes part, whom Jollity's chat signs up for every game,
 * reads You're going from the moment the block names the game, before its
 * sign-up opens and before the chat's sign-up landed, with no sign-up button
 * unless the chat gave up or the window is in its last minute; the home draws Opt out of Polkadot
 * membership beneath the block, one quiet line outside it (`TakeABreak`),
 * and the panel it opens is this block's other face: the block turns into
 * Take a break? and back, one object that grows or shrinks to what it asks
 * (`tray`, `Tray`).
 * The home colours the block's edge for a member at risk and adds a line
 * under it. */
import type { ReactNode, Ref } from "react";
import type { NextGameBlock } from "@individuality/standing";

import { RollingNumber } from "@features/card/components/RollingNumber.tsx";
import { Tray } from "@features/card/components/Tray.tsx";
import { openGame } from "@features/card/domain/game-link.ts";
import { formatPlayerCount } from "@features/card/domain/game-schedule.ts";
import {
  weeklyGameFace,
  type AheadFace,
  type AheadStatus,
  type LineFace,
} from "@features/card/domain/weekly-game-view.ts";
import * as words from "@features/card/domain/weekly-game-words.ts";
import type { ParticipationControl } from "@features/card/hooks/use-participation.ts";

export interface WeeklyGameBlockProps {
  /** What the block shows (`nextGame`), decided by the home with the standing, the game and the choice. */
  block: NextGameBlock;
  /** How many are in the game the block shows; null keeps the place empty. */
  players?: number | null;
  /** The home's single wall-clock sample, in Unix seconds. */
  nowSeconds: number;
  /** A line under the block once the player is in, for the states that promise something. */
  confirmedNote?: string;
  /** At risk colours the block's edge: a warning, not a date. */
  tone?: "at-risk";
  /** A line under the block in every state that names a game. */
  note?: string;
  /** A quiet tap under the note, for what the note says is still to do. */
  noteAction?: { label: string; onAct: () => void } | null;
  /** Called whenever an action hands the person to the game. */
  onOpenGame?: () => void;
  /** Sign up from here. Called by I'll be there. */
  onRegister?: () => void;
  /** The safe error from a failed sign-up, shown under the button, which
   *  stays available to try again. `null` means nothing to show. */
  registerError?: string | null;
  /** The player's choice on the weekly games, and the acts that change it:
   *  the take-part button writes through it. */
  participation?: ParticipationControl;
  /** Brings the block into view once it is drawn, as the chat card's opt-out line asks (`open=games`). */
  bringIntoView?: boolean;
  onBroughtIntoView?: () => void;
  /** The block's other face (Take a break?), shown in its place while `open`:
   *  the block turns into it and back (`Tray`). */
  tray?: { open: boolean; panel: ReactNode };
}

function Shell({ children, tone, focus }: { children: ReactNode; tone?: "at-risk"; focus?: Ref<HTMLElement> }) {
  const className = tone === "at-risk" ? "card-block game-block is-at-risk" : "card-block game-block";
  return (
    <section className={className} aria-label="Next game" ref={focus}>
      {children}
    </section>
  );
}

function Note({ text }: { text: string | null | undefined }) {
  return text == null ? null : <div className="block-note">{text}</div>;
}

/** The small label over the line of a game that is over, called off or shut. */
function LineHead({ face }: { face: LineFace }) {
  return (
    <div className="game-head">
      {face.label != null && <div className="card-label">{face.label}</div>}
      <div className="card-value">{face.main}</div>
    </div>
  );
}

/** Next game, and the game's number, its place kept while it is unknown. */
function AheadTop({ face }: { face: AheadFace }) {
  return (
    <div className="game-top">
      <span className="game-kick">{words.NEXT_GAME}</span>
      <span className="game-number">{face.number == null ? "" : `#${face.number}`}</span>
    </div>
  );
}

/** The calendar leaf: the band of the month and the year, then the day and the start on one line. */
function Leaf({ face }: { face: AheadFace }) {
  const { leaf, today } = face;
  return (
    <div className="game-leaf">
      <div className="game-leaf-band">
        <span>{leaf.month}</span>
        <span>{leaf.year}</span>
      </div>
      <div className="game-leaf-in">
        <div>
          <div className="game-leaf-cap">{today ? `${leaf.weekday} ${leaf.day}` : leaf.weekday}</div>
          <div className={today ? "game-leaf-big is-word" : "game-leaf-big"}>{today ? words.TODAY : leaf.day}</div>
        </div>
        <i aria-hidden="true" />
        <div>
          <div className="game-leaf-cap">{words.STARTS_AT}</div>
          <div className="game-leaf-big">{leaf.time}</div>
        </div>
      </div>
    </div>
  );
}

/** The bare mark before where the player stands, each the size of the Live dot. */
function Mark({ status }: { status: AheadStatus }) {
  if (status === "live") return <span className="game-mark live-dot" aria-hidden="true" />;
  return (
    <svg className={status === "going" ? "game-mark is-check" : "game-mark is-dash"} viewBox="0 0 12 12" aria-hidden="true">
      {status === "going" ? <path d="M1.5 6.4l3 3 6-6.6" /> : <path d="M2 6h8" />}
    </svg>
  );
}

const STATUS_WORDS: Record<AheadStatus, string> = {
  going: words.GOING,
  live: words.LIVE_NOW,
  skipping: words.SKIPPING,
};

/**
 * How many are in at the left, where the player stands at the right; one
 * height whatever it holds. With neither it is not drawn: an empty row reads
 * as one still loading.
 */
function Foot({ face }: { face: AheadFace }) {
  if (face.players == null && face.status == null) return null;
  return (
    <div className="game-foot">
      <span className="game-players" data-empty={face.players == null ? "" : undefined}>
        {face.players != null && (
          <>
            <RollingNumber value={formatPlayerCount(face.players)} className="game-count" />
            <span>{face.playing ? words.PLAYERS_PLAYING : words.PLAYERS_GOING}</span>
          </>
        )}
      </span>
      {face.status != null && (
        <span className="game-status">
          <Mark status={face.status} />
          <span>{STATUS_WORDS[face.status]}</span>
        </span>
      )}
    </div>
  );
}

export function WeeklyGameBlock({
  block,
  players = null,
  nowSeconds,
  confirmedNote,
  tone,
  note,
  noteAction = null,
  onOpenGame,
  onRegister,
  registerError = null,
  participation,
  bringIntoView = false,
  onBroughtIntoView,
  tray,
}: WeeklyGameBlockProps) {
  const face = weeklyGameFace(block, nowSeconds, players);
  const focus = bringIntoView
    ? (node: HTMLElement | null) => {
        if (node == null) return;
        node.scrollIntoView?.({ block: "center", behavior: "smooth" });
        onBroughtIntoView?.();
      }
    : undefined;
  // Nothing until the game is read: the block rises in when it lands.
  if (face == null) return null;

  const action = face.action;
  let button: ReactNode = null;
  let error: string | null = null;
  switch (action?.kind) {
    case "register":
      button = (
        <button type="button" className="cta-pill is-game" onClick={onRegister} data-hint="register">
          {action.label}
        </button>
      );
      error = registerError;
      break;
    case "start-playing":
      button = (
        <button
          type="button"
          className="cta-pill is-game"
          onClick={() => {
            onOpenGame?.();
            // a player who sits this live game out, still on its list, plays it after all (`nextGame`)
            const standing = participation?.standing.state;
            if (standing === "skipping-held" || standing === "opted-out-held") void participation?.act("take-part");
            openGame();
          }}
          aria-label={`${action.label}, open the game`}
        >
          {action.label}
        </button>
      );
      break;
    case "take-part":
      if (participation != null) {
        button = (
          <button
            type="button"
            className="cta-pill is-game"
            disabled={participation.acting}
            onClick={() => void participation.act("take-part")}
          >
            {action.label}
          </button>
        );
        error = participation.error;
      }
      break;
  }
  // The home's own lines, where they were before: the confirmed one on a
  // game the player is in while its sign-up is open, the other under every
  // game the player can still act on.
  const homeNote =
    block.mode === "closed" || block.mode === "cancelled"
      ? null
      : block.mode === "confirmed" && action?.kind !== "take-part"
        ? (confirmedNote ?? note)
        : note;

  return (
    <Shell tone={tone} focus={focus}>
      <Tray open={tray?.open ?? false} other={tray?.panel}>
        {face.kind === "ahead" ? (
          <>
            <AheadTop face={face} />
            <Leaf face={face} />
            <Foot face={face} />
          </>
        ) : (
          <LineHead face={face} />
        )}
        {button}
        <Note text={error} />
        <Note text={homeNote} />
        {noteAction != null && (
          <div className="block-note-action">
            <button type="button" className="opt-out-link" onClick={noteAction.onAct}>
              {noteAction.label}
            </button>
          </div>
        )}
      </Tray>
    </Shell>
  );
}
