// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { GameSignUp } from "../chain/game-sign-up.ts";
import type { RenewalOutcome } from "../chain/renew-game-registration.ts";
import { describeError } from "@humanity/shared/chain/error-detail.ts";
import { loggerFor } from "@humanity/shared/logging/logger.ts";
import { useForegroundSession } from "@shared/session/foreground-session.ts";
import { isInHost } from "@humanity/shared/chain/connection.ts";

const logger = loggerFor("card", "weekly-renewal");
const NOTES: Record<RenewalOutcome, string | null> = {
  registered: null,
  "already-registered": null,
  pending: "Tap Register to check your place.",
  closed: "Registration has closed for this game.",
  manual: "Tap Register to join this game.",
  refused: "You cancelled the approval. You can still register for this game.",
  failed: "We couldn’t register you this time. Tap Register to try again.",
  unknown: "Tap Register to check your place.",
};

export function useWeeklyRenewal(
  signUp: GameSignUp | null, index: number | undefined, ends: number | undefined,
  eligible: boolean, otherRegistration: boolean, owner: string | null,
) {
  const queryClient = useQueryClient();
  const [status, setStatus] = useState<{ key: string; outcome: RenewalOutcome | "working" } | null>(null);
  const session = useForegroundSession();
  const key = owner && signUp && index !== undefined ? JSON.stringify([session.id, signUp.registrationKey, owner, index]) : null;
  const tried = useRef(new Set<string>());
  useEffect(() => { tried.current.clear(); }, [session.id]);
  // An attempt owns its lifetime across ordinary re-renders, including the
  // registering record it writes itself. A different game or identity cancels it.
  const controller = useRef<AbortController | null>(null);
  useEffect(() => {
    const visit = new AbortController();
    controller.current = visit;
    const end = () => visit.abort();
    const visibility = () => { if (document.visibilityState === "hidden") end(); };
    document.addEventListener("visibilitychange", visibility);
    window.addEventListener("pagehide", end);
    setStatus(null);
    return () => {
      end();
      document.removeEventListener("visibilitychange", visibility);
      window.removeEventListener("pagehide", end);
    };
  }, [key]);

  useEffect(() => {
    if (!owner || !signUp || !key || index === undefined || ends === undefined || !eligible ||
        otherRegistration || tried.current.has(key) || !isInHost()) return;
    const signal = controller.current!.signal;
    if (signal.aborted || document.visibilityState !== "visible" ||
        Date.now() >= ends * 1000 || signUp.flow.signingUp()) return;
    tried.current.add(key);
    void (async () => {
      setStatus({ key, outcome: "working" });
      const outcome = await signUp.renew({ index, ends, signal });
      if (!signal.aborted) setStatus({ key, outcome });
      void queryClient.invalidateQueries({ queryKey: ["chain", "current-game"] });
      void queryClient.invalidateQueries({ queryKey: ["host", "game-registration"] });
    })().catch((error: unknown) => {
      logger.error("weekly registration could not start: {detail}", { detail: describeError(error) });
      if (!signal.aborted) setStatus({ key, outcome: "failed" });
    });
  }, [signUp, key, owner, index, ends, eligible, otherRegistration, queryClient]);

  const outcome = status?.key === key ? status?.outcome : null;
  return {
    working: outcome === "working",
    note: outcome && outcome !== "working" ? NOTES[outcome] : null,
    clear: () => setStatus(null),
  };
}
