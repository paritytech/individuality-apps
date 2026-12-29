// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * The player's choice on the weekly games while a debug scenario is picked.
 *
 * A scenario is a standing and the choice that goes with it (skipping at
 * risk, opted out, no choice on record), so while one is picked the home
 * reads the scenario's choice in place of the stored one. An act from the
 * home (Play after all, Take part again, a skip, an opt-out) moves the
 * simulated choice, and writes nothing: the real record is the player's.
 * Picking another scenario starts from that scenario's choice again.
 */
import { useState } from "react";
import type { Participation, ParticipationAct } from "@individuality/shared-records";

import type { ParticipationControl } from "@features/card/hooks/use-participation.ts";
import { DEBUG_PANEL } from "@humanity/shared/config/debug-panel.ts";

import { scenarioChoice, type DebugScenarioId } from "./debug-scenarios.ts";
import { useDebugStore } from "./debug-store.ts";

function after(act: ParticipationAct): Participation {
  if (typeof act === "object") return { state: "skipping" };
  return act === "opt-out" ? { state: "opted-out" } : { state: "taking-part", game: "none" };
}

export function useDebugChoice(control: ParticipationControl): ParticipationControl {
  const scenario = useDebugStore((state) => state.scenario);
  const [acted, setActed] = useState<{ scenario: DebugScenarioId; choice: Participation } | null>(null);
  // Another scenario starts from its own choice, and so does this one when it is picked again.
  if (acted !== null && acted.scenario !== scenario) setActed(null);
  if (!DEBUG_PANEL || scenario == null) return control;
  return {
    standing: acted?.scenario === scenario ? acted.choice : scenarioChoice(scenario),
    act: (act) => {
      setActed({ scenario, choice: after(act) });
      return Promise.resolve(true);
    },
    acting: false,
    error: null,
  };
}
