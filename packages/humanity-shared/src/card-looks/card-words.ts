// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * The name and status drawn on a 2D canvas, for a page that draws the card
 * itself (`webgl.ts`: the app's card and the gallery).
 *
 * On a phone the host sets this text natively under the materials
 * (`pocket/card-blueprint.ts`), and the text material reads it from there. A
 * page has no such host, so this stands in for that picture: the same type at
 * the same spots, in the same colours, and nothing else, as nothing else is
 * read from it.
 */
import { INK } from "@humanity/shared/card-looks/designs.ts";
import { DARK_THEME } from "@humanity/shared/card-looks/flat.ts";
import { CARD_HEIGHT, NAME, NAME_ROOM, STATUS } from "@humanity/shared/card-looks/card-layout.ts";
import type { BaseDrawing } from "@humanity/shared/card-looks/webgl.ts";

const fontOf = ({ weight, size, family }: typeof NAME | typeof STATUS) => `${weight} ${size}px "${family}", sans-serif`;

/** Loads the card's type from the page's own font faces; without them the words are set in its sans-serif. */
export async function loadWordFonts(): Promise<void> {
  await Promise.all([NAME, STATUS].map((type) => document.fonts.load(fontOf(type)))).catch(() => undefined);
}

/** `text`, cut short with an ellipsis where it would run past `room` dp. */
function fit(ctx: CanvasRenderingContext2D, text: string, room: number): string {
  if (ctx.measureText(text).width <= room) return text;
  let cut = text;
  while (cut.length > 1 && ctx.measureText(`${cut}\u2026`).width > room) cut = cut.slice(0, -1);
  return `${cut}\u2026`;
}

/** Draws the name, and the status under it where there is one, at whatever size the card is drawn. */
export function cardWordsBase(name: string, status: string | null): BaseDrawing {
  return (width, height) => {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (ctx === null) throw new Error("no 2d context");
    ctx.fillStyle = DARK_THEME.BgSurfaceMain;
    ctx.fillRect(0, 0, width, height);
    ctx.scale(height / CARD_HEIGHT, height / CARD_HEIGHT);
    ctx.fillStyle = DARK_THEME.FgPrimary;
    ctx.font = fontOf(NAME);
    ctx.fillText(fit(ctx, name, NAME_ROOM), NAME.left, NAME.baseline);
    if (status === null) return canvas;
    ctx.font = fontOf(STATUS);
    ctx.globalAlpha = INK.status;
    ctx.fillText(status.toUpperCase(), STATUS.left, STATUS.baseline);
    return canvas;
  };
}
