// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/** The quiet line under the next-game block (Opt out of Polkadot membership,
 *  or of the weekly games for a player with no Membership to lose), and the
 *  panel it opens ("Take a break?"). The line is outside the block,
 *  as it is under the chat's card: it is not part of playing the next game,
 *  only always there beneath it. The panel is not a block of its own: it is
 *  the next-game block's other face (`Tray`), so the block itself turns into
 *  the question, grows or shrinks to it, and turns back. Who sees the line,
 *  and which, is `nextGame`'s (`optOut` of `@individuality/standing`); the
 *  home holds whether the panel is open, and makes room while it is.
 *
 *  The panel asks first, as the sheet did: skip the next game (the one
 *  `skipGameIndex` names, and not offered while the game is unread or the
 *  player already skips), or opt out until they opt back in, which takes a
 *  press and hold, or two presses from a keyboard or a screen reader. Its
 *  close mark, Keep playing, changes nothing. Each answer records exactly
 *  what the sheet's did.
 *
 *  A caption under the title says what the picked answer costs, without a
 *  number: a skip is a missed game, and for a member at risk either answer
 *  is the miss that suspends (`missSuspends`). While the chain holds the
 *  player for the game whose sign-up is open (`leaving`), either answer also
 *  takes them off its list (`Game.unregister`), final for that game, and
 *  both captions say so, with what the miss costs as a number. The motion
 *  is CSS (`home.css`), with a reduced-motion path that keeps the fades. */
import { useEffect, useId, useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent } from "react";
import type { ParticipationAct } from "@individuality/shared-records";
import type { CurrentGameResult } from "@features/card/domain/current-game.ts";
import { skipGameIndex } from "@features/card/domain/weekly-game-view.ts";
import type { ParticipationControl } from "@features/card/hooks/use-participation.ts";
import {
  HOLD_HINT,
  HOLD_MS,
  HOLD_TO_OPT_OUT,
  KEEP_PLAYING,
  OPT_OUT_FOR_NOW,
  OPT_OUT_FOR_NOW_SUB,
  PRESS_AGAIN,
  SKIP_NEXT_GAME,
  SKIP_NEXT_GAME_SUB,
  TAKE_A_BREAK,
  optOutCaption,
  optOutLine,
  skipCaption,
  type BreakPick,
  type OptOutKind,
} from "@features/card/domain/take-a-break.ts";

/** The id the line names as what it opens, the panel's. */
export const BREAK_PANEL_ID = "take-a-break";

export interface OptOutLineProps {
  /** Whether the panel is open; the home holds it, as it makes room for it. */
  open: boolean;
  onOpen: () => void;
  control: ParticipationControl;
  /** Which line `nextGame` offers. */
  kind: OptOutKind;
}

/** The opt-out line: one quiet line, which folds away while its panel is open. */
export function OptOutLine({ open, onOpen, control, kind }: OptOutLineProps) {
  const link = useRef<HTMLButtonElement>(null);
  // Back to the line as the panel closes: the one that had focus is folded
  // away with it. Never on the first draw.
  const wasOpen = useRef(open);
  useEffect(() => {
    if (open === wasOpen.current) return;
    wasOpen.current = open;
    if (!open) link.current?.focus({ preventScroll: true });
  }, [open]);

  return (
    <div className={open ? "take-break is-open" : "take-break"}>
      <div className="opt-out-row" inert={open}>
        <div>
          <button
            type="button"
            className="opt-out-link"
            ref={link}
            disabled={control.acting}
            aria-expanded={open}
            aria-controls={BREAK_PANEL_ID}
            onClick={onOpen}
          >
            {optOutLine(kind)}
          </button>
          {control.standing.state === "taking-part" && control.error != null && <div className="block-note">{control.error}</div>}
        </div>
      </div>
    </div>
  );
}

export interface BreakPanelProps {
  /** Whether the panel is the face shown; each opening starts on its first
   *  pick and an unheld hold. */
  open: boolean;
  /** Keep playing, Escape, or an answer: put the panel away. */
  onClose: () => void;
  game: CurrentGameResult | null;
  /** The home's single wall-clock sample, in Unix seconds. */
  nowSeconds: number;
  control: ParticipationControl;
  /** Which opt-out the panel offers (`nextGame`): picks the opt-out's caption. */
  kind: OptOutKind;
  /** Sitting the next game out suspends the Membership (`nextGame`): both captions warn of it. */
  missSuspends: boolean;
  /** Set while the chain holds the player for the game whose sign-up is
   *  open: either answer then takes them off its list, which `caption` says. */
  leaving?: { caption: string; onLeave: () => void } | null;
  /** Called once an answer is saved: the home puts away what the answer already settled. */
  onAnswered?: () => void;
}

/** Take a break?: the next-game block's other face. */
export function BreakPanel({ open, onClose, game, nowSeconds, control, kind, missSuspends, leaving = null, onAnswered }: BreakPanelProps) {
  const titleId = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  const skipped = skipGameIndex(game, nowSeconds);
  const skipOffered = skipped !== undefined && control.standing.state === "taking-part";
  const [pick, setPick] = useState<BreakPick>(skipOffered ? "skip" : "out");
  // Each opening starts on its first pick (the hold is new each time, by its key).
  const [openedAs, setOpenedAs] = useState(open);
  if (open !== openedAs) {
    setOpenedAs(open);
    if (open) setPick(skipOffered ? "skip" : "out");
  }

  // Into the panel as it is shown.
  useEffect(() => {
    if (open) heading.current?.focus({ preventScroll: true });
  }, [open]);

  // The leave follows a choice storage took: one it did not take keeps the
  // player in, on the chain's list too, with the block's error to say so.
  const answer = (act: ParticipationAct) => {
    onClose();
    const leave = leaving?.onLeave;
    void control.act(act).then((saved) => {
      if (!saved) return;
      leave?.();
      onAnswered?.();
    });
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== "Escape") return;
    event.stopPropagation();
    onClose();
  };
  const name = useId();

  return (
    <section className="break-panel" id={BREAK_PANEL_ID} inert={!open} aria-labelledby={titleId} onKeyDown={onKeyDown} data-pick={pick}>
      <div className="break-top">
        <h2 className="break-title" id={titleId} ref={heading} tabIndex={-1}>
          {TAKE_A_BREAK}
        </h2>
        <button type="button" className="break-close" aria-label={KEEP_PLAYING} onClick={onClose}>
          <svg viewBox="0 0 12 12" aria-hidden="true">
            <path d="M2.5 2.5l7 7M9.5 2.5l-7 7" />
          </svg>
        </button>
      </div>
      <div className="break-swap break-caption" aria-live="polite">
        <p className={pick === "skip" ? "is-on" : undefined} aria-hidden={pick !== "skip"}>
          {leaving?.caption ?? skipCaption(missSuspends)}
        </p>
        <p className={pick === "out" ? "is-on" : undefined} aria-hidden={pick !== "out"}>
          {leaving?.caption ?? optOutCaption(kind, missSuspends)}
        </p>
      </div>
      <div className="break-options" role="radiogroup" aria-label={TAKE_A_BREAK}>
        <Option name={name} value="skip" pick={pick} onPick={setPick} disabled={!skipOffered} title={SKIP_NEXT_GAME} sub={SKIP_NEXT_GAME_SUB} />
        <Option name={name} value="out" pick={pick} onPick={setPick} title={OPT_OUT_FOR_NOW} sub={OPT_OUT_FOR_NOW_SUB} />
      </div>
      <div className="break-swap break-action">
        <div className={pick === "skip" ? "is-on" : undefined} inert={pick !== "skip"}>
          <button
            type="button"
            className="cta-pill"
            disabled={!skipOffered || control.acting}
            onClick={() => skipped !== undefined && answer({ skip: skipped })}
          >
            {SKIP_NEXT_GAME}
          </button>
        </div>
        <div className={pick === "out" ? "is-on" : undefined} inert={pick !== "out"}>
          {/* A new hold each time the panel opens or the pick lands on it. */}
          <HoldToOptOut key={`${String(open)}-${pick}`} disabled={control.acting} onConfirm={() => answer("opt-out")} />
        </div>
      </div>
    </section>
  );
}

function Option({
  name,
  value,
  pick,
  onPick,
  disabled = false,
  title,
  sub,
}: {
  name: string;
  value: BreakPick;
  pick: BreakPick;
  onPick: (pick: BreakPick) => void;
  disabled?: boolean;
  title: string;
  sub: string;
}) {
  return (
    <label className="break-option" data-checked={pick === value ? "" : undefined} data-disabled={disabled ? "" : undefined}>
      <input
        type="radio"
        className="sr-only"
        name={name}
        value={value}
        checked={pick === value}
        disabled={disabled}
        onChange={() => onPick(value)}
      />
      <span className="break-radio" aria-hidden="true" />
      <span className="break-option-text">
        {title}
        <small>{sub}</small>
      </span>
    </label>
  );
}

/**
 * Hold to opt out: a press held for `HOLD_MS`, with a fill that runs across
 * the button and snaps back on an early release. A press from a keyboard or a
 * screen reader cannot be held, so there a click arms the button ("Press
 * again to opt out") and a second one confirms. A click that follows a
 * pointer press is the end of that press, never an answer on its own.
 */
function HoldToOptOut({ disabled, onConfirm }: { disabled: boolean; onConfirm: () => void }) {
  const hintId = useId();
  const [holding, setHolding] = useState(false);
  const [armed, setArmed] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pointerPressed = useRef(false);

  const stop = () => {
    if (timer.current != null) clearTimeout(timer.current);
    timer.current = null;
    setHolding(false);
  };
  useEffect(() => () => {
    if (timer.current != null) clearTimeout(timer.current);
  }, []);

  const confirm = () => {
    stop();
    setArmed(false);
    onConfirm();
  };
  const onPointerDown = (event: PointerEvent<HTMLButtonElement>) => {
    if (disabled || event.button > 0) return;
    pointerPressed.current = true;
    setArmed(false);
    setHolding(true);
    if (timer.current != null) clearTimeout(timer.current);
    timer.current = setTimeout(confirm, HOLD_MS);
  };
  const onClick = (event: MouseEvent<HTMLButtonElement>) => {
    // A pointer's click has a count; a keyboard's or an assistive one's has none.
    const fromPointer = pointerPressed.current && event.detail > 0;
    pointerPressed.current = false;
    if (fromPointer) return;
    if (armed) confirm();
    else setArmed(true);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.key === "Enter" || event.key === " ") pointerPressed.current = false;
  };

  // The fill carries its own copy of the label, so the words read on the
  // orange as well as on the quiet pill as the fill's edge passes them.
  const label = (
    <span className="break-swap">
      <span className={armed ? undefined : "is-on"} aria-hidden={armed}>
        {HOLD_TO_OPT_OUT}
      </span>
      <span className={armed ? "is-on" : undefined} aria-hidden={!armed}>
        {PRESS_AGAIN}
      </span>
    </span>
  );

  return (
    <>
      <button
        type="button"
        className="cta-pill is-quiet break-hold"
        data-holding={holding ? "" : undefined}
        disabled={disabled}
        aria-describedby={hintId}
        onPointerDown={onPointerDown}
        onPointerUp={stop}
        onPointerLeave={stop}
        onPointerCancel={stop}
        onContextMenu={(event) => event.preventDefault()}
        onClick={onClick}
        onKeyDown={onKeyDown}
        onBlur={() => setArmed(false)}
      >
        {label}
        <span className="break-hold-fill" aria-hidden="true">
          {label}
        </span>
      </button>
      <span id={hintId} className="sr-only">
        {HOLD_HINT}
      </span>
      <span className="sr-only" aria-live="polite">
        {armed ? PRESS_AGAIN : ""}
      </span>
    </>
  );
}
