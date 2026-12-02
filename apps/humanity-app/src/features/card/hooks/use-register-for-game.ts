// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useEffectEvent, useLayoutEffect, useReducer, useRef, useState } from "react";
import { SeatUnfundedError } from "@individuality/sign-up";

import { createGameSignUp, type GameSignUp } from "@features/card/chain/game-sign-up.ts";
import type { CurrentGameResult } from "@features/card/domain/current-game.ts";
import { signUpWords } from "@features/card/domain/sign-up-words.ts";
import type { GameRegistration } from "@individuality/shared-records";
import { readBlockingGameRegistration } from "../chain/game-registration-read.ts";
import { getForegroundSession, useForegroundSession } from "@shared/session/foreground-session.ts";
import { useWeeklyRenewal } from "./use-weekly-renewal.ts";
import { recordMutation } from "@features/debug/debug-mutation-journal.ts";
import { describeError } from "@humanity/shared/chain/error-detail.ts";
import { GameRegistrationError } from "@humanity/shared/chain/individuality.ts";
import { loggerFor } from "@humanity/shared/logging/logger.ts";

const logger = loggerFor("card", "register-for-game");

const INITIALIZATION_TIMEOUT_MS = 15_000;

/** How a name link ends when this product cannot get past it alone: the game
 *  account has no PGAS (the host funds only a product's own accounts), or
 *  there is no username or game account to link. Jollity can, as itself. */
const HAND_OFF: ReadonlySet<string> = new Set(["unfunded", "skipped"]);

/** Why a tap ended before the flow took it on: the two the person can act
 *  on get their own sentence, anything else is "try again". */
function tapRefusal(error: unknown): string {
  if (error instanceof SeatUnfundedError) return "Your game account can't cover this sign-up right now.";
  if (error instanceof GameRegistrationError && error.code === "SigningRejected") return "You cancelled the approval.";
  return "We couldn't register you for this game. Try again shortly.";
}

export interface RegisterForGameState {
  register: () => void;
  registering: boolean;
  /** The held button's label when it is not "Registering…"; null otherwise. */
  registeringLabel: string | null;
  error: string | null;
}

/**
 * Sign the game account up for the running game, from here, on the flow
 * Jollity's app runs (`chain/game-sign-up.ts`). `seatAccount` is the
 * `dim2.<tld>` account the card reads; `game` is the card's game read, which
 * tells the flow which game is open and whether the account is in it.
 *
 * While registration is open the seat is prepared in the background, as in
 * Jollity: the free seat's bind and the name link, so the tap goes straight
 * through. A tap the name link cannot carry from here, or a host that cannot
 * sign the game account up, goes to Jollity instead (`handOff`). A landed
 * sign-up refreshes the game read, which turns "Register" into "Registered".
 */
export function useRegisterForGame(
  seatAccount: string | null,
  game: CurrentGameResult | null | undefined,
  handOff: () => void,
  lastAttendedGame: number | null | undefined,
  recorded: GameRegistration | null,
  owner: string | null,
  prepareForTap = true,
): RegisterForGameState {
  const queryClient = useQueryClient();
  const [setup, setSetup] = useState<{ owner: string | null; signUp: GameSignUp } | null>(null);
  const signUp = setup?.owner === owner && setup.signUp.account === seatAccount ? setup.signUp : null;
  const visit = useForegroundSession().id;
  /** The host missed this visit's setup deadline or could not supply a signer. */
  const [unavailable, setUnavailable] = useState<{ account: string; visit: number } | null>(null);
  const [queuedTap, setQueuedTap] = useState<{ account: string; index: number } | null>(null);
  /** The last tap's refusal, until the next tap. */
  const [refusal, setRefusal] = useState<string | null>(null);
  const [, changed] = useReducer((count: number) => count + 1, 0);
  const handOffRef = useRef(handOff);
  /** A tap still being seen through, which may still be handed off. */
  const tapped = useRef(false);
  const [ticketGame, setTicketGame] = useState<number | null>(null);
  const [waitingForTurn, setWaitingForTurn] = useState(false);

  useEffect(() => {
    handOffRef.current = handOff;
  });

  // One flow per game account, for as long as the home shows it.
  useEffect(() => {
    if (seatAccount == null) return;
    let live = true;
    let created: GameSignUp | null = null;
    setUnavailable(null);
    const markUnavailable = () => {
      const visit = getForegroundSession().id;
      setUnavailable((prior) => prior?.account === seatAccount ? prior : { account: seatAccount, visit });
    };
    const expiresAt = Date.now() + INITIALIZATION_TIMEOUT_MS;
    const deadline = setTimeout(markUnavailable, INITIALIZATION_TIMEOUT_MS);
    createGameSignUp(seatAccount, owner, (game) => { if (live) setTicketGame(game); })
      .then((next) => {
        clearTimeout(deadline);
        if (!live) {
          next?.flow.cancelRegister();
          return;
        }
        created = next;
        setSetup(next ? { owner, signUp: next } : null);
        // A recovered host can take a new tap. The queued tap keeps its handoff.
        if (!next || Date.now() >= expiresAt) markUnavailable();
      })
      .catch((error: unknown) => {
        clearTimeout(deadline);
        logger.error("the sign-up could not start: {detail}", { detail: describeError(error) });
        if (live) markUnavailable();
      });
    return () => {
      clearTimeout(deadline);
      live = false;
      tapped.current = false;
      setTicketGame(null);
      setSetup(null);
      created?.flow.cancelRegister();
    };
  }, [seatAccount, owner]);

  // Every move of the flow re-renders the block; the landing refreshes the game read.
  useEffect(() => {
    if (signUp == null) return;
    const { flow } = signUp;
    let landed = flow.optimistic().registered;
    let phase = flow.phase();
    const onChange = () => {
      const now = flow.optimistic().registered;
      // On the wire it counts as in; the chain confirms it, or the flow takes it back.
      if (now && !landed) {
        tapped.current = false;
        void queryClient.invalidateQueries({ queryKey: ["chain", "current-game"] });
      }
      landed = now;
      const next = flow.phase();
      if (next !== phase && (next === "refused" || next === "closed")) {
        tapped.current = false;
      }
      phase = next;
      changed();
    };
    const stopChange = flow.onChange(onChange);
    const stopSeat = flow.onSeatInput(changed);
    return () => {
      stopChange();
      stopSeat();
    };
  }, [signUp, queryClient, seatAccount]);

  // The sign-up record, Jollity's or this home's own from before a reload, read
  // from both products' storage: the flow starts none over one that is
  // registering for the same game.
  useEffect(() => {
    signUp?.flow.setRegistration(recorded);
  }, [signUp, recorded]);

  // The game the flow signs up for: the slot, its window while registration
  // is open, and a new slot when the index moves.
  const slot = game?.kind === "game" ? game : null;
  const index = slot?.gameIndex;
  const open = slot?.phase.label === "registration";
  const registrationEnds = slot?.registrationEndsSeconds;
  const gamePlayTime = slot?.gameDateSeconds;
  const registered = slot?.registered === true;
  const lastSlot = useRef<{ signUp: GameSignUp; index: number | undefined } | null>(null);
  useEffect(() => {
    if (signUp == null) return;
    const { flow } = signUp;
    flow.setSlot(
      index,
      open && index !== undefined && registrationEnds !== undefined && gamePlayTime !== undefined
        ? { index, registrationEnds, gamePlayTime }
        : undefined,
    );
    if (lastSlot.current?.signUp !== signUp || lastSlot.current.index !== index) {
      lastSlot.current = { signUp, index };
      flow.newSlot(index);
    }
  }, [signUp, index, open, registrationEnds, gamePlayTime]);

  useEffect(() => {
    if (signUp == null || !registered) return;
    signUp.flow.confirmRegistered();
  }, [signUp, registered, index, seatAccount]);

  // The seat, prepared while registration is open: the name link, and the
  // free seat's bind when the seat is not bound yet. Again on every seat input
  // (the bind or the link landing, or failing and due again).
  useEffect(() => {
    if (!prepareForTap || !signUp || !open || registered || registrationEnds == null || Date.now() >= registrationEnds * 1000) return;
    const { flow } = signUp;
    let live = true;
    const prepare = () => {
      flow.requestName();
      void flow
        .readSeat()
        .then((value) => {
          if (live && value.seat.path === "free" && !value.seat.ready) flow.requestBind();
        })
        .catch((error: unknown) => {
          logger.warning("seat read failed: {detail}", { detail: describeError(error) });
        });
    };
    prepare();
    const stop = flow.onSeatInput(prepare);
    return () => {
      live = false;
      stop();
    };
  }, [signUp, open, registered, index, registrationEnds, prepareForTap]);

  const nameOutcome = signUp?.nameOutcome() ?? null;
  const waitingOnName = signUp?.flow.waitingOn() === "name";
  // A tap held on a name this product cannot link goes to Jollity.
  useEffect(() => {
    if (signUp == null || !tapped.current || !waitingOnName || !HAND_OFF.has(nameOutcome ?? "")) return;
    tapped.current = false;
    logger.info("the name can't be linked from here ({outcome}): Jollity takes the sign-up", {
      outcome: nameOutcome,
    });
    signUp.flow.cancelRegister();
    handOffRef.current();
  }, [signUp, waitingOnName, nameOutcome]);

  const belongsToAccount = signUp?.account === seatAccount;
  const hostUnavailable = unavailable != null && unavailable.account === seatAccount;
  const canRenew = belongsToAccount && (!hostUnavailable || unavailable.visit !== visit);
  const otherRegistration = recorded?.gameIndex === index && recorded != null && recorded.phase !== "failed";
  const renewal = useWeeklyRenewal(canRenew ? signUp : null, index, registrationEnds,
    !queuedTap && !waitingForTurn && open && slot?.registered === false && lastAttendedGame != null && lastAttendedGame + 1 === index,
    otherRegistration, owner, visit);
  const tapAvailable = useRef(false);
  useLayoutEffect(() => {
    tapAvailable.current = belongsToAccount && open && slot?.registered !== true;
  }, [belongsToAccount, open, slot?.registered]);
  const target = useRef<AbortController | null>(null);
  useEffect(() => {
    setQueuedTap(null);
    target.current = new AbortController();
    setRefusal(null);
    setWaitingForTurn(false);
    tapped.current = false;
    return () => target.current?.abort();
  }, [seatAccount, index]);
  const words = signUpWords(signUp?.flow.phase() ?? "idle");
  function registerForGame(fromQueue = false) {
    if (slot?.registered === null) {
      setRefusal("We couldn’t confirm your place yet. Check again shortly.");
      void queryClient.invalidateQueries({ queryKey: ["chain", "current-game"] });
      return;
    }
    if (seatAccount == null || (hostUnavailable && (fromQueue || !belongsToAccount))) {
      if (seatAccount && unavailable?.visit !== visit) setUnavailable({ account: seatAccount, visit });
      handOffRef.current();
      return;
    }
    const register = signUp?.flow.register;
    if ((!signUp || !belongsToAccount) && open && index !== undefined && slot?.registered === false) {
      setQueuedTap({ account: seatAccount, index });
      return;
    }
    if (signUp == null || register == null || signUp.flow.signingUp()) return;
    if (!belongsToAccount || index === undefined || !open || !slot || slot.registered === true ||
        tapped.current || renewal.working) return;
    const signal = target.current!.signal;
    const current = () => !signal.aborted && tapAvailable.current && Date.now() < slot.registrationEndsSeconds * 1000;
    tapped.current = true;
    setWaitingForTurn(true);
    setRefusal(null);
    renewal.clear();
    void (async () => {
      const [record, available] = await Promise.all([
        readBlockingGameRegistration(index), signUp.canRegister(index),
      ]);
      if (!current() || signUp.flow.signingUp()) return;
      if (record || !available) {
        setRefusal("We couldn’t confirm your place yet. Check again shortly.");
        void queryClient.invalidateQueries({ queryKey: ["chain", "current-game"] });
        void queryClient.invalidateQueries({ queryKey: ["host", "game-registration"] });
        return;
      }
      setWaitingForTurn(false);
      if (HAND_OFF.has(signUp.nameOutcome() ?? "")) {
        handOffRef.current();
        return;
      }
      await register();
      if (current()) void queryClient.invalidateQueries({ queryKey: ["chain", "current-game"] });
    })().catch((error: unknown) => {
      if (signal.aborted) return;
      setRefusal(tapRefusal(error));
      recordMutation("Weekly game registration", "rejected", describeError(error));
      logger.warning("game sign-up refused: {detail}", { detail: describeError(error) });
    }).finally(() => {
      if (!signal.aborted) { tapped.current = false; setWaitingForTurn(false); }
    });
  }

  const resumeTap = useEffectEvent(registerForGame);
  useEffect(() => {
    if (!queuedTap || queuedTap.account !== seatAccount || queuedTap.index !== index) return;
    if (!belongsToAccount && !hostUnavailable) return;
    setQueuedTap(null);
    if (open && slot?.registered !== true) resumeTap(true);
  }, [queuedTap, seatAccount, index, belongsToAccount, hostUnavailable, open, slot?.registered]);

  const gettingTicket = ticketGame !== null && ticketGame === index;
  const label = queuedTap || waitingForTurn ? "Checking your place…" : words.label;
  return {
    register: () => registerForGame(),
    registering: gettingTicket || !!queuedTap || waitingForTurn || renewal.working || words.registering || (signUp?.flow.signingUp() ?? false),
    registeringLabel: gettingTicket ? "Getting your ticket ready…" : label,
    error: refusal ?? words.note ?? renewal.note,
  };
}
