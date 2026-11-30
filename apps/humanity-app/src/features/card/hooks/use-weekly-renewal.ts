// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { GameSignUp } from "../chain/game-sign-up.ts";
import type { RenewalOutcome } from "../chain/renew-game-registration.ts";
import { readGameRegistration } from "../chain/game-registration-read.ts";
import { registrationTurnDependencies, runRegistrationTurn } from "../storage/game-registration-turn.ts";
import { describeError } from "@humanity/shared/chain/error-detail.ts";
import { loggerFor } from "@humanity/shared/logging/logger.ts";
import { isInHost } from "@humanity/shared/chain/connection.ts";

const logger = loggerFor("card", "weekly-renewal");
const NOTES: Record<RenewalOutcome, string | null> = {
  registered: null,
  closed: "Registration has closed for this game.",
  manual: "Tap Register to join this game.",
  refused: "You cancelled the approval. You can still register for this game.",
  failed: "We couldn’t register you this time. Tap Register to try again.",
  unknown: "We’re checking whether you’re registered.",
};

export function useWeeklyRenewal(
  signUp: GameSignUp | null, index: number | undefined, ends: number | undefined,
  eligible: boolean, otherRegistration: boolean,
) {
  const queryClient = useQueryClient();
  const [status, setStatus] = useState<{ key: string; outcome: RenewalOutcome | "working" } | null>(null);
  const key = signUp && index !== undefined ? signUp.registrationKey + "." + index : null;
  const tried = useRef<string | null>(null);
  const ready = signUp?.nameOutcome();
  const nameReady = ready === "linked" || ready === "already-linked";
  // An attempt owns its lifetime across ordinary re-renders, including the
  // registering record it writes itself. A different game or identity cancels it.
  const mayStart = useRef(false);
  useLayoutEffect(() => {
    mayStart.current = eligible && !otherRegistration;
  }, [eligible, otherRegistration]);
  const controller = useRef<AbortController | null>(null);
  useEffect(() => {
    controller.current = new AbortController();
    setStatus(null);
    tried.current = null;
    return () => controller.current?.abort();
  }, [key]);

  useEffect(() => {
    if (!signUp || !key || index === undefined || ends === undefined || !eligible ||
        !nameReady || otherRegistration || tried.current === key || !isInHost()) return;
    const signal = controller.current!.signal;
    const current = () => mayStart.current && !signal.aborted && document.visibilityState === "visible" &&
      Date.now() < ends * 1000 && !signUp.flow.signingUp();
    if (!current()) return;
    tried.current = key;
    void runRegistrationTurn(registrationTurnDependencies(), signUp.registrationKey, index, "automatic", current, async () => {
      const record = await readGameRegistration(Date.now(), true);
      if (!current() || (record?.gameIndex === index && record.phase !== "failed")) return;
      setStatus({ key, outcome: "working" });
      const outcome = await signUp.renew({ index, ends, signal });
      if (!signal.aborted) setStatus({ key, outcome });
      void queryClient.invalidateQueries({ queryKey: ["chain", "current-game"] });
      void queryClient.invalidateQueries({ queryKey: ["host", "game-registration"] });
    }).catch((error: unknown) => {
      logger.error("weekly registration could not start: {detail}", { detail: describeError(error) });
      if (!signal.aborted) setStatus({ key, outcome: "failed" });
    });
  }, [signUp, key, index, ends, eligible, nameReady, otherRegistration, queryClient]);

  const outcome = status?.key === key ? status?.outcome : null;
  return {
    working: outcome === "working",
    note: outcome && outcome !== "working" ? NOTES[outcome] : null,
    clear: () => setStatus(null),
  };
}
