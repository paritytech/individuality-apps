// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/** Follow material support for one on-screen card. A renderer failure restores its plain face. */
import { getTruApi } from "@humanity/shared/chain/host-api.ts";
import { loggerFor } from "@humanity/shared/logging/logger.ts";
import { POCKET_CARD_ID } from "@humanity/shared/pocket/pocket-card-link.ts";
import { MATERIAL_IDS } from "./material-ids.ts";

export type PaperInk = "BgSurfaceMain" | "FgPrimary";
const ids = new Set<string>(Object.values(MATERIAL_IDS));
const logger = loggerFor("worker", "pocket");

export function watchMaterialSupport(change: (ink: PaperInk | null) => void): () => void {
  let stopped = false;
  let failed = false;
  const subscriptions: { unsubscribe(): void }[] = [];
  const fallback = () => {
    if (stopped || failed) return;
    failed = true;
    change(null);
  };

  async function subscribe() {
    const api = await getTruApi();
    if (!api || stopped) return;
    const support = await api.system.featureSupported({ tag: "Materials", value: { formatVersion: 1, features: [] } });
    if (stopped || !support.isOk() || !support.value.supported) return;

    subscriptions.push(api.renderer.failureSubscribe().subscribe({
      next(failure) {
        if (failure.context.tag !== "PocketCard" || failure.context.value.cardId !== POCKET_CARD_ID) return;
        if (failure.material !== undefined && !ids.has(failure.material)) return;
        logger.warn("pocket material fell back at node {node}: {reason}", { node: failure.node, reason: failure.reason });
        fallback();
      },
      error: fallback,
      complete: fallback,
    }));
    // The shader's paper stays light in every theme. Choose the token that draws dark ink.
    if (failed) return;
    let ink: PaperInk = "BgSurfaceMain";
    let lastInk: PaperInk | null = null;
    const drawInk = () => {
      if (stopped || failed || ink === lastInk) return;
      lastInk = ink;
      change(ink);
    };
    subscriptions.push(api.theme.subscribe().subscribe({
      next(theme) {
        ink = theme.variant === "Light" ? "FgPrimary" : "BgSurfaceMain";
        drawInk();
      },
      error: fallback,
      complete: fallback,
    }));
    drawInk();
  }

  void subscribe().catch(fallback);
  return () => {
    stopped = true;
    for (const sub of subscriptions) sub.unsubscribe();
  };
}
