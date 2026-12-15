// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Wires the real host handles into {@link PocketCardDeps}. This is the only
 * module in this package that talks to the container, which is what keeps
 * the renderer (`pocket-card.ts`) testable without one. The card it draws is
 * read exactly as the app's card reads it (`readHumanityCard` under
 * `runBoundedChainRead`), so the Pocket face can never show a state the
 * in-app card does not.
 */
import { CHAIN_READ_TIMEOUT_MS, runBoundedChainRead } from "@humanity/shared/chain/bounded-read.ts";
import { getPeopleClient } from "@humanity/shared/chain/client.ts";
import type { ResolvedHumanityCard } from "@humanity/shared/card/humanity-card-data.ts";
import { linkedCardIdentity } from "@humanity/shared/card/linked-card-identity.ts";
import {
  readHumanityCard,
  type HumanityCardResult,
} from "@humanity/shared/card/read-humanity-card.ts";
import {
  getGameAccountDiagnostics,
  resolveGameAccountAddress,
} from "@humanity/shared/identity/game-account.ts";
import {
  parseHumanityUserId,
  resolveHumanityUserId,
  type HumanityUserId,
} from "@humanity/shared/identity/humanity-user-id.ts";
import { pocketFaceOf } from "@humanity/shared/pocket/pocket-face-state.ts";
import { loggerFor } from "@humanity/shared/logging/logger.ts";
import { withTimeout } from "@humanity/shared/utils/with-timeout.ts";
import { setIdentityContext } from "@humanity/shared/telemetry/app-context.ts";
import { getTruApi } from "@humanity/shared/chain/host-api.ts";

import { createCardArt } from "./card-art.ts";
import type { CardRead, MaterialsFallback, PocketCardDeps } from "./pocket-card.ts";

const logger = loggerFor("worker", "host-deps");

/** The person's card, read exactly as the app's card reads it; `null` when
 *  they have not shared their identity with this product. A host that timed
 *  out or threw on the game account is a failed read, not a person with no
 *  account: it throws, so the card keeps what it shows instead of going back
 *  to its blueprint. */
function readOwnCard(
  signal: AbortSignal,
): Promise<{ identity: HumanityUserId; card: HumanityCardResult } | null> {
  return runBoundedChainRead(signal, async (childSignal) => {
    const identity = await resolveHumanityUserId();
    if (identity == null) return null;
    const gameAccount = await resolveGameAccountAddress();
    const outcome = gameAccount == null ? getGameAccountDiagnostics()?.outcome : undefined;
    if (outcome === "timeout" || outcome === "threw") {
      throw new Error(`The host's game account answer failed (${outcome}).`);
    }
    const card = await readHumanityCard({
      identity,
      gameAccount,
      signal: childSignal,
    });
    return { identity, card };
  });
}

/**
 * The card's name with a full-username claim read at the best block, as the
 * app's card shows it (`useUsernameUpgradeOverlay`): the Pocket card drops
 * the suffix as soon as the claim is in a block, not a finalized read later.
 * The app hands its overlaid face over too, but this worker's own minute read
 * would draw the finalized name back over it. A claim dropped before finality
 * leaves best as well. A failed read keeps the finalized name.
 */
async function nameAtBest(card: ResolvedHumanityCard, identity: HumanityUserId): Promise<string> {
  const owner = card.accountAddress;
  if (card.snapshot.isUpgradedIdentity || owner == null) return card.primaryUsername;
  try {
    const { api } = await getPeopleClient();
    const consumer = await withTimeout(
      api.query.Resources.Consumers.getValue(owner, { at: "best" }),
      CHAIN_READ_TIMEOUT_MS,
      "Timed out reading the name at the best block.",
    );
    const base = parseHumanityUserId(card.primaryUsername) ?? identity;
    const linked = linkedCardIdentity(base, consumer?.full_username);
    return linked.isUpgraded ? linked.primaryUsername : card.primaryUsername;
  } catch (error) {
    logger.warning("best-block name read failed; drawing the finalized name: {error}", { error });
    return card.primaryUsername;
  }
}

/**
 * The card's face from the same read as the app's card (the name at best,
 * `nameAtBest`). No shared identity or no account for the game is a card not
 * set up (`face: null`), and a failed or timed-out read is a `floor`; the card
 * draws its blueprint for both. Never throws, so the face keeps drawing on its
 * next refresh.
 */
async function loadFaceCard(): Promise<CardRead> {
  try {
    const read = await readOwnCard(new AbortController().signal);
    if (read == null) return { face: null, floor: false };
    setIdentityContext(read.identity);
    if (read.card.kind !== "card") return { face: null, floor: false };
    const { state } = pocketFaceOf(read.card);
    return { face: { name: await nameAtBest(read.card, read.identity), state }, floor: false };
  } catch (error) {
    logger.warning("card read failed; the card keeps what it shows: {error}", { error });
    return { face: null, floor: true };
  }
}

/**
 * What the Pocket card draws.
 *
 * The name is the one the app's card shows: the card read's, which follows a
 * claimed full username as soon as the claim is finalized, while the host may
 * keep answering with the lite name for the rest of its session. The state is
 * the app card's own (`readOwnCard`, mapped by `pocketFaceOf`, which the app
 * uses for the face it hands over), so the Pocket face and the in-app card
 * agree. See `loadFaceCard` for the reads that draw the blueprint.
 */
export function createPocketCardDeps(): PocketCardDeps {
  return {
    resolveFace: loadFaceCard,
    materials: { supported: hostDrawsMaterials, art: createCardArt(), fallbacks: materialsFallbacks },
  };
}

/**
 * The host's reports of `Materials` nodes it drew plain, for as long as the
 * worker runs. A host built before the stream answers it with an error, which
 * is the same as no reports: the card keeps its materials.
 */
function materialsFallbacks(onFallback: (report: MaterialsFallback) => void): () => void {
  let subscription: { unsubscribe(): void } | null = null;
  let stopped = false;
  void getTruApi()
    .then((truApi) => {
      if (truApi == null || stopped) return;
      subscription = truApi.renderer.failureSubscribe().subscribe({
        next: (report) => onFallback(report),
        error: (error: unknown) => {
          logger.info("materials fallback reports unavailable: {error}", { error: String(error) });
        },
      });
    })
    .catch((error: unknown) => {
      logger.info("materials fallback reports unavailable: {error}", { error: String(error) });
    });
  return () => {
    stopped = true;
    subscription?.unsubscribe();
  };
}

/**
 * Whether the host draws materials of format version 1. A host built before
 * materials cannot read the question and answers with an error, which is a
 * no, as is no host at all.
 */
async function hostDrawsMaterials(): Promise<boolean> {
  const truApi = await getTruApi();
  if (truApi == null) return false;
  const answer = await truApi.system.featureSupported({ tag: "Materials", value: { formatVersion: 1, features: [] } });
  return answer.isOk() && answer.value.supported;
}
