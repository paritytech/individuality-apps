// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import {
  communicationKeyRecord, freshCommunicationKey, type RegisterOptions, type RegisterResult, type SignUpFlowChain,
} from "@individuality/sign-up";
import { COMMUNICATION_KEY_KEY } from "@individuality/shared-records";
import type { GameRegistrationCapabilities } from "@parity/product-sdk-individuality";
import { getHostLocalStorage } from "@humanity/shared/chain/host-api.ts";
import { describeError } from "@humanity/shared/chain/error-detail.ts";
import type { FlowRun } from "@humanity/shared/telemetry/flow.ts";
import { guardedAccountSigner, withGameAccountSubmission } from "./game-account-submission.ts";
import { ownGameRegistration, readBlockingGameRegistration } from "./game-registration-read.ts";

export type RenewalOutcome = "registered" | "closed" | "manual" | "refused" | "failed" | "unknown" | "pending";
export interface RenewalTarget {
  index: number;
  ends: number;
  signal: AbortSignal;
}

interface WeeklyRequest {
  index: number;
  key: string;
  options?: RegisterOptions;
  automatic?: { target: RenewalTarget; nameLinked: () => Promise<boolean>; flow: FlowRun };
}

export async function submitWeeklyRegistration(
  chain: SignUpFlowChain, host: GameRegistrationCapabilities, request: WeeklyRequest,
): Promise<{ outcome: RenewalOutcome; result?: RegisterResult; detail?: string }> {
  const { index, key, options, automatic } = request;
  const account = host.account.address;
  const marker = key + "." + index;
  let signing = false;
  let released = false;
  let reserved = false;
  let stopped: RenewalOutcome | undefined;
  try {
    return await withGameAccountSubmission(account, async (signal) => {
      const store = await getHostLocalStorage();
      if (!store) return { outcome: "manual" };
      const attempt = Date.now();
      const expectedRoute = automatic ? "returning" : options?.preparedRoute;
      const readSeat = () => chain.seat(account, { litePerson: expectedRoute === "free" });
      let closesAt = Infinity;
      const check = async (seat: Awaited<ReturnType<typeof readSeat>>, ownAttempt?: number): Promise<RenewalOutcome | undefined> => {
        const [game, player, pending] = await Promise.all([
          chain.game(), chain.player(account), readBlockingGameRegistration(index, ownAttempt),
        ]);
        signal.throwIfAborted();
        if (!game || !Number.isFinite(game.registration_ends)) return "manual";
        closesAt = Math.min(game.registration_ends, automatic?.target.ends ?? Infinity) * 1000;
        if (seat.requirement.gameIndex !== index || !seat.open || game.index !== index ||
            game.state.type !== "Registration" ||
            Date.now() >= closesAt) return "closed";
        if (player?.registered || seat.registered) return "registered";
        if (pending) return "pending";
        // A free seat that lost its bind must go back to preparation. The
        // SDK can otherwise bind it inside register(), before the sign-up.
        if (!seat.ready || seat.path !== expectedRoute) return "manual";
        if (automatic && document.visibilityState !== "visible") return "manual";
      };
      automatic?.flow.stage("seat");
      const seat = await readSeat();
      const blocked = await check(seat);
      if (blocked) return { outcome: blocked };
      if (await store.readJSON(marker) !== null) return { outcome: "pending" };
      if (automatic && (await store.readJSON(key + "." + (index - 1)) !== true ||
          await store.readJSON(marker + ".prompted") !== null)) return { outcome: "manual" };
      signal.throwIfAborted();
      if (automatic && !await automatic.nameLinked()) return { outcome: "manual" };
      signal.throwIfAborted();
      automatic?.flow.stage("prepare");
      const communication = freshCommunicationKey();
      // Advertise this attempt to the other product. Only the permanent
      // per-game release marker below prevents a second Humanity submission.
      const record = (phase: "registering" | "registered" | "sent") =>
        ownGameRegistration.write({ gameIndex: index, attempt, surface: "humanity", at: Date.now(), phase });
      await record("registering");
      const stillOpen = async () => {
        stopped = await check(await readSeat(), attempt);
        if (stopped) throw new Error("Weekly registration is no longer available");
      };
      let confirmed = false;
      try {
        signal.throwIfAborted();
        const result = await chain.register({
          ...host,
          submit: async (tx, signer, submitOptions) => {
            const guarded = guardedAccountSigner(signer, signal, async () => {
              if (signing) throw new Error("Weekly signature already requested");
              signing = true;
              await stillOpen();
              await store.writeJSON(marker + ".prompted", true);
              await stillOpen();
              automatic?.flow.stage("sign");
            }, async () => {
              // Never clear this marker. A reload cannot tell whether signed
              // bytes reached the pool, even when the player has no seat yet.
              await stillOpen();
              await store.writeJSON(marker, true);
              reserved = true;
              signal.throwIfAborted();
              // Only the reserved submission may write the shared key slot.
              await store.writeJSON(COMMUNICATION_KEY_KEY, communicationKeyRecord(index, communication));
              signal.throwIfAborted();
              if (automatic && document.visibilityState !== "visible") {
                stopped = "manual";
                throw new Error("Registration left the foreground");
              }
              if (Date.now() >= closesAt) {
                stopped = "closed";
                throw new Error("Registration closed while saving the sign-up");
              }
              released = true;
            });
            return host.submit(tx, guarded, { ...submitOptions, signal });
          },
        }, communication.publicKey, {
          ...options, signal, seat,
          onBroadcast: () => {
            if (signal.aborted) return;
            automatic?.flow.stage("settle");
            options?.onBroadcast?.();
          },
        });
        signal.throwIfAborted();
        if (stopped) return { outcome: stopped };
        if (result.ok) {
          confirmed = released;
          return confirmed ? { outcome: "registered", result } : { outcome: "pending" };
        }
        if (reserved) return { outcome: "unknown", result, detail: result.error };
        if (result.code === "SigningRejected") return { outcome: "refused", result };
        if (result.code === "NoRegistration" || result.error === "NoRegistration") return { outcome: "closed", result };
        return { outcome: result.landingUnknown ? "unknown" : "failed", result, detail: result.error };
      } finally {
        // Cross-product status is advisory. A terminated tab leaves its
        // short-lived record to expire under the shared record contract.
        if (!signal.aborted) {
          if (released) await record(confirmed ? "registered" : "sent");
          else await ownGameRegistration.write(null);
        }
      }
    }, automatic?.target.signal ?? options?.signal);
  } catch (error) {
    const outcome = stopped ?? (reserved ? "unknown" : "failed");
    return { outcome, detail: describeError(error) };
  }
}
