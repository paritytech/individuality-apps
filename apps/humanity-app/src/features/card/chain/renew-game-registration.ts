// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/** A single attempt for a returning player. The manual flow can prepare a new
 * seat and retry. Renewal may only use the existing seat for this exact game. */
import type { TxChainDefinition } from "@polkadot-api/tx-creator";
import type { DrawSkipKind, SignUpFlowChain } from "@individuality/sign-up";
import type { GameRegistrationCapabilities } from "@parity/product-sdk-individuality";
import type { GameRegistration } from "@individuality/shared-records";
import { loggerFor } from "@humanity/shared/logging/logger.ts";
import { describeError } from "@humanity/shared/chain/error-detail.ts";
import { runFlow } from "@humanity/shared/telemetry/flow.ts";
import { withTimeout } from "@humanity/shared/utils/with-timeout.ts";
import { withGameAccountSubmission } from "./game-account-submission.ts";
import { communicationIdentifier } from "./communication-key.ts";
import { ownGameRegistration } from "./game-registration-read.ts";

const logger = loggerFor("card", "renew-game-registration");
const ATTEMPT_TIMEOUT_MS = 120_000;

export type RenewalOutcome = "registered" | "closed" | "manual" | "refused" | "failed" | "unknown";

export interface RenewalTarget {
  index: number;
  ends: number;
  signal: AbortSignal;
}

export function renewGameRegistration(
  chain: SignUpFlowChain,
  capabilities: GameRegistrationCapabilities,
  target: RenewalTarget,
  nameLinked: () => Promise<boolean>,
  confirmTickets: (account: string, miss: DrawSkipKind | null) => Promise<void>,
): Promise<RenewalOutcome> {
  return runFlow<RenewalOutcome>("game.signup", async (flow) => {
    const attempt = Date.now();
    const timeout = new AbortController();
    const signal = AbortSignal.any([target.signal, timeout.signal]);
    const timeLeft = () => target.ends * 1000 - Date.now();
    let sent = false;
    let signed = false;
    let closed = false;
    const sameWindow = (game: Awaited<ReturnType<SignUpFlowChain["game"]>>) =>
      game?.index === target.index && game.state.type === "Registration" &&
      Date.now() < Math.min(game.registration_ends, target.ends) * 1000;
    const checkDeadline = () => {
      signal.throwIfAborted();
      if (timeLeft() <= 0) throw new Error("Registration closed before signing finished");
    };
    let miss: DrawSkipKind | null = null;
    const record = (phase: GameRegistration["phase"]) =>
      withTimeout(ownGameRegistration.write({
        gameIndex: target.index, surface: "humanity", phase, attempt, at: Date.now(),
      }), 5_000, "Registration record timed out");
    const submit = async (): Promise<RenewalOutcome> => {
      flow.stage("seat");
      const seat = await chain.seat(capabilities.account.address, { litePerson: false });
      signal.throwIfAborted();
      if (!seat.open || seat.requirement.gameIndex !== target.index || timeLeft() <= 0) return "closed";
      if (seat.registered) return "registered";
      if (seat.path !== "returning" || !(await nameLinked())) return "manual";
      checkDeadline();
      await record("registering");
      flow.stage("prepare");
      const identifier = await communicationIdentifier(target.index);
      signal.throwIfAborted();
      const result = await chain.register({
        ...capabilities,
        submit: async (tx, signer, options) => {
          // Proofs can take time. Check the slot again immediately before asking the signer.
          const [game, player] = await Promise.all([chain.game(), chain.player(capabilities.account.address)]);
          signal.throwIfAborted();
          if (!sameWindow(game)) {
            return { ok: false, code: "NoRegistration" };
          }
          if (player?.registered) return { ok: false, code: "AlreadyRegistered" };
          flow.stage("sign");
          // A sleeping tab can receive a signature before its expiry timer runs.
          // Check the clock on both sides of the host prompt before releasing it.
          const guardedSigner = Object.assign(async <Chain extends TxChainDefinition>(...args: Parameters<typeof signer<Chain>>) => {
            checkDeadline();
            const result = await signer<Chain>(...args);
            checkDeadline();
            if (!args[3]) {
              closed = !sameWindow(await chain.game());
              checkDeadline();
              if (closed) throw new Error("Registration closed while waiting for approval");
              signed = true;
            }
            return result;
          }, { publicKey: signer.publicKey, signBytes: signer.signBytes.bind(signer) });
          return capabilities.submit(tx, guardedSigner, options);
        },
      }, identifier, {
        seat, signal,
        onDraws: (draws) => { miss = draws.kind ?? null; },
        onBroadcast: () => {
          sent = true;
          flow.stage("settle");
          void record("sent").catch((error: unknown) => logger.warning("could not record broadcast: {detail}", { detail: describeError(error) }));
        },
      });
      if (result.ok || result.error === "AlreadyRegistered") {
        if (result.ok) void confirmTickets(capabilities.account.address, miss);
        return "registered";
      }
      if (closed) return "closed";
      if (result.code === "SigningRejected") {
        logger.warning("weekly registration declined");
        return "refused";
      }
      if (result.code === "NoRegistration" || result.error === "NoRegistration") return "closed";
      if (!signed && !sent && timeLeft() <= 0) return "closed";
      if (result.landingUnknown) {
        logger.error("weekly registration outcome unknown: {detail}", { detail: result.error });
        return "unknown";
      }
      logger.error("weekly registration failed: {detail}", { detail: result.error });
      return "failed";
    };
    let outcome: RenewalOutcome;
    const remaining = timeLeft();
    const close = remaining <= ATTEMPT_TIMEOUT_MS
      ? setTimeout(() => { if (!sent) timeout.abort(); }, Math.max(0, remaining))
      : undefined;
    try {
      // Membership promotion changes the draw proof as well as the nonce.
      // Read the seat and prepare the transaction only after taking the turn.
      outcome = await withTimeout(
        withGameAccountSubmission(capabilities.account.address, submit, signal),
        ATTEMPT_TIMEOUT_MS, "Weekly registration timed out", () => timeout.abort(),
      );
    } catch (error) {
      if (sent || (signed && signal.aborted)) outcome = "unknown";
      else if (closed || timeLeft() <= 0) outcome = "closed";
      else outcome = "failed";
      if (!target.signal.aborted && outcome !== "closed") {
        logger.error("weekly registration stopped: {detail}", { detail: describeError(error) });
      }
    } finally {
      clearTimeout(close);
    }
    const phase = outcome === "registered" ? "registered" : outcome === "unknown" ? "sent" : "failed";
    await record(phase).catch((error: unknown) => logger.warning("could not record registration outcome: {detail}", { detail: describeError(error) }));
    return outcome;
  }, {
    attributes: { source: "on-open", "game.index": String(target.index) },
    outcome: (kind) => ({ kind, ok: kind === "registered" || kind === "manual" }),
  });
}
