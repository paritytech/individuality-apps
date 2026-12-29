// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import { useEffect, useMemo } from "react";

import {
  deriveHumanityCardState,
} from "@humanity/shared/card/humanity-card-state.ts";
import type { ResolvedHumanityCard } from "@humanity/shared/card/humanity-card-data.ts";
import type { HumanityCardQueryWithFinalized } from "@features/card/hooks/use-humanity-card.ts";
import { DEBUG_PANEL } from "@humanity/shared/config/debug-panel.ts";

import { scenarioSnapshot, scenarioStage } from "./debug-scenarios.ts";
import { useDebugStore } from "./debug-store.ts";
import { setDebugContext } from "@humanity/shared/telemetry/app-context.ts";

const DEBUG_ACCOUNT = "5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY";
const DEBUG_PLAYER = "5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty";

export function useDebugCardOverride(query: HumanityCardQueryWithFinalized): HumanityCardQueryWithFinalized {
  const scenario = useDebugStore((state) => state.scenario);
  const candidateProgress = useDebugStore((state) => state.candidateProgress);
  const memberWeeks = useDebugStore((state) => state.memberWeeks);
  const tenureGames = useDebugStore((state) => state.tenureGames);
  useEffect(() => setDebugContext(DEBUG_PANEL ? scenario : null), [scenario]);

  return useMemo(() => {
    if (!DEBUG_PANEL || scenario == null) return query;

    const snapshot = scenarioSnapshot(scenario, candidateProgress, memberWeeks, tenureGames);
    const liveCard = query.data?.kind === "card" ? query.data : null;
    const card: ResolvedHumanityCard = {
      kind: "card",
      usernameUpgradeSupported: liveCard?.usernameUpgradeSupported === true,
      // A numbered username for every state before Membership: a bare name
      // is what upgrading grants, and finishing is precisely the stage that
      // has not been granted it yet.
      primaryUsername:
        liveCard?.primaryUsername ??
        (scenario === "devicehood" || scenarioStage(scenario) === "finishing"
          ? "debug.42"
          : "debug.polkadot"),
      accountAddress: liveCard?.accountAddress ?? DEBUG_ACCOUNT,
      ownerAccount: liveCard?.ownerAccount ?? DEBUG_ACCOUNT,
      participant: snapshot.chain.row?.participant ?? null,
      // Scenarios drive the state machine, not the Devicehood record; the
      // live one survives so its panel rows keep showing the real chain. The
      // ring standings are the same deal: the scenario's `chain.ring` and
      // `devicehoodRing` steer the state, while these rows keep reporting
      // the real person.
      devicehood: liveCard?.devicehood ?? null,
      membershipStanding: liveCard?.membershipStanding ?? null,
      devicehoodRing: liveCard?.devicehoodRing ?? null,
      deviceKeyCheck: liveCard?.deviceKeyCheck ?? null,
      state: deriveHumanityCardState(snapshot),
      playerIdentities: liveCard?.playerIdentities ?? {
        accountAddress: DEBUG_PLAYER,
      },
      snapshot,
    };
    return { data: card, error: null, isPending: false, finalizedData: query.finalizedData };
  }, [scenario, candidateProgress, memberWeeks, tenureGames, query.data, query.error, query.isPending, query.finalizedData, query.signedInCard, query.signedInAt]);
}
