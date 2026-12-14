// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/** The code, big enough to scan across a table. In Pocket the card is the
 *  host's own and cannot be turned over, so a floating button at the bottom
 *  right of the home opens the code instead: the home's blocks give way and
 *  the code takes their room under the card, with the name, a copy button
 *  and Close. Nothing is dimmed; it is not a modal. */
import { useEffect, useState } from "react";

import { Icon } from "@shared/components/icons.tsx";

interface QrGrid {
  size: number;
  dark: (row: number, col: number) => boolean;
}

async function buildQr(payload: string): Promise<QrGrid> {
  // Lazy, like the card back's code (use-card-flip): qrcode stays out of
  // the home's first chunk until someone opens the sheet.
  const { create } = await import("qrcode");
  const { modules } = create(payload, { errorCorrectionLevel: "M" });
  return { size: modules.size, dark: (row, col) => modules.get(row, col) === 1 };
}

/** True inside one of the three 7x7 finder squares. */
function inFinder(size: number, row: number, col: number): boolean {
  const near = (v: number) => v < 7;
  const far = (v: number) => v >= size - 7;
  return (near(row) && near(col)) || (near(row) && far(col)) || (far(row) && near(col));
}

/** The design's code: round dots for data, rounded squares for the eyes,
 *  white on the sheet's dark surface. Same modules a scanner reads. */
function QrDots({ grid }: { grid: QrGrid }) {
  const { size, dark } = grid;
  const dots: string[] = [];
  for (let row = 0; row < size; row++) {
    for (let col = 0; col < size; col++) {
      if (dark(row, col) && !inFinder(size, row, col)) dots.push(`M${col + 0.5} ${row + 0.5}h0`);
    }
  }
  const eyes = [
    [0, 0],
    [size - 7, 0],
    [0, size - 7],
  ] as const;
  return (
    <svg viewBox={`-1 -1 ${size + 2} ${size + 2}`} preserveAspectRatio="xMidYMid meet" aria-hidden="true">
      <path d={dots.join("")} stroke="#fff" strokeWidth={0.78} strokeLinecap="round" />
      {eyes.map(([x, y]) => (
        <g key={`${x}-${y}`} fill="#fff">
          <path
            fillRule="evenodd"
            d={`M${x + 1.6} ${y}h3.8a1.6 1.6 0 0 1 1.6 1.6v3.8a1.6 1.6 0 0 1-1.6 1.6h-3.8a1.6 1.6 0 0 1-1.6-1.6v-3.8a1.6 1.6 0 0 1 1.6-1.6zM${x + 1.9} ${y + 1}h3.2a0.9 0.9 0 0 1 0.9 0.9v3.2a0.9 0.9 0 0 1-0.9 0.9h-3.2a0.9 0.9 0 0 1-0.9-0.9v-3.2a0.9 0.9 0 0 1 0.9-0.9z`}
          />
          <rect x={x + 2} y={y + 2} width={3} height={3} rx={0.7} />
        </g>
      ))}
    </svg>
  );
}

/** The code in place of the home's blocks: the card stays at the top, the
 *  blocks give way, and the code takes the room beneath, as large as the
 *  column allows. The host's full-screen mode, drawn by the app. */
export function QrStage({ name, payload, onClose }: { name: string; payload: string; onClose: () => void }) {
  const [qr, setQr] = useState<QrGrid | null>(null);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    let live = true;
    void buildQr(payload).then(
      (grid) => {
        if (live) setQr(grid);
      },
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [payload]);
  const copy = () => {
    const clipboard = navigator.clipboard;
    if (clipboard == null) return;
    void clipboard.writeText(name).then(
      () => setCopied(true),
      () => undefined,
    );
  };
  return (
    <section className="qr-stage" aria-label="Your code" data-testid="qr-stage">
      <div className="qr-sheet-head">
        <h2 className="qr-sheet-name">{name}</h2>
        <button
          type="button"
          className="qr-sheet-copy"
          onClick={copy}
          onPointerEnter={() => setCopied(false)}
          aria-label={copied ? "Copied" : `Copy ${name}`}
        >
          <Icon name={copied ? "check" : "copy"} size={20} />
        </button>
      </div>
      <div className="qr-stage-code" role="img" aria-label="Your code" aria-busy={qr == null}>
        {qr != null && <QrDots grid={qr} />}
      </div>
      <button type="button" className="cta-pill qr-stage-close" onClick={onClose}>
        Close
      </button>
    </section>
  );
}

export function QrFab({ onOpen }: { onOpen: () => void }) {
  return (
    <button type="button" className="qr-fab" onClick={onOpen} aria-label="Show QR" data-testid="qr-fab">
      <Icon name="qr" size={20} />
    </button>
  );
}
