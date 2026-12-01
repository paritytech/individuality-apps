// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * The weekly game's sign-up, run from here on the flow Jollity's app runs
 * (`createSignUpFlow` of `@individuality/sign-up`). One tap, seen through
 * the seat and name gates before one submission:
 *  - none over a sign-up Jollity has on its way (its record, which this home
 *    reads from Jollity's storage, comes in through `setRegistration`); this
 *    home writes the record of its own to its own storage, where Jollity
 *    reads it;
 *  - registration still open, and the player not registered already;
 *  - the seat: the SDK's route, the free seat's bind in the background, and
 *    the name link (`seat-name-link.ts`), which a sign-up never goes without;
 *  - the sign-up with its prize-draw entries and Jollity's draw rule
 *    (`signUpFlowChain`), submitted once for the game.
 *
 * The capabilities come from the host: the game account is `dim2.<tld>` at
 * `GAME_ACCOUNT_INDEX`, the same one the card reads and DIM2 signs at, and
 * the host signs as it under DIM2's `context` grant to this product (the root
 * `deploy/constants.ts`). The lite proof behind the bind is minted with this
 * product's own key. The flow keeps no words of a screen;
 * `use-register-for-game.ts` words it.
 */
import { paseo_individuality } from "@parity/product-sdk-descriptors/paseo-individuality";
import { createNameGate, type NameLinkResult } from "@individuality/name-link";
import {
  createSignUpFlow,
  type DrawSkipKind,
  type SignUpAttrs,
  type SignUpFlow,
  type SignUpJourney,
  type SignUpTelemetry,
} from "@individuality/sign-up";
import { signUpFlowChain } from "@individuality/sign-up/chain";
import { AccountId } from "polkadot-api";

import { getPeopleClient } from "@humanity/shared/chain/client.ts";
import { describeError } from "@humanity/shared/chain/error-detail.ts";
import { getAccountsProvider, getHostLocalStorage } from "@humanity/shared/chain/host-api.ts";
import {
  GameRegistrationError,
  gameAirdropEventIds,
  hostGameRegistrationCapabilities,
  registrationRetryDelay,
} from "@humanity/shared/chain/individuality.ts";
import { CANDIDATE_PRODUCT_DOMAIN, GAME_ACCOUNT_INDEX } from "@humanity/shared/identity/game-account.ts";
import { loggerFor } from "@humanity/shared/logging/logger.ts";
import { openFlow, runFlow, type OpenFlow } from "@humanity/shared/telemetry/flow.ts";
import { withTimeout } from "@humanity/shared/utils/with-timeout.ts";

import { submitWeeklyRegistration, type RenewalTarget, type RenewalOutcome } from "./renew-game-registration.ts";
import { withGameAccountSubmission } from "./game-account-submission.ts";
import { hasLinkedSeatName, linkSeatName } from "./seat-name-link.ts";

const logger = loggerFor("card", "game-sign-up");

/** A chain read in the ticket check: the ws provider reconnects indefinitely, so a read that never answers must not hang the check. */
const DRAW_READ_TIMEOUT_MS = 15_000;

export interface GameSignUp {
  readonly flow: SignUpFlow;
  readonly account: string;
  readonly registrationKey: string;
  canRegister(index: number): Promise<boolean>;
  renew(target: RenewalTarget): Promise<RenewalOutcome>;
  /** How the name link last ended, or null before it first did. */
  nameOutcome(): NameLinkResult | null;
}

/** The page's visibility, which the flow pauses its retries on. */
const page = {
  hidden: () => document.visibilityState === "hidden",
  watch: (onChange: (hidden: boolean) => void) => {
    const listener = () => onChange(document.visibilityState === "hidden");
    document.addEventListener("visibilitychange", listener);
    return () => document.removeEventListener("visibilitychange", listener);
  },
};

/**
 * The sign-up of `seatAccount`, or null when this host cannot sign it up: no
 * host accounts, no capabilities, or a host that names another game account
 * than the one the card reads (the sign-up would register a seat the home
 * never shows).
 */
export async function createGameSignUp(
  seatAccount: string, owner: string | null = null, onTicketWait?: (game: number | null) => void,
): Promise<GameSignUp | null> {
  if (!navigator.locks) return null;
  const accounts = await getAccountsProvider();
  if (accounts == null) {
    logger.warning("no sign-up: no host accounts");
    return null;
  }
  const people = await getPeopleClient();
  const { client, network } = people;
  const tld = network.dotnsSuffix;
  const capabilities = await hostGameRegistrationCapabilities({
    tld,
    accounts,
    accountIndex: GAME_ACCOUNT_INDEX,
  });
  if (!capabilities.ok) {
    logger.error("no sign-up: the host gave no capabilities: {detail}", {
      detail: describeError(capabilities.error),
    });
    return null;
  }
  const hostAccount = capabilities.value.account.address;
  if (hostAccount !== seatAccount) {
    logger.error("no sign-up: the host names {hostAccount} as the game account, the card reads {seatAccount}", {
      hostAccount,
      seatAccount,
    });
    return null;
  }

  let nameOutcome: NameLinkResult | null = null;
  const nameGate = createNameGate({
    link: (trigger, signal) => linkSeatName(trigger, signal, seatAccount),
    retryDelay: registrationRetryDelay,
    onOutcome: (outcome, failures, retryInMs) => {
      nameOutcome = outcome;
      if (retryInMs === null) logger.info("name {outcome}: Register may go", { outcome });
      else
        logger.warning("name link {outcome} ({failures} in a row), trying again in {seconds}s", {
          outcome: outcome ?? "timed out",
          failures,
          seconds: retryInMs / 1000,
        });
    },
  });

  const chain = signUpFlowChain({ client, api: client.getTypedApi(paseo_individuality) }, { tld });
  const key = ["humanity.weekly-registration", network.peopleChain.genesisHash, seatAccount].join(".");
  const host = capabilities.value;
  const flow = createSignUpFlow({
    chain: {
      ...chain,
      bind: (caps, options) => withGameAccountSubmission(seatAccount, (signal) =>
        chain.bind(caps, { signal }), options?.signal),
    },
    submitRegistration: async (options) => {
      if (options.gameIndex === undefined) return { ok: false, error: "Registration game unavailable" };
      const { outcome, result, detail } = await submitWeeklyRegistration(chain, host, {
        index: options.gameIndex, key, owner, options, people, onTicketWait,
      });
      if (outcome === "already-registered") return { ok: true, alreadyRegistered: true };
      if (outcome === "refused") throw new GameRegistrationError("sign", "SigningRejected", { retryable: false });
      if (outcome === "registered") return { ok: true };
      if (result && !result.ok) return result;
      return { ok: false, error: detail ?? "Could not confirm registration" };
    },
    retrySubmission: false,
    player: seatAccount,
    capabilities: host,
    nameGate,
    nowSeconds: () => Math.floor(Date.now() / 1000),
    page,
    // the ticket check after landing, see confirmDrawTickets below (#68)
    confirmDrawTickets,
    telemetry: signUpTelemetry(),
    log: (tag, message, data, level) => {
      const line = "{tag}: {message} {data}";
      const properties = { tag, message, data: data === undefined ? "" : JSON.stringify(data) };
      if (level === "error") logger.error(line, properties);
      else if (level === "warn") logger.warning(line, properties);
      else logger.info(line, properties);
    },
    warn: (message, error) => logger.warning("{message}: {detail}", { message, detail: describeError(error) }),
    describe: describeError,
    logFacts: { product: CANDIDATE_PRODUCT_DOMAIN, index: GAME_ACCOUNT_INDEX },
  });
  return {
    flow, account: seatAccount,
    registrationKey: key,
    canRegister: async (index) => {
      const [game, player, marker] = await withTimeout(Promise.all([
        chain.game(), chain.player(seatAccount), getHostLocalStorage().then((store) => store?.readJSON(key + "." + index)),
      ]),
        DRAW_READ_TIMEOUT_MS, "Registration check timed out");
      return game?.index === index && game.state.type === "Registration" &&
        game.registration_ends * 1000 > Date.now() && !player?.registered && marker === null;
    },
    renew: (target) => runFlow<RenewalOutcome>("game.signup", async (flow) => {
      let miss: DrawSkipKind | null = null;
      const { outcome, result, detail } = await submitWeeklyRegistration(chain, host, {
        index: target.index, key, owner, people, onTicketWait,
        automatic: { target, flow, nameLinked: () => hasLinkedSeatName(seatAccount) },
        options: { onDraws: (draws) => {
          miss = draws.kind ?? null;
          if (draws.skipped) logger.warning("weekly draw skipped: {kind}: {reason}", { kind: miss, reason: draws.skipped });
        } },
      });
      if (outcome === "registered" && result?.ok) void confirmDrawTickets(seatAccount, miss);
      if (!target.signal.aborted && (outcome === "unknown" || outcome === "failed")) {
        logger.error("weekly registration {outcome}: {detail}", { outcome, detail });
      }
      return outcome;
    }, {
      attributes: { source: "on-open", "game.index": String(target.index) },
      outcome: (kind) => ({ kind, ok: kind === "registered" || kind === "already-registered" || kind === "manual" || kind === "pending" }),
    }),
    nameOutcome: () => nameOutcome,
  };
}

/**
 * The flow's telemetry over this product's Sentry flows (#68): the same
 * `game-signup`/`person` journeys and `signup-failed`/`draw-skipped`/
 * `person-bind-failed` events Jollity reports, so a sign-up from this home is
 * as visible as one from the game's own app. A failure is a log line at the
 * level Jollity's policy gives it — warning for the player's own refusal, an
 * unfunded seat and attempts the flow retries itself, error for the rest —
 * which the sink files as one issue per template; journey attributes and
 * counts ride the flow's span, never as events.
 */
function signUpTelemetry(): SignUpTelemetry {
  /** Journey outcomes that are not failures: landed, plus the bind's own
   *  outcomes and the ends the flow's retry policy recovers from. */
  const OK_OUTCOMES: ReadonlySet<string> = new Set(["landed", "already-registered", "bound", "already-bound", "retrying", "unbound"])
  const setAttrs = (flow: OpenFlow, attrs: SignUpAttrs | undefined) => {
    if (attrs) flow.set(stringifyAttrs(attrs))
  }
  /** A journey as one `game.signup` flow: `set`/`step`/`markSad` land as flow
   *  attributes (strings — Sentry span attributes are string-typed), `end`
   *  finishes the transaction with the flow's outcome. Steps are stages: the
   *  flow's steps are sequential, and a stage closes when the next opens, so
   *  each keeps its real duration. */
  const journey = (flow: OpenFlow): SignUpJourney => ({
    set: (attrs) => setAttrs(flow, attrs),
    step: (name, attrs) => {
      flow.stage(name)
      setAttrs(flow, attrs)
      return { end: (endAttrs) => setAttrs(flow, endAttrs) }
    },
    markSad: (reason) => flow.set({ "journey.sad": reason }),
    end: (outcome, attrs) => {
      setAttrs(flow, attrs)
      flow.finish({ kind: outcome, ok: OK_OUTCOMES.has(outcome) })
    },
  })
  return {
    journey: (name, attrs, options) => {
      const flow = openFlow("game.signup", {
        attributes: { ...stringifyAttrs(attrs ?? {}), journey: name },
        detached: true,
      })
      if (options?.startedAt !== undefined) flow.set({ "journey.started_at": String(options.startedAt) })
      return journey(flow)
    },
    failure: (kind, details) => {
      // one issue per template: the kind and reason are properties, never interpolated
      const retried = details.context?.retrying === "true"
      const expected = retried || details.reason === "signing-refused" || details.reason === "not-eligible"
      const line = "sign-up failure {kind}: {reason}"
      const properties = {
        kind,
        reason: details.reason,
        context: JSON.stringify(details.context ?? {}),
      }
      if (expected) logger.warning(line, properties)
      else logger.error(line, properties)
    },
    count: (name, value, attrs) => logger.info("metric {name}={value}", { name, value: String(value), ...stringifyAttrs(attrs) }),
    distribution: (name, value, unit, attrs) => logger.info("metric {name}={value}{unit}", { name, value: String(value), unit, ...stringifyAttrs(attrs) }),
    draws: (entered, skipped) => {
      // a skipped draw is not an error (Jollity's policy: draw-skipped is expected)
      if (skipped) logger.warning("draw-skipped: {skipped}", { skipped })
      else logger.info("draws entered: {entered}", { entered: String(entered) })
    },
    gameIndex: (index) => logger.info("game.index: {index}", { index: String(index) }),
  }
}

function stringifyAttrs(attrs: SignUpAttrs): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [key, value] of Object.entries(attrs)) out[key] = String(value)
  return out
}

/** Read the game's scheduled draws and whether `player` holds a ticket in each, at the best block. Null when there is no game or no draw scheduled. */
async function readGameDrawTickets(player: string): Promise<{ gameIndex: number; draws: { eventId: string; hasTicket: boolean }[] } | null> {
  const { api } = await withTimeout(getPeopleClient(), DRAW_READ_TIMEOUT_MS, "the People client did not answer in time");
  const game = await withTimeout(api.query.Game.Game.getValue({ at: "best" }), DRAW_READ_TIMEOUT_MS, "the game read timed out");
  if (game === undefined) return null;
  const scheduled = game.airdrops_scheduled;
  if (scheduled === 0) return null;
  const base = await withTimeout(api.constants.Game.airdrop_event_id_base(), DRAW_READ_TIMEOUT_MS, "the airdrop base read timed out");
  const eventIds = gameAirdropEventIds({ base, gameIndex: game.index, airdropsScheduled: scheduled });
  const codec = AccountId();
  const accountBytes = codec.enc(player);
  const draws = await Promise.all(
    eventIds.map(async (eventId) => {
      const entries = await withTimeout(api.query.Airdrop.Registrations.getEntries(eventId, { at: "best" }), DRAW_READ_TIMEOUT_MS, `the draw ${eventId} read timed out`);
      const hasTicket = entries.some(({ value }) => {
        if (value?.type !== "Account") return false;
        const other = codec.enc(value.value.account_id);
        return other.length === accountBytes.length && other.every((byte, i) => byte === accountBytes[i]);
      });
      return { eventId, hasTicket };
    }),
  );
  return { gameIndex: game.index, draws };
}

/**
 * THE TICKET, CHECKED WHERE IT COUNTS (#68): after a sign-up lands, read the
 * game's draws back and say plainly if this player holds no ticket in one. A
 * sign-up cannot enter a draw afterwards, so a miss is final. The #167 rule
 * (`not-member-yet`) is a deliberate exclusion and stays at info.
 */
export async function confirmDrawTickets(player: string, missKind: DrawSkipKind | null): Promise<void> {
  try {
    const read = await readGameDrawTickets(player);
    if (read === null) return;
    const missing = read.draws.filter((draw) => !draw.hasTicket);
    if (missing.length === 0) {
      logger.info("in the prize draw for game {game} ({draws} draws)", { game: read.gameIndex, draws: read.draws.length });
      return;
    }
    const onPurpose = missKind === "not-member-yet";
    const line = onPurpose
      ? "left out of the prize draw for game {game}: this game cannot make the player a member"
      : "signed up WITHOUT a prize-draw ticket for game {game}";
    const properties = { game: read.gameIndex, missing: missing.map((draw) => draw.eventId), why: missKind ?? "unknown" };
    if (onPurpose) logger.info(line, properties);
    else logger.error(line, properties);
  } catch (error) {
    logger.warning("could not check the prize-draw ticket: {detail}", { detail: describeError(error) });
  }
}
