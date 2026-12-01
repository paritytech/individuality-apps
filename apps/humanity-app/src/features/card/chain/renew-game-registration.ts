// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import {
  communicationKeyRecord, freshCommunicationKey, type RegisterOptions, type RegisterResult, type SignUpFlowChain,
} from "@individuality/sign-up";
import { COMMUNICATION_KEY_KEY, GAME_REGISTRATION_KEY, type GameRegistration } from "@individuality/shared-records";
import type { GameRegistrationCapabilities } from "@parity/product-sdk-individuality";
import { getHostLocalStorage } from "@humanity/shared/chain/host-api.ts";
import { describeError } from "@humanity/shared/chain/error-detail.ts";
import { recordMutation } from "@features/debug/debug-mutation-journal.ts";
import { loggerFor } from "@humanity/shared/logging/logger.ts";
import type { FlowRun } from "@humanity/shared/telemetry/flow.ts";
import { guardedAccountSigner, untilSubmissionStops, withGameAccountSubmission } from "./game-account-submission.ts";
import { readBlockingGameRegistration } from "./game-registration-read.ts";

const logger = loggerFor("card", "weekly-registration");

export type RenewalOutcome = "registered" | "already-registered" | "closed" | "manual" | "refused" | "failed" | "unknown" | "pending";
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
    return await withGameAccountSubmission(account, async (signal, deadline) => {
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
        if (player?.registered || seat.registered) return "already-registered";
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
      if (automatic && (await store.readJSON(key + "." + (index - 1) + ".submitted") !== true ||
          await store.readJSON(marker + ".prompted") !== null)) return { outcome: "manual" };
      signal.throwIfAborted();
      if (automatic && !await automatic.nameLinked()) return { outcome: "manual" };
      signal.throwIfAborted();
      automatic?.flow.stage("prepare");
      const communication = freshCommunicationKey();
      const pair = communicationKeyRecord(index, communication);
      const mutation = seat.path === "free" ? "Game.sign_up_with_account_lite_invite" : "Game.sign_up_with_account";
      // Advertise this attempt to the other product. Only the permanent
      // per-game release marker below prevents a second Humanity submission.
      // Writes are awaited under this attempt's lock. A host that never
      // acknowledges one must not hold the next lock holder's writes.
      const record = (phase: "registering" | "registered" | "sent") =>
        store.writeJSON(GAME_REGISTRATION_KEY, {
          gameIndex: index, attempt, surface: "humanity", at: Date.now(), phase,
        } satisfies GameRegistration);
      await record("registering");
      const stillOpen = async () => {
        stopped = await check(await readSeat(), attempt);
        if (stopped) throw new Error("Weekly registration is no longer available");
      };
      let confirmed = false;
      let submitted = false;
      const noteSubmission = (stage: "broadcast" | "finalized") => {
        if (submitted) return;
        submitted = true;
        recordMutation(mutation, "submitted", account);
        if (stage === "broadcast") recordMutation(mutation, "unknown", account);
        void store.writeJSON(marker + ".submitted", true).catch((error: unknown) => {
          logger.warning("could not save the weekly registration receipt: {detail}", { detail: describeError(error) });
        });
      };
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
              const now = Date.now();
              logger.info("signing weekly registration with {submissionSecondsLeft}s left and {gameSecondsLeft}s until registration closes", {
                submissionSecondsLeft: Math.max(0, Math.floor((deadline - now) / 1000)),
                gameSecondsLeft: Math.max(0, Math.floor((closesAt - now) / 1000)),
              });
            }, async () => {
              // Never clear this marker. A reload cannot tell whether signed
              // bytes reached the pool, even when the player has no seat yet.
              // The account lock expires even if the host still has a write
              // in flight. Keep the shared slot locked until the host answers.
              // An expired waiter cannot reserve the next game or write a key.
              await navigator.locks.request(COMMUNICATION_KEY_KEY, { signal }, async () => {
                await untilSubmissionStops(signal, async () => {
                  await stillOpen();
                  await store.writeJSON(marker, true);
                  reserved = true;
                });
                signal.throwIfAborted();
                await store.writeJSON(COMMUNICATION_KEY_KEY, pair);
              });
              signal.throwIfAborted();
              await stillOpen();
              released = true;
            });
            return host.submit(tx, guarded, { ...submitOptions, signal });
          },
        }, communication.publicKey, {
          ...options, signal, seat,
          onBroadcast: () => {
            if (signal.aborted || !released) return;
            noteSubmission("broadcast");
            automatic?.flow.stage("settle");
            options?.onBroadcast?.();
          },
        });
        signal.throwIfAborted();
        if (stopped) return { outcome: stopped };
        if (result.ok) {
          confirmed = released;
          if (confirmed) {
            noteSubmission("finalized");
            recordMutation(mutation, "finalized", account);
          }
          return confirmed ? { outcome: "registered", result } : { outcome: "pending" };
        }
        if (result.code === "AlreadyRegistered" || result.error === "AlreadyRegistered") return { outcome: "already-registered" };
        if (reserved) return { outcome: "unknown", result, detail: result.error };
        if (result.code === "SigningRejected") return { outcome: "refused", result };
        if (result.code === "NoRegistration" || result.error === "NoRegistration") return { outcome: "closed", result };
        return { outcome: result.landingUnknown ? "unknown" : "failed", result, detail: result.error };
      } finally {
        // Cross-product status is advisory. A terminated tab leaves its
        // short-lived record to expire under the shared record contract.
        if (!signal.aborted) {
          if (released) await record(confirmed ? "registered" : "sent");
          else await store.writeJSON(GAME_REGISTRATION_KEY, null);
        }
      }
    }, automatic?.target.signal ?? options?.signal, "acquisition");
  } catch (error) {
    const outcome = stopped ?? (reserved ? "unknown" : "failed");
    return { outcome, detail: describeError(error) };
  }
}
