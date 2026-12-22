// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/** The humanity identity card: the same card the Pocket shows, from the
 *  shared card looks (`@humanity/shared/card-looks/README.md`). The card
 *  state becomes a look by the Pocket card's road (`cardLookOf`), so a
 *  member's tenure rank, a candidate's progress and the tab or
 *  Suspended's punch are the Pocket card's own.
 *
 *  It is drawn with the materials on a canvas where the page has WebGL2
 *  (`hooks/use-card-surface.ts`), lit by the device's tilt or a pointer, and
 *  otherwise, and while the materials load, as a CSS card read from the same
 *  look (`CardFace.tsx`). The name and the status stay in the DOM for screen
 *  readers either way.
 *
 *  An interactive card turns over — the glyph, or a sideways drag — to a
 *  back that carries the person's code etched into the same material. The
 *  whole back is a button that turns it home, so a keyboard can go both
 *  ways, and focus follows the face that shows. */
import { useEffect, useMemo, useRef, type CSSProperties } from "react";
import { cardStateTag, type HumanityCardState } from "@humanity/shared/card/humanity-card-state.ts";
import { CARD_RADIUS } from "@humanity/shared/card-looks/card-layout.ts";
import { CARD_QR_NOTE } from "@features/card/domain/card-qr.ts";
import { DP_UNIT, cardFaceOf, cardLookOf, cardReaderLabel, dp, punchMask } from "@features/card/domain/card-look.ts";
import { useCardFlip } from "@features/card/hooks/use-card-flip.ts";
import { useCardSurface } from "@features/card/hooks/use-card-surface.ts";
import { CardBody, CardPrint, CardProgress, CardWords, QR_TARGET_STYLE, QrGlyph } from "./CardFace.tsx";

export interface MemberCardProps {
  state: HumanityCardState;
  accountAddress: string;
  /** The resolved identity name, including the lite suffix until a claim
   *  finalizes. Omitted names fall back to the shortened owner address. */
  displayName?: string;
  /** The username's owner account, as read at the finalized block; null or
   *  omitted when the name has no owner on chain. Carried only as
   *  `data-account` for end-to-end readers (docs/test-ids.md). */
  ownerAccount?: string | null;
  /** Whether the card turns over. Off by default: the promotion overlay
   *  flips a card of its own and must not meet a drag. */
  interactive?: boolean;
  /** What the code on the back says; null draws the back with the name
   *  alone. Read only when `interactive`. */
  qrPayload?: string | null;
  /** Called once per completed turn. */
  onFlip?: () => void;
  /** Called whenever the face on show changes, with true for the back. */
  onFaceChange?: (back: boolean) => void;
}

/** Membership changes the card material, not ownership of its name.
 * The data layer supplies a different name only after a finalized claim. */
export function memberDisplayName(_state: HumanityCardState, displayName: string | undefined): string | undefined {
  return displayName?.trim();
}

/** The `data-*` hooks end-to-end readers check the card against the chain
 *  with (docs/test-ids.md). Each figure appears only in the states that
 *  carry it. */
function cardDataAttributes(state: HumanityCardState, ownerAccount: string | null | undefined) {
  return {
    "data-card-state": cardStateTag(state),
    ...(ownerAccount != null && ownerAccount !== "" ? { "data-account": ownerAccount } : {}),
    ...("seat" in state ? { "data-seat": state.seat } : {}),
    ...(state.stage === "candidate" && state.progress !== null ? { "data-score": state.progress.score } : {}),
    ...(state.stage === "member" && state.atRisk === true ? { "data-at-risk": "" } : {}),
    ...(state.stage === "finishing" || state.stage === "member" ? { "data-streak": state.activeWeeks } : {}),
  };
}

/** The name on the card: the host-provided DotNS username when there is
 *  one, otherwise the shortened owner address. */
function nameLabelOf(accountAddress: string, displayName: string | undefined, state: HumanityCardState): string {
  const name = memberDisplayName(state, displayName);
  return name != null && name !== "" ? name : `${accountAddress.slice(0, 6)}…${accountAddress.slice(-4)}`;
}

/** What the progress line stands for, in the chain's figures; candidates only. */
function progressLabel(state: HumanityCardState): string | null {
  return state.stage === "candidate" && state.progress !== null
    ? `Progress to membership: ${state.progress.score} of ${state.progress.threshold}`
    : null;
}

export function MemberCard({
  state,
  accountAddress,
  displayName,
  ownerAccount,
  interactive = false,
  qrPayload = null,
  onFlip,
  onFaceChange,
}: MemberCardProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const glyphRef = useRef<HTMLButtonElement>(null);
  const backRef = useRef<HTMLButtonElement>(null);
  const { flipped, qrMask, flip, rootProps } = useCardFlip(rootRef, bodyRef, {
    enabled: interactive,
    payload: qrPayload,
    onFlip,
  });
  const onFaceChangeRef = useRef(onFaceChange);
  onFaceChangeRef.current = onFaceChange;
  useEffect(() => {
    onFaceChangeRef.current?.(flipped);
    // The face that was focused is hidden now: carry focus to the control on
    // the face that shows, so a keyboard is never left on nothing.
    const focused = document.activeElement;
    if (flipped && focused === glyphRef.current) backRef.current?.focus({ preventScroll: true });
    if (!flipped && focused === backRef.current) glyphRef.current?.focus({ preventScroll: true });
  }, [flipped]);

  const stateKey = JSON.stringify(state);
  // Keyed by the state's content: a card read again is a new object, not a new look.
  const look = useMemo(() => cardLookOf(state), [stateKey]);
  const face = useMemo(() => cardFaceOf(look), [look]);
  const nameLabel = nameLabelOf(accountAddress, displayName, state);
  const { render, canvas } = useCardSurface({ rootRef, canvasRef, name: nameLabel, look, back: flipped });
  const progress = progressLabel(state);

  const style = {
    ...face.vars,
    "--dp": DP_UNIT,
    "--card-radius": dp(CARD_RADIUS),
    ...(face.overlay === "cut" ? { "--punch-mask": punchMask(flipped ? "back" : "front") } : {}),
    ...(qrMask == null ? {} : { "--qr-mask": `url("${qrMask}")` }),
  } as CSSProperties;

  const classes = ["idcard", `is-${look.stage}`, face.overlay !== "none" ? `has-${face.overlay}` : "",
    interactive ? "is-interactive" : "", flipped ? "is-flipped" : ""].filter(Boolean).join(" ");

  return (
    <div
      className={classes}
      ref={rootRef}
      style={style}
      data-summon-ignore=""
      data-testid="membership-card"
      data-render={render}
      {...(look.rank != null ? { "data-rank": look.rank.id } : {})}
      {...cardDataAttributes(state, ownerAccount)}
      {...(interactive ? rootProps : {})}
    >
      <div className="idcard-body" ref={bodyRef}>
        <div className="idcard-edge" aria-hidden="true" />
        <div className="idcard-inner">
          <CardBody face={face} />
          <CardPrint face={face} />
          {canvas && <canvas className="idcard-canvas" ref={canvasRef} aria-hidden="true" />}
          <CardWords name={nameLabel} status={look.status} label={cardReaderLabel(state, look)} />
          {face.progress != null && progress != null && <CardProgress share={face.progress} label={progress} />}

          {interactive ? (
            <button
              type="button"
              className="idcard-qr"
              ref={glyphRef}
              style={QR_TARGET_STYLE}
              aria-label="Flip the card"
              data-hint="card"
              onClick={flip}
            >
              <QrGlyph />
            </button>
          ) : (
            <span className="idcard-qr" style={QR_TARGET_STYLE} aria-hidden="true" data-hint="card">
              <QrGlyph />
            </span>
          )}

          {interactive && (
            <div className="idcard-back" aria-hidden={!flipped}>
              {qrPayload != null && (
                // The relief keeps its place while the code loads; its layers
                // wait for the mask, since unmasked they would paint a square.
                <div className="idcard-qr-relief" data-testid="card-qr" role="img" aria-label="Your code" aria-busy={qrMask == null}>
                  {qrMask != null && (
                    <>
                      <i className="qr-lo" />
                      <i className="qr-hi" />
                      <i className="qr-face" />
                    </>
                  )}
                </div>
              )}
              <div className="idcard-back-name">{nameLabel}</div>
              {qrPayload != null && <div className="idcard-back-note">{CARD_QR_NOTE}</div>}
              <button
                type="button"
                ref={backRef}
                className="idcard-back-turn"
                aria-label="Turn the card back"
                onClick={flip}
              />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
