// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/** The live weekly-game block, drawn as the Jollity chat's next-game card
 * draws the same game, so a player who sees both knows it is one thing: a
 * small label, the main line under it (the date, the time, a countdown or a
 * sentence), and at most one button, full width. Everything shown comes from
 * the chain read; which face it is comes from `weeklyGameFace`, and its words
 * from `weekly-game-words.ts`, the chat's own.
 *
 * The button does one of four things. I'll be there signs the game account
 * up from here (`useRegisterForGame`, through `onRegister`); Start playing
 * hands off to DIM2, the game's own product, where playing happens; Play
 * after all and Opt back in record that the player takes part again, and sign
 * nothing. Opening soon takes no tap. The game's actions are the game's amber;
 * nothing else on the home is.
 *
 * Where the player stands with the weekly games (`participation`) picks the
 * face of one who skips or opted out. A player who takes part, whom Jollity's
 * chat signs up for every game, still sees I'll be there while they are not
 * on the game, in case the chat has not signed them up yet; the home draws
 * Opt out of Polkadot membership beneath the block, one quiet line outside it
 * (`TakeABreak`). No line says how the player got on a game. The home may
 * colour the block's edge for a caution deadline and add a line under it. */
import type { ReactNode, Ref } from "react";

import { openGame } from "@features/card/domain/game-link.ts";
import { resolveWeeklyGameView, weeklyGameFace, type GameFace } from "@features/card/domain/weekly-game-view.ts";
import type { CurrentGameResult } from "@features/card/domain/current-game.ts";
import type { ParticipationControl } from "@features/card/hooks/use-participation.ts";

export interface WeeklyGameBlockProps {
  game: CurrentGameResult | null;
  pending: boolean;
  unavailable: boolean;
  /** The home's single wall-clock sample, in Unix seconds. */
  nowSeconds: number;
  /** A line under the block once the player is in, for the states that promise something. */
  confirmedNote?: string;
  /** Caution colours the block's edge: a deadline, not a date. */
  tone?: "caution";
  /** A line under the block in every state that names a game. */
  note?: string;
  /** Called whenever an action hands the person to the game. */
  onOpenGame?: () => void;
  /** Sign up from here. Called by I'll be there. */
  onRegister?: () => void;
  /** True while the sign-up is being signed and lands. */
  registering?: boolean;
  /** The safe error from a failed sign-up, shown under the button, which
   *  stays available to try again. `null` means nothing to show. */
  registerError?: string | null;
  /** Where the player stands with the weekly games, and the acts that change
   *  it; none draws the block as for a new player. */
  participation?: ParticipationControl;
  /** Brings the block into view once it is drawn, as the chat card's opt-out line asks (`open=games`). */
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

/** The label over the main line. */
function Head({ face }: { face: GameFace }) {
  const labelClass =
    face.labelTone === "success" ? "card-label is-success" : face.labelTone === "live" ? "card-label is-live" : "card-label";
  return (
    <div className="game-head">
      {face.label != null && (
        <div className={labelClass}>
          {face.labelTone === "live" && <span className="live-dot" aria-hidden="true" />}
          {face.label}
        </div>
      )}
      <div className={face.mainTone === "game" ? "card-value is-game" : "card-value"}>{face.main}</div>
    </div>
  );
}

function Note({ text }: { text: string | null | undefined }) {
  return text == null ? null : <div className="block-note">{text}</div>;
}

export function WeeklyGameBlock({
  game,
  pending,
  unavailable,
  nowSeconds,
  confirmedNote,
  tone,
  note,
  onOpenGame,
  onRegister,
  registering = false,
  registerError = null,
  participation,
  bringIntoView = false,
  onBroughtIntoView,
}: WeeklyGameBlockProps) {
  const view = resolveWeeklyGameView(game, pending, unavailable, nowSeconds);
  const face = weeklyGameFace(view, nowSeconds, { standing: participation?.standing.state, registering });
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
    case "opening-soon":
      button = (
        <button type="button" className="cta-pill is-off" disabled>
          {action.label}
        </button>
      );
      break;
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
            onClick={() => participation.act("take-part")}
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
    view.mode === "closed" || view.mode === "cancelled"
      ? null
      : view.mode === "confirmed" && action?.kind !== "take-part"
        ? (confirmedNote ?? note)
        : note;

  return (
    <Shell tone={tone} focus={focus}>
      <Head face={face} />
      {button}
      <Note text={error} />
      <Note text={face.notice} />
      <Note text={homeNote} />
    </Shell>
  );
}
