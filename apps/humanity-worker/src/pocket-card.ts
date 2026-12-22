// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * The product's Pocket card, in the executable that draws it.
 *
 * The host asks for a card's face whenever it is on screen and keeps that
 * render open for as long as it stays there, so the product can redraw in
 * place as often as it likes. That is the whole difference between a card and
 * a picture, and it is what this module exists to use.
 *
 * Drawing goes through `getPocketManager()` rather than `renderer.onRender`
 * directly. The manager owns the single `onRender` slot and routes by card id,
 * so a second card would not silently replace this one, and it keeps a throw
 * or a rejection in the handler from ending the registration and leaving every
 * card blank for the rest of the worker's life.
 *
 * Which face it draws (the blueprint while the card is not set up, the
 * materials card where the host draws materials, the flat card otherwise) is
 * `@humanity/shared/pocket/card-face.ts`'s call; this module feeds it what it
 * knows and sends what it picks. The same faces are what the approval sheet's
 * static faces are generated from.
 */
import { progressOf } from "@humanity/shared/card-looks/look.ts";
import type { RendererNode } from "@humanity/shared/renderer/index.ts";
import type { PocketFace, PocketFaceState } from "@humanity/shared/pocket/humanity-face.ts";
import { blueprintFace, cardFaceKind, flatFace, materialsFace } from "@humanity/shared/pocket/card-face.ts";
import { readPocketFaceOverride } from "@humanity/shared/pocket/pocket-face-override.ts";
import {
  clearPocketFaceHint,
  readPocketFaceHint,
  sameFace,
  writePocketFaceHint,
} from "@humanity/shared/pocket/pocket-face-hint.ts";
import { readLastFill, writeLastFill } from "@humanity/shared/pocket/pocket-last-fill.ts";
import { getPocketManager } from "@humanity/shared/chain/host-api.ts";
import { DEBUG_PANEL } from "@humanity/shared/config/debug-panel.ts";
import { POCKET_CARD_ID } from "@humanity/shared/pocket/pocket-card-link.ts";
import { loggerFor } from "@humanity/shared/logging/logger.ts";
import { runFlow } from "@humanity/shared/telemetry/flow.ts";
import { withTimeout } from "@humanity/shared/utils/with-timeout.ts";

import type { CardArtSource } from "./card-art.ts";

const logger = loggerFor("worker", "pocket");

/**
 * How often the card re-reads the standing behind it while it is on screen.
 *
 * The face is the SPA's card drawn natively, so there is nothing on it to
 * count down; what can change is the person's standing, on the order of
 * games. A minute is plenty, and the host stores every face it is sent, so
 * faster would only be writes.
 */
const REFRESH_INTERVAL_MS = 60_000;

/**
 * How often a card on screen looks for what the app wrote for it: the face of
 * the app's latest card read (`pocket-face-hint.ts`), and in a debug build a
 * standing the debug panel simulated.
 *
 * Product storage has no change notification, so a card on screen polls it: a
 * registration or a name claim the app has just seen should reach the card
 * before the person looks up from the phone, not on the next minute's read. A
 * read of a local key or two every two seconds costs nothing a person could
 * notice, and nothing is sent unless the face changes.
 */
const STORAGE_POLL_INTERVAL_MS = 2_000;

/**
 * How long the card waits for the host to say whether it draws materials
 * before drawing flat. A host answers at once from its own state; one that
 * has not answered by now is treated as one that does not.
 */
const MATERIALS_ANSWER_MS = 2_000;

/**
 * How long the card art may take before the card is drawn flat meanwhile.
 * Until then the host keeps the face it last showed (the materials card from
 * last time, or the blueprint of a card just added), so a slow canvas (over a
 * second on a phone whose worker is busy with its first reads) shows no flat
 * frame. Art that lands later still replaces the flat face.
 */
const ART_DEADLINE_MS = 10_000;

/**
 * How long a card whose materials the host reported falling back is drawn
 * flat before a new render tries them again. A missing material can be a
 * fetch that failed offline as well as one that expired, and on iOS the
 * worker lives for the whole session; a host that keeps failing only reports
 * it again, so the card spends at most a blueprint's moment per try.
 */
const MATERIALS_RETRY_MS = 10 * 60_000;

/**
 * The stripe's fill, eased one frame at a time. The render vocabulary has no
 * animation, so a smooth fill is the worker sending successive trees; the host
 * decodes, redraws and keeps every one, so it is a short burst (0.9s at about
 * 16 frames a second) and only when the fill has somewhere to go. It starts
 * from the share the card last drew (`pocket-last-fill.ts`), which is the face
 * the host is already showing: an unchanged standing does not move, progress
 * made off screen fills in from where the person last saw it, and a card that
 * has never drawn a stripe fills in from empty.
 */
const FILL_DURATION_MS = 900;
const FILL_FRAME_MS = 60;

/** Fast out of the gate, settling into place, like the app card's fill. */
function easeOutCubic(t: number): number {
  return 1 - (1 - t) ** 3;
}

/**
 * One read of what the card shows. `face` is null for a card that is not set
 * up (the person has not shared who they are, or has no account for the
 * game): a read like any other, which replaces what is shown and is drawn as
 * the blueprint. `floor` marks a read that failed, whose `face` is not drawn:
 * it never replaces a face from a read that worked, and is drawn as the
 * blueprint only while there is nothing better.
 */
export interface CardRead {
  face: PocketFace | null;
  floor: boolean;
}

export interface PocketCardDeps {
  /** What to draw: who the person is and where they stand, re-read on each refresh. */
  resolveFace(): Promise<CardRead>;
  /** Drawing the card with materials, where the host can (`@humanity/shared/card-looks/layers.ts`). */
  materials?: CardMaterials;
}

export interface CardMaterials {
  /** Whether the host draws materials. Asked once, when the renderer starts. */
  supported(): Promise<boolean>;
  /** The face's art as mask images, or null to draw it flat. */
  art: CardArtSource;
  /**
   * Listens for the host's reports of a `Materials` node it drew plain
   * instead (`renderer.failureSubscribe`): a material missing from Bulletin or
   * expired, one it could not check or compile, or a host that cannot draw
   * them after all. Returns the unsubscribe. A host without the stream never
   * calls `onFallback`.
   */
  fallbacks?(onFallback: (report: MaterialsFallback) => void): () => void;
}

/** A host's report that a `Materials` node in one of this product's bodies fell back. */
export interface MaterialsFallback {
  /** Where the body lives: `PocketCard` with its card id for a Pocket face. */
  context: { tag: string; value?: unknown };
  /** The material that failed, when the failure belongs to one. */
  material?: string;
  reason: string;
}

/** Whether `report` is about this product's Pocket card face. */
function isOurCard({ context }: MaterialsFallback): boolean {
  return context.tag === "PocketCard" && (context.value as { cardId?: string } | undefined)?.cardId === POCKET_CARD_ID;
}

export interface PocketCardRenderer {
  start(): Promise<void>;
  stop(): void;
}

export function createPocketCardRenderer(deps: PocketCardDeps): PocketCardRenderer {
  let card: { unsubscribe(): void } | null = null;
  let stopFallbacks: (() => void) | null = null;

  return {
    async start() {
      const pocket = await getPocketManager();
      if (pocket == null) {
        // A host with no Pocket surface draws whatever static face the card
        // was added with. That is a narrower product, not a broken one.
        logger.info("no pocket surface on this host; the card stays static");
        return;
      }

      // A host that cannot read a Materials node refuses the whole tree, so
      // materials are drawn only where the host says it draws them. No answer
      // in time is a no: the card registers below this, and must not wait on it.
      const materials =
        deps.materials != null &&
        (await withTimeout(deps.materials.supported(), MATERIALS_ANSWER_MS, "materials question").catch(() => false))
          ? deps.materials
          : null;
      logger.info("pocket card materials {state}", { state: materials == null ? "off" : "on" });

      // A host that reports the card's materials falling back draws the
      // blueprint under them, which promises a card that is not coming: from
      // the first report on the card is drawn flat, and a render opened
      // `MATERIALS_RETRY_MS` later tries the materials again. The host repeats
      // a failure every time it draws the tree, so repeats change nothing.
      let failedAt: number | null = null;
      const materialsFailed = () => failedAt != null && Date.now() - failedAt < MATERIALS_RETRY_MS;
      const openPaints = new Set<() => void>();
      stopFallbacks =
        materials?.fallbacks?.((report) => {
          if (!isOurCard(report) || materialsFailed()) return;
          logger.warn("pocket card materials fell back ({reason}, material {material}); drawing it flat", {
            reason: report.reason,
            material: report.material ?? "none",
          });
          failedAt = Date.now();
          for (const repaint of openPaints) repaint();
        }) ?? null;

      // The handler may return a promise, and the manager holds the race: a
      // cleanup that resolves after the card has already left runs at once.
      card = pocket.drawCard(POCKET_CARD_ID, async (send) => {
        logger.info("drawing pocket card {cardId}", { cardId: POCKET_CARD_ID });

        // When the read behind `face` started: the app's hint and the worker's
        // own read replace each other in that order, so the later read wins.
        let faceReadAt = 0;
        // Whether what is drawn stands for a failed read: drawn only while
        // there is nothing better, never stored, and replaced by the first
        // read that works.
        let onFloor = false;
        let released = false;
        // A card coming back on screen may have been off it for hours, and the
        // chain read behind a face takes seconds. The newest stored face, if
        // there is one, is drawn at once; the worker's own read follows it.
        const ownStartedAt = Date.now();
        // The first draw after the card comes on screen is the flow; a
        // `floor` read failed, and a card not set up drew no standing.
        const own = runFlow("pocket.render", () => deps.resolveFace(), {
          outcome: ({ face, floor }) => ({ kind: face?.state.stage ?? (floor ? "failed" : "not-set-up"), ok: !floor }),
        });
        // Caught here so a rejection during the awaits below is never unhandled.
        own.catch(() => undefined);
        const firstHint = await readPocketFaceHint();
        // Null while the card is not set up, which draws the blueprint.
        let face: PocketFace | null;
        // The key holds the newest face either side has read, so the next
        // render starts from it, never from an older one. A card not set up
        // clears it, so the next render does not start from someone's card.
        const keep = (next: PocketFace | null, readAt: number) => {
          void (next == null ? clearPocketFaceHint(readAt) : writePocketFaceHint({ face: next, readAt }));
        };
        if (firstHint == null) {
          const read = await own;
          face = read.floor ? null : read.face;
          onFloor = read.floor;
          faceReadAt = read.floor ? 0 : ownStartedAt;
          if (!read.floor) keep(face, ownStartedAt);
        } else {
          face = firstHint.face;
          faceReadAt = firstHint.readAt;
        }
        /** Takes a read of the worker's own that started at `startedAt`, unless
         *  something newer is drawn or the read failed with a real face shown. */
        const takeOwn = (read: CardRead, startedAt: number): boolean => {
          if (read.floor) {
            if (!onFloor) return false;
          } else {
            if (startedAt < faceReadAt) return false;
            faceReadAt = startedAt;
            keep(read.face, startedAt);
          }
          onFloor = read.floor;
          const next = read.floor ? null : read.face;
          if (next === face || (next != null && face != null && sameFace(next, face))) return false;
          face = next;
          return true;
        };
        let override: PocketFaceState | null = DEBUG_PANEL ? await readPocketFaceOverride() : null;
        // The share the card shows now, and the frame timer easing it towards the standing's.
        let storedFill = (await readLastFill()) ?? 0;
        let shownFill = storedFill;
        let tween: NodeJS.Timeout | undefined;
        // Keeps the share the host's cached face will show, written only when it changes.
        const settle = (share: number) => {
          shownFill = share;
          if (share === storedFill) return;
          storedFill = share;
          void writeLastFill(share);
        };

        // Bumped on every paint, so art that lands after a newer paint is dropped.
        let painted = 0;

        // Whether the blueprint is what the host was last sent: it is the same
        // for everyone, so it is never sent twice in a row.
        let onBlueprint = false;
        const sendFace = (node: RendererNode, blueprint = false) => {
          if (blueprint && onBlueprint) return;
          onBlueprint = blueprint;
          send(node);
        };

        const paint = () => {
          // A read that lands after the card left draws nothing.
          if (released) return;
          // A simulated standing is a card to draw, set up or not.
          const current = override == null ? face : { name: face?.name ?? "Your card", state: override };
          clearTimeout(tween);
          const token = ++painted;
          const kind = cardFaceKind({ face: current, hostDrawsMaterials: materials != null, materialsFailed: materialsFailed() });
          if (current == null || kind === "blueprint") {
            settle(0);
            sendFace(blueprintFace(), true);
            return;
          }
          const state = current.state;
          if (kind === "materials" && materials != null) {
            // Drawn at its standing at once. The line's length is a material
            // argument, but every frame of an ease would send the whole face
            // again, its inline art included, for the host to decode and keep.
            settle(state.stage === "candidate" ? progressOf(state.score, state.threshold) : 0);
            const startedAt = Date.now();
            // Art that never lands would leave the card on its old face, so a
            // very late one draws the flat face until it does.
            const deadline = setTimeout(() => {
              if (released || token !== painted) return;
              logger.warn("card art not drawn in {ms} ms, drawing flat until it is", { ms: ART_DEADLINE_MS });
              sendFace(flatFace(current));
            }, ART_DEADLINE_MS);
            void materials
              .art(current)
              .catch((error: unknown) => {
                logger.warn("card art failed, drawing flat: {error}", { error: String(error) });
                return null;
              })
              .then((art) => {
                clearTimeout(deadline);
                if (released || token !== painted) return;
                logger.debug("card art ready in {elapsedMs} ms", { elapsedMs: Date.now() - startedAt });
                sendFace(art === null ? flatFace(current) : materialsFace(current, art));
              })
              .catch((error: unknown) => {
                logger.warn("card face not sent: {error}", { error: String(error) });
              });
            return;
          }
          if (state.stage !== "candidate") {
            // No stripe on this face, and that is what the host will show next time.
            settle(0);
            sendFace(flatFace(current));
            return;
          }
          const target = progressOf(state.score, state.threshold);
          const from = shownFill;
          if (from === target) {
            sendFace(flatFace(current));
            return;
          }
          const frames = Math.max(1, Math.round(FILL_DURATION_MS / FILL_FRAME_MS));
          const frame = (step: number) => {
            shownFill = from + (target - from) * easeOutCubic(step / frames);
            if (step >= frames) {
              settle(target);
              sendFace(flatFace(current));
              return;
            }
            sendFace(flatFace({ ...current, fill: shownFill }));
            tween = setTimeout(() => frame(step + 1), FILL_FRAME_MS);
          };
          frame(1);
        };

        openPaints.add(paint);
        paint();
        if (firstHint != null) {
          own
            .then((read) => {
              if (!released && takeOwn(read, ownStartedAt)) paint();
            })
            .catch((error: unknown) => {
              logger.warn("pocket card first read failed: {error}", { error: String(error) });
            });
        }
        const refresh = setInterval(() => {
          const startedAt = Date.now();
          deps
            .resolveFace()
            .then((read) => {
              if (!released && takeOwn(read, startedAt)) paint();
            })
            .catch((error: unknown) => {
              logger.warn("pocket card refresh failed: {error}", { error: String(error) });
            });
        }, REFRESH_INTERVAL_MS);
        // Repaints only on a change: the host stores every face it is sent.
        const poll = setInterval(() => {
          readPocketFaceHint()
            .then((hint) => {
              // Equal is taken too: the app's name overlay can change the face
              // twice within one card read, and both writes carry its time.
              if (released || hint == null || hint.readAt < faceReadAt) return;
              faceReadAt = hint.readAt;
              onFloor = false;
              if (face != null && sameFace(hint.face, face)) return;
              face = hint.face;
              logger.info("pocket card drawing a newer stored read {kind}", { kind: hint.face.state.stage });
              paint();
            })
            .catch((error: unknown) => {
              logger.warn("pocket card hint read failed: {error}", { error: String(error) });
            });
          if (!DEBUG_PANEL) return;
          readPocketFaceOverride()
            .then((next) => {
              if (JSON.stringify(next) === JSON.stringify(override)) return;
              override = next;
              logger.info("pocket card drawing simulated standing {kind}", { kind: next?.stage ?? "none" });
              paint();
            })
            .catch((error: unknown) => {
              logger.warn("pocket card override read failed: {error}", { error: String(error) });
            });
        }, STORAGE_POLL_INTERVAL_MS);

        // Returned to the host, which calls it when the card leaves the
        // screen. Without this the timers outlive the card and keep sending
        // faces into a render nobody is watching.
        return () => {
          released = true;
          openPaints.delete(paint);
          clearInterval(refresh);
          clearInterval(poll);
          clearTimeout(tween);
          // Left mid-fill, the host keeps the frame it had; the next fill starts there.
          settle(shownFill);
          logger.info("pocket card {cardId} released", { cardId: POCKET_CARD_ID });
        };
      });

      logger.info("pocket card renderer registered");
    },
    stop() {
      card?.unsubscribe();
      card = null;
      stopFallbacks?.();
      stopFallbacks = null;
    },
  };
}
