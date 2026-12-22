// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * The parts of the app's card that are DOM: the CSS card (`CardBody` and
 * `CardPrint`), drawn where there is no WebGL2 and while the materials load,
 * and what stays DOM over the materials too (`CardWords` for screen readers,
 * the progress line's label, the QR glyph's control).
 *
 * Every part sits where the materials card has it (`card-looks/card-layout.ts`,
 * in dp through `--dp`), in the colours `cardFaceOf` reads from
 * `card-looks/designs.ts`. The stylesheet is `styles/idcard.css`.
 */
import type { CSSProperties, ReactNode } from "react";

import { CARD_SVGS, svgUrl } from "@humanity/shared/card-looks/assets.ts";
import { CAUTION_TAB, SUSPENDED_PUNCH } from "@humanity/shared/card-looks/designs.ts";
import {
  CARD_HEIGHT,
  MARK,
  NAME,
  NAME_ROOM,
  QR_BOX,
  STATUS,
  STRIPE_BOX,
  WORDMARK,
} from "@humanity/shared/card-looks/card-layout.ts";
import { dp, type CardFace } from "@features/card/domain/card-look.ts";

/** The brand shapes as masks: the same text the materials' images are made from, shipped once. */
const MASKS = {
  mark: `url("${svgUrl(CARD_SVGS.mark)}")`,
  qr: `url("${svgUrl(CARD_SVGS.qr)}")`,
  wordmark: `url("${svgUrl(CARD_SVGS.wordmark)}")`,
} as const;

/** How far down a line its baseline is with `line-height: 1`, as a share of its size, in each of the card's faces. */
const BASELINE = { Manrope: 0.885, Inter: 0.863 } as const;
/** Where a line starts, and its type, for its baseline to land where the card sets it. */
const lineStyle = ({ left, baseline, size, family, weight }: typeof NAME | typeof STATUS): CSSProperties => ({
  left: dp(left),
  top: dp(baseline - BASELINE[family] * size),
  fontFamily: `"${family}", system-ui, sans-serif`,
  fontSize: dp(size),
  fontWeight: weight,
});

/** The body: the material's field, its sheen, and the dark silver's stipple. Stays on the back. */
export function CardBody({ face }: { face: CardFace }) {
  return (
    <div className="idcard-face" aria-hidden="true">
      <div className="idcard-sheen" />
      {face.stipple && <div className="idcard-stipple" />}
    </div>
  );
}

/** What is printed on the front: the mark, the wordmark and the overlay. */
export function CardPrint({ face }: { face: CardFace }) {
  return (
    <div className="idcard-print" aria-hidden="true">
      <i
        className={face.wordmark === "raised" ? "idcard-mark is-foil" : "idcard-mark"}
        style={{
          left: dp(MARK.left),
          top: dp(MARK.top),
          width: dp(MARK.width),
          height: dp(MARK.height),
          ["--mask" as string]: MASKS.mark,
        }}
      />
      {face.wordmark !== "none" && <Wordmark finish={face.wordmark} />}
      {face.wordmark === "raised" && <ReliefSheen />}
      {face.overlay === "caution" && <CautionTab />}
      {face.overlay === "suspended" && <PunchRims />}
    </div>
  );
}

/** The wordmark's outlines (`wordmark-dark.svg`, 420.362 x 90.5553 units), as the materials' images draw them. */
const WORDMARK_WIDTH = (420.362 * WORDMARK.height) / 90.5553;

/**
 * The wordmark, large and bleeding off the bottom: printed in its ink, or
 * raised, where it is the card's own body (the field laid behind it lined up
 * with the card's) lit along its upper edges and shaded under them.
 */
function Wordmark({ finish }: { finish: "printed" | "raised" }) {
  return (
    <div
      className={`idcard-wordmark is-${finish}`}
      style={{ left: dp(WORDMARK.left), top: dp(WORDMARK.top), width: dp(WORDMARK_WIDTH), height: dp(WORDMARK.height) }}
    >
      <i
        style={{
          ["--mask" as string]: MASKS.wordmark,
          backgroundPosition: `${dp(-WORDMARK.left)} ${dp(-WORDMARK.top)}`,
          backgroundSize: `100cqw ${dp(CARD_HEIGHT)}`,
        }}
      />
    </div>
  );
}

/** The body's sheen over a raised wordmark: the card's own band, masked to the wordmark where it stands. */
function ReliefSheen() {
  return (
    <div
      className="idcard-sheen idcard-relief-sheen"
      style={{
        ["--mask" as string]: MASKS.wordmark,
        ["--mask-at" as string]: `${dp(WORDMARK.left)} ${dp(WORDMARK.top)}`,
        ["--mask-size" as string]: `${dp(WORDMARK_WIDTH)} ${dp(WORDMARK.height)}`,
      }}
    />
  );
}

/** Caution's tab, folded over the right edge: the die-cut vinyl, the amber field, the "!". */
function CautionTab() {
  const { shape, field, glyph } = CAUTION_TAB;
  return (
    <div
      className="idcard-tab"
      data-testid="card-badge"
      style={{
        right: dp(-(shape.x + shape.width)),
        top: dp(shape.y),
        width: dp(shape.width),
        height: dp(shape.height),
        borderRadius: dp(shape.radius),
      }}
    >
      <i
        style={{
          left: dp(field.x - shape.x),
          top: dp(field.y - shape.y),
          width: dp(field.width),
          height: dp(field.height),
          borderRadius: dp(field.radius),
        }}
      />
      <b style={{ left: dp(glyph.x - shape.x), top: dp(glyph.y - shape.y), fontSize: dp(glyph.size * 1.3) }}>!</b>
    </div>
  );
}

/** Suspended's lit and shaded rims, round the hole and along the cut; the hole and cut themselves are the card's mask. */
function PunchRims() {
  const { hole, cut, rim } = SUSPENDED_PUNCH;
  const ring = hole.radius + 0.6 + rim.width / 2;
  const length = cut * Math.SQRT2;
  return (
    <div className="idcard-punch" data-testid="card-badge">
      <i
        className="idcard-punch-hole"
        style={{
          right: dp(-hole.x - ring),
          top: dp(hole.y - ring),
          width: dp(ring * 2),
          height: dp(ring * 2),
          borderWidth: dp(rim.width),
        }}
      />
      <i
        className="idcard-punch-cut"
        style={{ right: dp(cut / 2 - length / 2), bottom: dp(cut / 2 - rim.width / 2), width: dp(length), height: dp(rim.width) }}
      />
    </div>
  );
}

/** The name and the status line where the card sets them, and what a screen reader says the card is. */
export function CardWords({ name, status, label }: { name: string; status: string | null; label: string }) {
  return (
    <div className="idcard-words">
      <div
        className="idcard-name"
        data-testid="card-username"
        style={{ ...lineStyle(NAME), maxWidth: dp(NAME_ROOM) }}
      >
        {name}
      </div>
      {status !== null && (
        <div
          className="idcard-status"
          aria-hidden="true"
          style={lineStyle(STATUS)}
        >
          {status}
        </div>
      )}
      <span className="sr-only" data-testid="card-label">
        {label}
      </span>
    </div>
  );
}

/** A candidate's progress line, under the status, filled to their share; labelled with the chain's figures. */
export function CardProgress({ share, label }: { share: number; label: string }) {
  return (
    <div
      className="idcard-progress"
      data-hint="stripe"
      role="img"
      aria-label={label}
      style={{
        left: dp(STRIPE_BOX.left),
        right: dp(STRIPE_BOX.right),
        top: dp(STRIPE_BOX.top),
        height: dp(STRIPE_BOX.height),
        ["--progress" as string]: String(share),
      }}
    >
      <i />
    </div>
  );
}

/** The QR glyph's place in the top-right corner, a little larger than the glyph so a finger finds it. */
export const QR_TARGET_STYLE: CSSProperties = {
  right: `calc(${dp(QR_BOX.right + QR_BOX.size / 2)} - 18px)`,
  top: `calc(${dp(QR_BOX.top + QR_BOX.size / 2)} - 18px)`,
};

/** The QR glyph, printed by the CSS card; over the materials the canvas draws it. */
export function QrGlyph(): ReactNode {
  return (
    <i
      className="idcard-glyph"
      aria-hidden="true"
      style={{ width: dp(QR_BOX.size), height: dp(QR_BOX.size), ["--mask" as string]: MASKS.qr }}
    />
  );
}
