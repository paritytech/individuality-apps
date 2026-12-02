// @vitest-environment jsdom
// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/** The card's sign-up wiring and telemetry levels (#68): the shared flow is
 *  handed a telemetry object and a `confirmDrawTickets`; failures log at
 *  warning when they are expected (refusal, unfunded, retried) and at error
 *  otherwise; draw-skipped is no higher than warning; bind outcomes finish as
 *  success; and the ticket check reads the game's draws back and says plainly
 *  at error level when the player holds no ticket in a scheduled draw. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { reusableCommunicationKey, type RegisterOptions, type SignUpFlowOptions } from "@individuality/sign-up";
import { communicationKeyStore, COMMUNICATION_KEY_KEY, GAME_REGISTRATION_KEY, matchCommunicationKey, type CommunicationKey, type GameRegistration } from "@individuality/shared-records";
import type { GameEngine } from "@jollity/protocol";
import { signAtTip } from "./weekly-signer-fixture.ts";
import { writePersonhoodRegistration } from "@features/card/storage/personhood-registration-store.ts";
import { BehaviorSubject } from "rxjs";
import { mintAliasAirdropVrfs, peopleRing, productContext, type PersonhoodProver } from "@parity/product-sdk-individuality";
import { toHex } from "polkadot-api/utils";
import { locks } from "node:worker_threads";

const mocks = vi.hoisted(() => ({
  readDeclaredRingKey: vi.fn(),
  recordMutation: vi.fn(),
  beforeWrite: vi.fn(async (_key: string) => {}),
  markers: new Map<string, unknown>(),
  blockingRecord: vi.fn(),
  writeRegistration: vi.fn(async (_record: GameRegistration | null) => {}),
  hasLinkedSeatName: vi.fn(async () => false),
  createSignUpFlow: vi.fn(),
  createNameGate: vi.fn(() => ({ ready: (): boolean => true, request: vi.fn() })),
  signUpFlowChain: vi.fn(() => ({})),
  getPeopleClient: vi.fn(),
  getAccountsProvider: vi.fn(),
  hostGameRegistrationCapabilities: vi.fn(),
  gameAirdropEventIds: vi.fn(),
  openFlow: vi.fn(() => ({ stage: vi.fn(), set: vi.fn(), finish: vi.fn() })),
  error: vi.fn(),
  warning: vi.fn(),
  info: vi.fn(),
  debug: vi.fn(),
}));

vi.mock("@humanity/shared/identity/personhood-ring-key.ts", () => ({ readDeclaredRingKey: mocks.readDeclaredRingKey }));
vi.mock("@features/debug/debug-mutation-journal.ts", () => ({ recordMutation: mocks.recordMutation }));
vi.mock("@parity/product-sdk-descriptors/paseo-individuality", () => ({ paseo_individuality: {} }));
vi.mock("@individuality/name-link", () => ({ createNameGate: mocks.createNameGate }));
vi.mock("@individuality/sign-up", async (original) => ({ ...await original<object>(), createSignUpFlow: mocks.createSignUpFlow }));
vi.mock("@individuality/sign-up/chain", () => ({ signUpFlowChain: mocks.signUpFlowChain }));
vi.mock("@humanity/shared/chain/client.ts", () => ({ getPeopleClient: mocks.getPeopleClient }));
vi.mock("@humanity/shared/chain/host-api.ts", async (original) => ({ ...await original<object>(), toHex: (bytes: Uint8Array) => toHex(bytes), getAccountsProvider: mocks.getAccountsProvider, getHostLocalStorage: async () => ({
  readJSON: async (key: string) => mocks.markers.get(key) ?? null,
  writeJSON: async (key: string, value: unknown) => {
    await mocks.beforeWrite(key);
    if (key === GAME_REGISTRATION_KEY) await mocks.writeRegistration(value as GameRegistration | null);
    else mocks.markers.set(key, value);
  },
}) }));
vi.mock("@humanity/shared/chain/individuality.ts", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  hostGameRegistrationCapabilities: mocks.hostGameRegistrationCapabilities,
  gameAirdropEventIds: mocks.gameAirdropEventIds,
  individualityChain: vi.fn(),
}));
vi.mock("@humanity/shared/logging/logger.ts", () => ({
  loggerFor: () => ({ error: mocks.error, warning: mocks.warning, info: mocks.info, debug: mocks.debug }),
}));
vi.mock("@humanity/shared/telemetry/flow.ts", async (original) => ({ ...(await original<object>()), openFlow: mocks.openFlow }));
vi.mock("@features/card/chain/game-registration-read.ts", async (original) => ({ ...await original<object>(), readBlockingGameRegistration: mocks.blockingRecord }));
vi.mock("@features/card/chain/seat-name-link.ts", () => ({ linkSeatName: vi.fn(), hasLinkedSeatName: mocks.hasLinkedSeatName }));

// Jollity build 99cb3752 reads one v1 record through humanityKeys.read().
// Expose only that deployed slot, even if a future writer also keeps an archive.
vi.mock("../../../../../jollity-app/lib/host/game-registration", () => ({
  humanityStorage: async () => ({
    readJSON: async (key: string) => key === "individuality.communication-key" ? mocks.markers.get(key) : null,
  }),
}));
vi.mock("../../../../../jollity-app/lib/host/storage", () => ({ hostStorage: async () => null }));
vi.mock("../../../../../jollity-app/lib/debug/log-store", () => ({ devLog: vi.fn() }));

async function expectJollityCanSignal(identifier: Uint8Array, account = SEAT) {
  // Load the real module at runtime. Jollity typechecks its dependencies with
  // its own tsconfig, while Humanity enables noUncheckedIndexedAccess.
  const { signallingSecret } = await vi.importActual<{
    signallingSecret(player: string, engine: Pick<GameEngine, "communicationIdentifier" | "game">): Promise<Uint8Array | null>;
  }>("../../../../../jollity-app/lib/host/communication-key");
  const fallback = vi.fn(async () => undefined);
  const secret = await signallingSecret(account, { communicationIdentifier: async () => identifier, game: fallback });
  expect(fallback).not.toHaveBeenCalled();
  expect(secret?.length).toBe(32);
  // Assert the wire fields independently, too: coordinated writer and reader
  // changes in this checkout must still interoperate with the deployed v1.
  const record = mocks.markers.get("individuality.communication-key") as Partial<CommunicationKey> | null;
  expect(record?.version).toBe(1);
  expect(Number.isInteger(record?.gameIndex)).toBe(true);
  expect(typeof record?.at).toBe("number");
  expect(/^0x04[0-9a-f]{128}$/i.test(record?.publicKey ?? "")).toBe(true);
  expect(/^0x[0-9a-f]{64}$/i.test(record?.secret ?? "")).toBe(true);
}

import { confirmDrawTickets, createGameSignUp } from "@features/card/chain/game-sign-up.ts";

const SEAT = "5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY";
const OTHER = "5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty";

/** A People api whose game 367 scheduled one draw, and whose draw registrations hold `tickets`. */
function peopleApi(tickets: { type: "Account"; value: { account_id: string } }[]) {
  return {
    query: {
      Game: { Game: { getValue: vi.fn(async () => ({ index: 367, state: { type: "Registration" }, registration_ends: 900, airdrops_scheduled: 1 })) } },
      Airdrop: { Registrations: { getEntries: vi.fn(async () => tickets.map((value) => ({ keyArgs: ["0xevent", "0xslot"], value }))) } },
    },
    constants: { Game: { airdrop_event_id_base: vi.fn(async () => "0xbase") } },
  };
}

/** The options the last createGameSignUp call handed to the shared flow. */
async function flowOptions() {
  mocks.createSignUpFlow.mockReturnValue({});
  await createGameSignUp(SEAT);
  return mocks.createSignUpFlow.mock.calls[0]![0] as {
    telemetry: {
      journey: (name: string, attrs?: object) => { end: (outcome: string) => void };
      failure: (kind: string, details: { reason: string; context?: Record<string, string> }) => void;
      draws: (entered: number, skipped?: string) => void;
    };
    confirmDrawTickets: unknown;
  };
}

beforeEach(() => {
  Object.defineProperty(navigator, "locks", { configurable: true, value: locks });
  localStorage.clear();
  mocks.markers.clear();
  mocks.writeRegistration.mockImplementation(async (record) => { mocks.markers.set(GAME_REGISTRATION_KEY, record); });
  mocks.markers.set("humanity.weekly-registration.test." + SEAT + ".16.submitted", true);
  vi.clearAllMocks();
  mocks.hasLinkedSeatName.mockResolvedValue(true);
  mocks.beforeWrite.mockReset().mockResolvedValue(undefined);
  mocks.blockingRecord.mockReset().mockResolvedValue(null);
  mocks.getAccountsProvider.mockResolvedValue({});
  mocks.hostGameRegistrationCapabilities.mockResolvedValue({ ok: true, value: { account: { address: SEAT, publicKey: new Uint8Array(32) } } });
  mocks.getPeopleClient.mockResolvedValue({ client: { getTypedApi: () => ({}) }, api: { apis: { AccountNonceApi: { account_nonce: async () => 7 } } }, network: { dotnsSuffix: "paseo", peopleChain: { genesisHash: "test" } } });
  mocks.gameAirdropEventIds.mockReturnValue(["0xevent01"]);
});

describe("createGameSignUp", () => {
  it("hands the flow a telemetry object and the ticket check (#68)", async () => {
    const options = await flowOptions();
    expect(options.telemetry).toBeTypeOf("object");
    expect(options.telemetry.journey).toBeTypeOf("function");
    expect(options.telemetry.failure).toBeTypeOf("function");
    expect(options.telemetry.draws).toBeTypeOf("function");
    expect(options.confirmDrawTickets).toBe(confirmDrawTickets);
  });

  it("logs an unexpected draw-skip at error and an expected one at warning, never error for draw-skipped", async () => {
    const { telemetry } = await flowOptions();
    telemetry.failure("draw-skipped", { reason: "signature", context: { skipped: "no VRF signer" } });
    telemetry.draws(0, "no VRF signer");
    // draw-skipped is expected (Jollity's policy): warning, not error
    expect(mocks.error).not.toHaveBeenCalledWith("draw-skipped: {skipped}", expect.anything());
    expect(mocks.warning).toHaveBeenCalledWith("draw-skipped: {skipped}", expect.objectContaining({ skipped: "no VRF signer" }));
    // an unexpected signup-failed still files an error
    telemetry.failure("signup-failed", { reason: "window-closed", context: {} });
    expect(mocks.error).toHaveBeenCalledWith("sign-up failure {kind}: {reason}", expect.objectContaining({ kind: "signup-failed", reason: "window-closed" }));
  });

  it("logs the player's own refusal, an unfunded seat and retried attempts at warning only", async () => {
    const { telemetry } = await flowOptions();
    telemetry.failure("signup-failed", { reason: "signing-refused", context: {} });
    telemetry.failure("signup-failed", { reason: "not-eligible", context: {} });
    telemetry.failure("signup-failed", { reason: "timeout", context: { retrying: "true" } });
    expect(mocks.error).not.toHaveBeenCalled();
    expect(mocks.warning).toHaveBeenCalledTimes(3);
    expect(mocks.warning).toHaveBeenCalledWith("sign-up failure {kind}: {reason}", expect.objectContaining({ reason: "signing-refused" }));
    expect(mocks.warning).toHaveBeenCalledWith("sign-up failure {kind}: {reason}", expect.objectContaining({ reason: "not-eligible" }));
    expect(mocks.warning).toHaveBeenCalledWith("sign-up failure {kind}: {reason}", expect.objectContaining({ reason: "timeout" }));
  });

  it("finishes a successful bind and a retried attempt as ok, a failure as not ok", async () => {
    const { telemetry } = await flowOptions();
    const finish = vi.fn();
    mocks.openFlow.mockReturnValue({ stage: vi.fn(), set: vi.fn(), finish });
    telemetry.journey("person").end("bound");
    telemetry.journey("person").end("already-bound");
    telemetry.journey("game-signup").end("retrying");
    telemetry.journey("game-signup").end("unbound");
    telemetry.journey("game-signup").end("landed");
    for (const call of finish.mock.calls) expect(call[0].ok).toBe(true);
    telemetry.journey("game-signup").end("failed");
    expect(finish).toHaveBeenLastCalledWith(expect.objectContaining({ kind: "failed", ok: false }));
  });
});

describe("confirmDrawTickets", () => {
  it("logs an error when the player holds no ticket in a scheduled draw (#68)", async () => {
    mocks.getPeopleClient.mockResolvedValue({ api: peopleApi([{ type: "Account", value: { account_id: OTHER } }]) });
    await confirmDrawTickets(SEAT, null);
    expect(mocks.error).toHaveBeenCalledWith(
      "signed up WITHOUT a prize-draw ticket for game {game}",
      expect.objectContaining({ game: 367, missing: ["0xevent01"], why: "unknown" }),
    );
  });

  it("logs only info for the deliberate #167 exclusion (not-member-yet)", async () => {
    mocks.getPeopleClient.mockResolvedValue({ api: peopleApi([]) });
    await confirmDrawTickets(SEAT, "not-member-yet");
    expect(mocks.error).not.toHaveBeenCalled();
    expect(mocks.info).toHaveBeenCalledWith(
      "left out of the prize draw for game {game}: this game cannot make the player a member",
      expect.objectContaining({ game: 367 }),
    );
  });

  it("says the player is in the draw when every scheduled draw holds their ticket", async () => {
    mocks.getPeopleClient.mockResolvedValue({ api: peopleApi([{ type: "Account", value: { account_id: SEAT } }]) });
    await confirmDrawTickets(SEAT, null);
    expect(mocks.error).not.toHaveBeenCalled();
    expect(mocks.info).toHaveBeenCalledWith("in the prize draw for game {game} ({draws} draws)", expect.objectContaining({ game: 367, draws: 1 }));
  });

  it("warns and moves on when the draw read fails", async () => {
    mocks.getPeopleClient.mockRejectedValue(new Error("no answer"));
    await confirmDrawTickets(SEAT, null);
    expect(mocks.error).not.toHaveBeenCalled();
    expect(mocks.warning).toHaveBeenCalledWith("could not check the prize-draw ticket: {detail}", expect.objectContaining({ detail: "no answer" }));
  });
});

describe("one returning-player registration", () => {
  const index = 17;
  const ends = () => Math.floor(Date.now() / 1000) + 180;
  function manualFlowOptions(): SignUpFlowOptions {
    return mocks.createSignUpFlow.mock.lastCall![0];
  }

  function submitManual(options: RegisterOptions) {
    const surface = manualFlowOptions();
    if (!("submitRegistration" in surface)) throw new Error("Manual registration is missing");
    return surface.submitRegistration(options);
  }

  async function realManualFlow(onFinish = vi.fn(), tickets = vi.fn(), gameIndex = index) {
    const { createSignUpFlow } = await vi.importActual<typeof import("@individuality/sign-up")>("@individuality/sign-up");
    const flow = createSignUpFlow({ ...manualFlowOptions(), confirmDrawTickets: tickets, nameGate: null, telemetry: {
      journey: () => ({ set: vi.fn(), markSad: vi.fn(), step: () => ({ end: vi.fn() }), end: onFinish }),
      count: vi.fn(), distribution: vi.fn(), failure: vi.fn(),
    } });
    flow.setSlot(gameIndex, { index: gameIndex, registrationEnds: ends(), gamePlayTime: ends() + 300 });
    return flow;
  }

  async function prepare(path = "returning", sign = async () => "signed", gameIndex = index, personhood?: PersonhoodProver, account = SEAT) {
    const seat = { ready: true, open: true, registered: false, path, required: 0n, funds: { free: 1n, deposit: 0n }, requirement: { gameIndex } };
    const readSeat = vi.fn(async () => seat);
    const game = vi.fn(async () => ({ index: gameIndex, state: { type: "Registration" }, registration_ends: ends() }));
    const submit = vi.fn(async (_tx: object, signer: (payload: object, options: object) => Promise<string>) => {
      await signer({ context: { bestBlockHash: "best", bestBlockHeight: 100 }, extensions: [] }, {});
      return { ok: true };
    });
    const signer = Object.assign(sign, { publicKey: new Uint8Array(32), signBytes: vi.fn() });
    const register = vi.fn(async (caps: { personhood?: PersonhoodProver; signer: typeof signer; submit: (tx: object, sign: typeof signer, options: object) => Promise<{ ok: boolean; code?: string }> }, _identifier: Uint8Array, _options: RegisterOptions) => {
      const result = await caps.submit({}, caps.signer, {});
      return result.ok ? result : { ...result, error: result.code };
    });
    const player = vi.fn(async () => ({ registered: false }));
    mocks.signUpFlowChain.mockReturnValue({ seat: readSeat, player, game, register });
    mocks.hostGameRegistrationCapabilities.mockResolvedValue({ ok: true, value: { account: { address: account }, signer, submit, personhood } });
    const signUp = await createGameSignUp(account, OTHER);
    if (!signUp) throw new Error("fixture has no sign-up");
    const renew = (seconds = 60, signal = new AbortController().signal) => signUp.renew({ index: gameIndex, ends: Math.floor(Date.now() / 1000) + seconds, signal });
    return { seat, readSeat, player, game, register, submit, renew };
  }

  describe("full prize-draw tickets", () => {
    const start = new Date("2026-12-01T12:00:00Z").getTime();
    beforeEach(() => {
      vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
      vi.setSystemTime(start);
    });
    afterEach(() => { vi.useRealTimers(); });

    async function ticketPlayer({ established = false, stalledRead = false, account = SEAT } = {}) {
      const finalizedBlock$ = new BehaviorSubject({ hash: established ? "rebuilt" : "old" });
      const key = "0x" + "ab".repeat(32);
      mocks.readDeclaredRingKey.mockResolvedValue({ kind: "found", key });
      // Slot 5 is already assigned. Only the rebuilt root covers it.
      const member = vi.fn(async () => ({ type: "Included", value: { ring_index: 0, ring_page: 0, ring_position: 5 } }));
      const status = async (_ring: string, _index: number, at: { at: string }) =>
        stalledRead ? new Promise<never>(() => {}) : { total: 7, included: at.at === "rebuilt" ? 6 : 5 };
      const root = async (_ring: string, _index: number, at: { at: string }) => ({ revision: at.at === "rebuilt" ? 5 : 4 });
      const staleRings = vi.fn(async (): Promise<[]> => []);
      mocks.getPeopleClient.mockResolvedValue({
        network: { dotnsSuffix: "paseo", peopleChain: { genesisHash: "test" } },
        client: { getTypedApi: () => ({}), finalizedBlock$ },
        api: { query: { Members: { Members: { getValue: member }, RingKeysStatus: { getValue: status },
          Root: { getValue: root }, StaleRings: { getEntries: staleRings } } } },
      });
      const hostReady = vi.fn(() => finalizedBlock$.value.hash === "rebuilt");
      const prove = vi.fn<PersonhoodProver["prove"]>(async (_ring, context) => {
        if (!hostReady()) throw new Error("The host refused the full proof", {
          cause: { tag: "Domain", value: { tag: "V1", value: { tag: "NotMember" } } },
        });
        const suffix = { tag: "Raw", value: new Uint8Array(32) } as const;
        return { ringIndex: 0, ringRevision: 5, proof: Uint8Array.of(1),
          contextualAlias: { alias: new Uint8Array(32), context: productContext(context.productId, suffix) } };
      });
      const { register, submit, renew, game } = await prepare("returning", async () => "signed", index, { holds: async () => true, prove }, account);
      game.mockResolvedValue({ index, state: { type: "Registration" }, registration_ends: start / 1000 + 60 });
      if (!established) writePersonhoodRegistration(OTHER, { status: "sent", candidate: account, txHash: "0xfeed", at: start, nonce: 7 });
      const preparing = Promise.withResolvers<void>();
      register.mockImplementation(async (caps) => {
        preparing.resolve();
        const ring = { key: "full", owner: "peopl.paseo", ring: peopleRing("0x00") } as const;
        const entries = await mintAliasAirdropVrfs((context, message) => caps.personhood!.prove(ring, context, message), {
          eventIds: ["0x" + "00".repeat(32)], productId: "dim2.paseo", registrant: { tag: "Account", accountAddress: account },
        });
        await caps.submit({ ticket: entries.ok ? entries.value.revision : null }, Object.assign(
          () => signAtTip(caps.signer, 102, async () => 8), caps.signer), {});
        return { ok: true };
      });
      const flow = await realManualFlow();
      return { finalizedBlock$, member, key, staleRings, hostReady, prove, submit, renew, tap: flow.register!, preparing: preparing.promise };
    }

    it("keeps one ticketed renewal per returning player after each opted in the previous game", async () => {
      for (const account of [SEAT, OTHER]) {
        // Each host has its own storage. Generate the previous receipt through a real manual flow.
        mocks.markers.clear();
        localStorage.clear();
        const previous = await prepare("free", undefined, index - 1, undefined, account);
        const first = await realManualFlow(undefined, undefined, index - 1);
        await first.register!();
        expect(previous.submit).toHaveBeenCalledOnce();
        expect(mocks.markers.get("humanity.weekly-registration.test." + account + ".16.submitted")).toBe(true);

        const established = account === SEAT;
        const player = await ticketPlayer({ account, established });
        const attempt = player.renew();
        await player.preparing;
        if (!established) {
          // The promotion receipt has nonce 7. The rebuilt ring can now prove this member.
          player.finalizedBlock$.next({ hash: "rebuilt" });
        }
        expect(await attempt).toBe("registered");
        expect(await player.renew()).toBe("pending");
        expect(player.submit.mock.calls.map(([tx]) => tx)).toEqual([{ ticket: 5 }]);
      }
    });

    it.each(["renewal", "manual tap"])("%s issues an established member’s ticket immediately when coverage reads would fail", async (source) => {
      const { renew, tap, preparing, submit, staleRings, prove } = await ticketPlayer({ established: true });
      staleRings.mockRejectedValue(new Error("Cannot read stale rings"));
      const attempt = source === "renewal" ? renew(60) : tap();
      await preparing;
      await vi.advanceTimersByTimeAsync(0);
      const immediate = submit.mock.calls.length;
      await vi.advanceTimersByTimeAsync(30_000);
      await attempt;
      expect(immediate).toBe(1);
      expect(submit).toHaveBeenCalledOnce();
      expect(submit.mock.calls[0]![0]).toEqual({ ticket: 5 });
      expect(prove).toHaveBeenCalledOnce();
      expect(mocks.readDeclaredRingKey).not.toHaveBeenCalled();
    });

    it.each(["failed", "stalled"])("tries the host again after a %s coverage read", async (reason) => {
      const { renew, submit, preparing, hostReady, member, prove } = await ticketPlayer({ stalledRead: reason === "stalled" });
      hostReady.mockReturnValueOnce(false).mockReturnValue(true);
      if (reason === "failed") member.mockRejectedValue(new Error("Cannot read the member slot"));
      const attempt = renew(60);
      await preparing;
      await vi.advanceTimersByTimeAsync(reason === "failed" ? 0 : 30_000);
      const submitted = submit.mock.calls.length;
      if (reason === "failed") await vi.advanceTimersByTimeAsync(30_000);
      await attempt;
      expect(submitted).toBe(1);
      expect(submit).toHaveBeenCalledOnce();
      expect(submit.mock.calls[0]![0]).toEqual({ ticket: 5 });
      expect(prove).toHaveBeenCalledTimes(2);
    });

    it.each(["renewal", "manual tap"])("%s waits for the finalized root and submits one seat with its ticket", async (source) => {
      const { renew, tap, preparing, submit, finalizedBlock$, member, key, staleRings, prove } = await ticketPlayer();
      const attempt = source === "renewal" ? renew(60) : tap();
      await preparing;
      await vi.advanceTimersByTimeAsync(16_000);
      expect(submit).not.toHaveBeenCalled();
      const initialProofs = prove.mock.calls.length;
      expect(member).toHaveBeenCalledWith(expect.any(String), key, expect.objectContaining({ at: "old" }));
      finalizedBlock$.next({ hash: "rebuilt" });
      await attempt;
      expect(initialProofs).toBe(1);
      expect(staleRings).not.toHaveBeenCalled();
      expect(submit).toHaveBeenCalledOnce();
      expect(submit.mock.calls[0]![0]).toEqual({ ticket: 5 });
      expect(mocks.markers.get("humanity.weekly-registration.test." + SEAT + ".17.submitted")).toBe(true);
      expect(mocks.info).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ outcome: "covered", waitMs: 16_000 }));
      expect(finalizedBlock$.observed).toBe(false);
    });

    it.each(["renewal", "manual tap"])("%s preserves the seat with 30 seconds left if the host still cannot prove membership", async (source) => {
      const { renew, tap, preparing, submit, finalizedBlock$, prove } = await ticketPlayer();
      const attempt = source === "renewal" ? renew(60) : tap();
      await preparing;
      await vi.advanceTimersByTimeAsync(29_999);
      expect(submit).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      await attempt;
      expect(prove).toHaveBeenCalledTimes(2);
      expect(submit).toHaveBeenCalledOnce();
      expect(submit.mock.calls[0]![0]).toEqual({ ticket: null });
      expect(mocks.info).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ outcome: "cutoff", waitMs: 30_000 }));
      expect(finalizedBlock$.observed).toBe(false);
    });

    it("does not retry a proof the player declined", async () => {
      const { renew, prove, submit } = await ticketPlayer();
      prove.mockRejectedValueOnce(new Error("The host refused the full proof", {
        cause: { tag: "Domain", value: { tag: "V1", value: { tag: "Rejected" } } },
      }));
      expect(await renew(60)).toBe("registered");
      expect(prove).toHaveBeenCalledOnce();
      expect(mocks.readDeclaredRingKey).not.toHaveBeenCalled();
      expect(submit.mock.calls.map(([tx]) => tx)).toEqual([{ ticket: null }]);
    });

    it("releases the wait on cancellation and never signs when a later root covers the slot", async () => {
      const { renew, preparing, submit, finalizedBlock$ } = await ticketPlayer();
      const controller = new AbortController();
      const attempt = renew(60, controller.signal);
      await preparing;
      await vi.advanceTimersByTimeAsync(1);
      expect(finalizedBlock$.observed).toBe(true);
      controller.abort();
      await attempt;
      finalizedBlock$.next({ hash: "rebuilt" });
      await vi.advanceTimersByTimeAsync(0);
      expect(finalizedBlock$.observed).toBe(false);
      expect(submit).not.toHaveBeenCalled();
      expect(mocks.markers.has("humanity.weekly-registration.test." + SEAT + ".17.prompted")).toBe(false);
    });
  });

  it("keeps the submitted identifier when a manual tap overlaps a delayed automatic key write", async () => {
    const { renew, register } = await prepare();
    const flow = await realManualFlow();
    const writing = Promise.withResolvers<void>();
    const resume = Promise.withResolvers<void>();
    let keyWrites = 0;
    mocks.beforeWrite.mockImplementation(async (key) => {
      if (key === COMMUNICATION_KEY_KEY && ++keyWrites === 1) {
        writing.resolve();
        await resume.promise;
      }
    });
    const automatic = renew();
    await writing.promise;
    const manual = flow.register!().catch(() => {});
    await new Promise<void>((resolve) => setImmediate(resolve));
    resume.resolve();
    await Promise.all([automatic, manual]);
    expect(keyWrites).toBe(1);
    expect(register).toHaveBeenCalledOnce();
    const stored = await communicationKeyStore(async () => ({ readJSON: async (key) => mocks.markers.get(key) })).read();
    expect(matchCommunicationKey([stored], register.mock.calls[0]![1]) !== null).toBe(true);
    expect(reusableCommunicationKey(stored, index) !== null).toBe(true);
  });

  it("lets a new tap write and sign while an expired advisory write is still unanswered", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    const writing = Promise.withResolvers<void>();
    const resume = Promise.withResolvers<void>();
    try {
      const { renew, register } = await prepare();
      mocks.writeRegistration.mockImplementationOnce(async () => {
        writing.resolve();
        await resume.promise;
      });
      const first = renew(300);
      await writing.promise;
      await vi.advanceTimersByTimeAsync(120_001);
      expect(await first).toBe("failed");
      const next = submitManual({ gameIndex: index, preparedRoute: "returning" });
      await vi.advanceTimersByTimeAsync(120_001);
      expect((await next).ok).toBe(true);
      resume.resolve();
      await vi.advanceTimersByTimeAsync(0);
      expect(register).toHaveBeenCalledOnce();
      expect(mocks.writeRegistration.mock.calls.map(([record]) => record?.phase)).toEqual(["registering", "registering", "registered"]);
    } finally { resume.resolve(); vi.useRealTimers(); }
  });

  it("a late key write after timeout keeps the next tap from releasing a different key", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    const writing = Promise.withResolvers<void>();
    const resume = Promise.withResolvers<void>();
    try {
      const { renew, register, submit } = await prepare();
      const delivered = vi.fn();
      submit.mockImplementation(async (_tx, signer) => {
        delivered(await signer({}, {}));
        return { ok: true };
      });
      mocks.beforeWrite.mockImplementation(async (key) => {
        if (key.startsWith(COMMUNICATION_KEY_KEY)) { writing.resolve(); await resume.promise; }
      });
      const first = renew(300);
      await writing.promise;
      await vi.advanceTimersByTimeAsync(120_001);
      await first;
      const next = await submitManual({ gameIndex: index, preparedRoute: "returning" });
      expect(next.ok).toBe(false);
      resume.resolve();
      await vi.advanceTimersByTimeAsync(0);
      expect(register).toHaveBeenCalledOnce();
      expect(delivered).not.toHaveBeenCalled();
    } finally { resume.resolve(); vi.useRealTimers(); }
  });

  it("orders a new game's handoff after the previous game's timed-out key write", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    const writing = Promise.withResolvers<void>();
    const resume = Promise.withResolvers<void>();
    try {
      const first = await prepare();
      const delivered = vi.fn();
      first.submit.mockImplementation(async (_tx, signer) => {
        delivered(await signer({}, {}));
        return { ok: true };
      });
      mocks.beforeWrite.mockImplementation(async (key) => {
        if (key !== COMMUNICATION_KEY_KEY) return;
        mocks.beforeWrite.mockResolvedValue(undefined);
        writing.resolve();
        await resume.promise;
      });
      const stalled = first.renew(300);
      await writing.promise;
      await vi.advanceTimersByTimeAsync(120_001);
      expect(await stalled).toBe("unknown");

      const approved = Promise.withResolvers<void>();
      const next = await prepare("returning", async () => { approved.resolve(); return "signed"; }, index + 1);
      const registration = submitManual({ gameIndex: index + 1, preparedRoute: "returning" });
      await approved.promise;
      await new Promise<void>((resolve) => setImmediate(resolve));
      resume.resolve();
      expect((await registration).ok).toBe(true);
      await vi.advanceTimersByTimeAsync(0);
      expect(delivered).not.toHaveBeenCalled();
      await expectJollityCanSignal(next.register.mock.calls[0]![1]);
    } finally { resume.resolve(); vi.useRealTimers(); }
  });

  it("leaves a game available for a fresh tap when its wait for the key slot expires", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    const resume = Promise.withResolvers<void>();
    try {
      const { register } = await prepare();
      const tap = () => submitManual({ gameIndex: index, preparedRoute: "returning" });
      const holding = Promise.withResolvers<void>();
      const previous = navigator.locks.request(COMMUNICATION_KEY_KEY, () => {
        holding.resolve();
        return resume.promise;
      });
      await holding.promise;
      const waiting = tap();
      await vi.waitFor(async () => {
        const { pending } = await navigator.locks.query();
        expect(pending?.some((lock) => lock.name === COMMUNICATION_KEY_KEY)).toBe(true);
      });
      await vi.advanceTimersByTimeAsync(120_001);
      expect((await waiting).ok).toBe(false);
      resume.resolve();
      await previous;
      expect(mocks.markers.has(COMMUNICATION_KEY_KEY)).toBe(false);
      expect((await tap()).ok).toBe(true);
      await expectJollityCanSignal(register.mock.calls[1]![1]);
    } finally { resume.resolve(); vi.useRealTimers(); }
  });

  it("keeps the new game's key when the previous game's reservation lands after it", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    const writing = Promise.withResolvers<void>();
    const resume = Promise.withResolvers<void>();
    try {
      const first = await prepare();
      const delivered = vi.fn();
      first.submit.mockImplementation(async (_tx, signer) => {
        delivered(await signer({}, {}));
        return { ok: true };
      });
      mocks.beforeWrite.mockImplementation(async (key) => {
        if (!key.endsWith("." + index)) return;
        writing.resolve();
        await resume.promise;
      });
      const stalled = first.renew(300);
      await writing.promise;
      await vi.advanceTimersByTimeAsync(120_001);
      expect(await stalled).toBe("failed");
      const next = await prepare("returning", undefined, index + 1);
      expect((await submitManual({ gameIndex: index + 1, preparedRoute: "returning" })).ok).toBe(true);
      resume.resolve();
      await vi.advanceTimersByTimeAsync(0);
      expect(delivered).not.toHaveBeenCalled();
      await expectJollityCanSignal(next.register.mock.calls[0]![1]);
    } finally { resume.resolve(); vi.useRealTimers(); }
  });

  it("requires a Humanity submission even when the player attended the reserved game elsewhere", async () => {
    const first = await prepare();
    mocks.beforeWrite.mockImplementation(async (key) => {
      if (key.startsWith(COMMUNICATION_KEY_KEY)) throw new Error("key write failed");
    });
    expect(await first.renew()).toBe("unknown");
    mocks.beforeWrite.mockResolvedValue(undefined);
    const next = await prepare("returning", undefined, index + 1);
    expect(await next.renew()).toBe("manual");
    expect(next.register).not.toHaveBeenCalled();
  });

  it.each(["broadcast", "landed"])("renews after a Humanity %s and attendance in the preceding game", async (evidence) => {
    const first = await prepare();
    if (evidence === "broadcast") {
      first.register.mockImplementationOnce(async (caps, _id, options) => {
        await caps.submit({}, caps.signer, {});
        options.onBroadcast?.();
        return { ok: false, error: "confirmation lost" };
      });
    }
    expect(await first.renew()).toBe(evidence === "broadcast" ? "unknown" : "registered");
    const next = await prepare("returning", undefined, index + 1);
    expect(await next.renew()).toBe("registered");
  });

  it("treats a seat discovered under the lock as already registered without crediting this tap", async () => {
    const { seat, readSeat, register } = await prepare();
    readSeat.mockResolvedValueOnce(seat).mockResolvedValue({ ...seat, registered: true });
    const finished = vi.fn();
    const tickets = vi.fn();
    const flow = await realManualFlow(finished, tickets);
    await flow.register!();
    expect(register).not.toHaveBeenCalled();
    expect(finished.mock.calls.map(([kind]) => kind)).toEqual(["already-registered"]);
    expect(flow.optimistic().registered).toBe(false);
    expect(tickets).not.toHaveBeenCalled();
    expect(mocks.recordMutation).not.toHaveBeenCalled();
  });

  it("passes a manual signing decline through the real flow and accepts a new explicit tap", async () => {
    const { submit } = await prepare();
    submit.mockImplementationOnce(async () => ({ ok: false, code: "SigningRejected" }));
    const flow = await realManualFlow();
    await expect(flow.register!()).rejects.toMatchObject({ code: "SigningRejected" });
    await flow.register!();
    expect(submit).toHaveBeenCalledTimes(2);
  });

  it("honors a manual decline before a queued automatic renewal", async () => {
    const asked = Promise.withResolvers<void>();
    const answer = Promise.withResolvers<string>();
    const sign = vi.fn(async () => "signed").mockImplementationOnce(() => { asked.resolve(); return answer.promise; });
    const { renew, submit } = await prepare("returning", sign);
    submit.mockImplementationOnce(async (_tx, signer) => {
      try { await signer({}, {}); } catch { return { ok: false, code: "SigningRejected" }; }
      return { ok: true };
    });
    const flow = await realManualFlow();
    const manual = flow.register!().catch(() => {});
    await asked.promise;
    const queued = renew();
    answer.reject(new Error("declined"));
    await manual;
    expect(await queued).toBe("manual");
    expect(sign).toHaveBeenCalledOnce();
  });

  it("reads the landed bind under the same lock as membership", async () => {
    let bound = false;
    const bind = vi.fn(async () => ({ kind: bound ? "already-bound" : "bound" }));
    mocks.signUpFlowChain.mockReturnValue({ bind });
    await createGameSignUp(SEAT);
    const { chain, capabilities } = manualFlowOptions();
    let pending!: ReturnType<typeof chain.bind>;
    await locks.request("humanity.game-account-submit." + SEAT, async () => {
      pending = chain.bind(capabilities!);
      await Promise.resolve();
      expect(bind).not.toHaveBeenCalled();
      bound = true;
    });
    expect(await pending).toEqual({ kind: "already-bound" });
    expect(bind).toHaveBeenCalledWith(capabilities, { signal: expect.anything() });
  });

  it("withholds a signature when the page hides during the release write", async () => {
    const { renew, submit } = await prepare();
    const delivered = vi.fn();
    submit.mockImplementation(async (_tx, signer) => {
      delivered(await signer({}, {}));
      return { ok: true };
    });
    const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
    mocks.beforeWrite.mockImplementation(async (key) => {
      if (key.endsWith(".17")) visibility.mockReturnValue("hidden");
    });
    try {
      await renew();
      expect(delivered).not.toHaveBeenCalled();
    } finally { visibility.mockRestore(); }
  });

  it.each(["AlreadyRegistered", "success"])("waits for the local broadcast result on page return: %s", async (outcome) => {
    const { register, player } = await prepare();
    const settle = Promise.withResolvers<void>();
    const visibility = vi.spyOn(document, "visibilityState", "get");
    const finished = vi.fn();
    const tickets = vi.fn();
    try {
      register.mockImplementationOnce(async (caps, _id, options) => {
        await caps.submit({}, caps.signer, {});
        options.onBroadcast?.();
        await settle.promise;
        return outcome === "success" ? { ok: true } : { ok: false, code: outcome, error: outcome };
      });
      const flow = await realManualFlow(finished, tickets);
      await flow.register!();
      visibility.mockReturnValue("hidden");
      document.dispatchEvent(new Event("visibilitychange"));
      player.mockResolvedValue({ registered: true });
      visibility.mockReturnValue("visible");
      document.dispatchEvent(new Event("visibilitychange"));
      await new Promise<void>((resolve) => setImmediate(resolve));
      expect(finished).not.toHaveBeenCalled();
      expect(tickets).not.toHaveBeenCalled();
      settle.resolve();
      await new Promise<void>((resolve) => setImmediate(resolve));
      expect(finished.mock.calls.map(([kind]) => kind)).toEqual([outcome === "success" ? "landed" : "already-registered"]);
      expect(tickets).toHaveBeenCalledTimes(outcome === "success" ? 1 : 0);
    } finally { settle.resolve(); visibility.mockRestore(); }
  });

  it("a manual broadcast at 85 seconds stays live through finality at 95 seconds", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    try {
      const { register } = await prepare();
      const started = Promise.withResolvers<void>();
      register.mockImplementationOnce(async (caps, _id, options) => {
        await caps.submit({}, caps.signer, {});
        started.resolve();
        await new Promise((resolve) => setTimeout(resolve, 85_000));
        options.onBroadcast?.();
        await new Promise((resolve) => setTimeout(resolve, 10_000));
        return { ok: true };
      });
      const finished = vi.fn();
      const flow = await realManualFlow(finished);
      const manual = flow.register!().catch(() => {});
      await started.promise;
      await vi.advanceTimersByTimeAsync(85_000);
      expect(flow.optimistic().registered).toBe(true);
      expect(mocks.recordMutation.mock.calls.map((entry) => entry[1])).toEqual(["submitted", "unknown"]);
      await vi.advanceTimersByTimeAsync(10_000);
      await manual;
      expect(finished.mock.calls.map(([kind]) => kind)).toEqual(["landed"]);
      expect(mocks.recordMutation.mock.lastCall?.[1]).toBe("finalized");
      expect(register).toHaveBeenCalledOnce();
    } finally { vi.useRealTimers(); }
  });

  it("gives renewal its full signing deadline after a slow promotion releases the account", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    const included = Promise.withResolvers<void>();
    const reading = Promise.withResolvers<void>();
    const resume = Promise.withResolvers<void>();
    try {
      vi.setSystemTime(new Date("2026-12-01T12:00:00Z"));
      const sign = vi.fn(async () => "signed");
      const { seat, readSeat, renew } = await prepare("returning", sign);
      readSeat.mockImplementationOnce(async () => {
        reading.resolve();
        await resume.promise;
        return seat;
      });
      const promotion = locks.request("humanity.game-account-submit." + SEAT, () => included.promise);
      const renewal = renew(300);
      await vi.advanceTimersByTimeAsync(115_000);
      included.resolve();
      await promotion;
      await reading.promise;
      await vi.advanceTimersByTimeAsync(20_000);
      resume.resolve();
      expect(await renewal).toBe("registered");
      expect(sign).toHaveBeenCalledOnce();
      expect(mocks.info).toHaveBeenCalledWith(expect.any(String), { submissionSecondsLeft: 100, gameSecondsLeft: 165 });
    } finally {
      included.resolve();
      resume.resolve();
      vi.useRealTimers();
    }
  });

  it("returns to Register when the second tab still sees the promotion nonce", async () => {
    const sign = vi.fn(async () => "signed");
    const { register, renew } = await prepare("returning", sign);
    const receipt = { status: "sent" as const, candidate: SEAT, txHash: "0xfeed", at: Date.now(), nonce: 7 };
    writePersonhoodRegistration(OTHER, receipt);
    let tip = 100;
    register.mockImplementation(async (caps) => {
      await caps.submit({}, Object.assign(() => signAtTip(caps.signer, tip, async () => tip === 100 ? 7 : 8), caps.signer), {});
      return { ok: true };
    });
    expect(await renew()).toBe("manual");
    expect(sign).not.toHaveBeenCalled();
    expect(mocks.markers.has("humanity.weekly-registration.test." + SEAT + ".17")).toBe(false);
    tip++;
    expect(await renew()).toBe("registered");
    expect(sign).toHaveBeenCalledOnce();
  });

  it("uses the chain nonce for a manual deposit seat after promotion", async () => {
    const sign = vi.fn(async () => "signed");
    const { register } = await prepare("deposit", sign);
    const receipt = { status: "stopped" as const, kind: "failed" as const, candidate: SEAT, attempts: 1, at: Date.now(), nonce: 7 };
    writePersonhoodRegistration(OTHER, receipt);
    let nonce = 7;
    register.mockImplementation(async (caps) => {
      await caps.submit({}, Object.assign(() => signAtTip(caps.signer, 102, async () => nonce, false), caps.signer), {});
      return { ok: true };
    });
    expect((await submitManual({ gameIndex: index, preparedRoute: "deposit" })).ok).toBe(false);
    expect(sign).not.toHaveBeenCalled();
    nonce++;
    expect((await submitManual({ gameIndex: index, preparedRoute: "deposit" })).ok).toBe(true);
    expect(sign).toHaveBeenCalledOnce();
  });

  it("drops a queued renewal at game closure without waiting for membership", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    const release = Promise.withResolvers<void>();
    try {
      const { renew, readSeat } = await prepare();
      const holding = Promise.withResolvers<void>();
      const promotion = locks.request("humanity.game-account-submit." + SEAT, () => {
        holding.resolve();
        return release.promise;
      });
      await holding.promise;
      const renewal = renew(5);
      await vi.advanceTimersByTimeAsync(6_000);
      expect(await renewal).toBe("closed");
      expect(readSeat).not.toHaveBeenCalled();
      release.resolve();
      await promotion;
      expect(readSeat).not.toHaveBeenCalled();
    } finally { release.resolve(); vi.useRealTimers(); }
  });

  it("never asks the host to sign when cancelled during the SDK nonce read", async () => {
    const sign = vi.fn(async () => "signed");
    const { register, renew } = await prepare("returning", sign);
    const controller = new AbortController();
    const reading = Promise.withResolvers<void>();
    const nonce = Promise.withResolvers<number>();
    const finished = Promise.withResolvers<void>();
    register.mockImplementationOnce(async (caps) => {
      try {
        await caps.submit({}, Object.assign(() => signAtTip(caps.signer, 100, () => {
          reading.resolve();
          return nonce.promise;
        }), caps.signer), {});
        return { ok: true };
      } finally { finished.resolve(); }
    });
    const renewal = renew(60, controller.signal);
    await reading.promise;
    controller.abort();
    await renewal;
    nonce.resolve(8);
    await finished.promise;
    expect(sign).not.toHaveBeenCalled();
    expect(mocks.markers.has("humanity.weekly-registration.test." + SEAT + ".17.prompted")).toBe(false);
  });

  it("discards host approval after two minutes even when the timeout callback is delayed", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const { renew } = await prepare("returning", async () => {
        vi.setSystemTime(Date.now() + 121_000);
        return "signed";
      });
      expect(await renew(300)).toBe("failed");
      expect(mocks.markers.has("humanity.weekly-registration.test." + SEAT + ".17")).toBe(false);
    } finally { vi.useRealTimers(); }
  });

  it.each(["target", "chain"])("releases a stalled renewal when the %s registration window closes", async (source) => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    const reading = Promise.withResolvers<void>();
    const resume = Promise.withResolvers<void>();
    try {
      const { readSeat, game, renew, seat } = await prepare();
      const closing = Math.floor(Date.now() / 1000) + 5;
      if (source === "chain") {
        game.mockResolvedValue({ index, state: { type: "Registration" }, registration_ends: closing });
        readSeat.mockResolvedValueOnce(seat);
      }
      readSeat.mockImplementation(async () => { reading.resolve(); await resume.promise; return seat; });
      const renewal = renew(source === "target" ? 5 : 300);
      await reading.promise;
      const acquired = vi.fn();
      const next = locks.request("humanity.game-account-submit." + SEAT, acquired);
      await vi.advanceTimersByTimeAsync(6_000);
      await new Promise<void>((resolve) => setImmediate(resolve));
      try {
        expect(acquired).toHaveBeenCalledOnce();
        expect(await renewal).toBe("closed");
      } finally { resume.resolve(); await Promise.all([renewal, next]); }
    } finally { resume.resolve(); vi.useRealTimers(); }
  });

  it("releases a stalled seat read at the deadline and discards its late result", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    const { seat, readSeat, submit, renew } = await prepare();
    const reading = Promise.withResolvers<void>();
    const resume = Promise.withResolvers<typeof seat>();
    readSeat.mockImplementationOnce(() => { reading.resolve(); return resume.promise; });
    try {
      const renewal = renew(300);
      await reading.promise;
      const promote = vi.fn();
      const promotion = navigator.locks.request("humanity.game-account-submit." + SEAT, promote);
      await vi.advanceTimersByTimeAsync(120_001);
      expect(await renewal).toBe("failed");
      await new Promise<void>((resolve) => setImmediate(resolve));
      expect((await navigator.locks.query()).pending).toHaveLength(0);
      resume.resolve(seat);
      await promotion;
      expect(promote).toHaveBeenCalledOnce();
      expect(submit).not.toHaveBeenCalled();
    } finally {
      resume.resolve(seat);
      vi.useRealTimers();
    }
  });

  it("reports a timed-out attempt once even if its adapter later fails", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    const { register, renew } = await prepare();
    const preparing = Promise.withResolvers<void>();
    const result = Promise.withResolvers<{ ok: boolean; error: string }>();
    register.mockImplementationOnce(() => { preparing.resolve(); return result.promise; });
    try {
      const renewal = renew(300);
      await preparing.promise;
      await vi.advanceTimersByTimeAsync(120_001);
      expect(await renewal).toBe("failed");
      result.resolve({ ok: false, error: "late adapter failure" });
      await vi.advanceTimersByTimeAsync(0);
      expect(mocks.error).toHaveBeenCalledTimes(1);
    } finally { vi.useRealTimers(); }
  });

  it("allows exactly one release when two tabs enter together and another opens later", async () => {
    const sign = vi.fn(async () => "signed");
    const first = await prepare("returning", sign);
    const second = await prepare("returning", sign);
    const results = await Promise.all([first.renew(), second.renew()]);
    expect([...results].sort()).toEqual(["pending", "registered"]);
    const winner = results[0] === "registered" ? first : second;
    await expectJollityCanSignal(winner.register.mock.calls[0]![1]);
    expect(await (await prepare("returning", sign)).renew()).toBe("pending");
    expect(sign).toHaveBeenCalledOnce();
  });

  it("requires the previous game's sign-up, then lets an explicit tap retry a declined approval", async () => {
    const sign = vi.fn(async () => "signed");
    const { renew, submit } = await prepare("returning", sign);
    const previous = "humanity.weekly-registration.test." + SEAT + ".16.submitted";
    mocks.markers.delete(previous);
    expect(await renew()).toBe("manual");
    expect(submit).not.toHaveBeenCalled();
    mocks.markers.set(previous, true);
    sign.mockRejectedValueOnce(new Error("declined"));
    submit.mockImplementationOnce(async (_tx, signer) => {
      try { await signer({}, {}); } catch { return { ok: false, code: "SigningRejected" }; }
      throw new Error("expected a declined signature");
    });
    expect(await renew()).toBe("refused");
    const reloaded = await prepare("returning", sign);
    expect(await reloaded.renew()).toBe("manual");
    expect(await submitManual({ gameIndex: index, preparedRoute: "returning" })).toEqual({ ok: true });
    expect(sign).toHaveBeenCalledTimes(2);
  });

  it("hands each of two Humanity registrations to Jollity with its own signalling key", async () => {
    const identifiers: Uint8Array[] = [];
    for (const account of [SEAT, OTHER]) {
      mocks.markers.clear();
      localStorage.clear();
      const { register } = await prepare("free", undefined, index, undefined, account);
      const flow = await realManualFlow();
      await flow.register!();
      expect(register).toHaveBeenCalledOnce();
      const identifier = register.mock.calls[0]![1];
      await expectJollityCanSignal(identifier, account);
      identifiers.push(identifier);
    }
    expect(identifiers[0]).not.toEqual(identifiers[1]);
  });

  it("a first-game tap signs once across a second client and a reopened client", async () => {
    mocks.markers.clear(); // No previous game or registration receipt.
    const sign = vi.fn(async () => "signed");
    const first = await prepare("free", sign);
    const flow = await realManualFlow();
    await flow.register!();
    expect(flow.optimistic().registered).toBe(true);
    expect(first.register).toHaveBeenCalledOnce();
    expect(sign).toHaveBeenCalledOnce();

    for (const visit of ["second tab", "reload"]) {
      const client = await prepare("free", sign);
      client.player.mockResolvedValue({ registered: true });
      expect(await client.renew(), visit).toBe("already-registered");
      expect(client.register, visit).not.toHaveBeenCalled();
    }
    expect(sign).toHaveBeenCalledOnce();
  });

  it("rechecks a released sign-up on a tap and on reload without signing twice", async () => {
    const sign = vi.fn(async () => "signed");
    const { renew, submit } = await prepare("returning", sign);
    submit.mockImplementationOnce(async (_tx, signer) => {
      await signer({ extensions: [], context: {} }, {});
      throw new Error("lost confirmation");
    });
    expect(await renew()).toBe("unknown");
    const otherTab = await prepare("returning", sign);
    const tap = () => submitManual({ gameIndex: index, preparedRoute: "returning" });
    const [manual] = await Promise.all([tap(), otherTab.renew()]);
    expect(manual.ok).toBe(false);
    await tap();
    expect(sign).toHaveBeenCalledTimes(1);
  });

  it("passes the freshly checked free seat to the manual SDK call and keeps a bind out of weekly submission", async () => {
    const { seat, readSeat, register } = await prepare("free");
    const tap = () => submitManual({ gameIndex: index, preparedRoute: "free" });
    seat.ready = false;
    expect((await tap()).ok).toBe(false);
    expect(register).not.toHaveBeenCalled();
    seat.ready = true;
    expect((await tap()).ok).toBe(true);
    expect(readSeat).toHaveBeenCalledWith(SEAT, { litePerson: true });
    expect(register).toHaveBeenCalledWith(expect.anything(), expect.anything(), expect.objectContaining({ seat }));
  });

  it("does not pin a stored nonce or mortality in the signer", async () => {
    const sign = vi.fn(async () => "signed");
    const { renew } = await prepare("returning", sign);
    expect(await renew()).toBe("registered");
    expect(sign.mock.calls[0]).toEqual([expect.any(Object), {}]);
    expect(localStorage.length).toBe(0);
  });

  it("leaves the signature to Jollity when its sign-up starts while membership holds the lock", async () => {
    const sign = vi.fn(async () => "signed");
    const { renew, register } = await prepare("returning", sign);
    let renewal!: ReturnType<typeof renew>;
    await navigator.locks.request("humanity.game-account-submit." + SEAT, () => {
      renewal = renew();
      mocks.blockingRecord.mockResolvedValue({ gameIndex: index, phase: "registering", surface: "chat" });
    });
    await renewal;
    expect(sign).not.toHaveBeenCalled();
    expect(register).not.toHaveBeenCalled();
  });

  it("ends Humanity’s unsent attempt when Jollity completes the registration", async () => {
    const sign = vi.fn(async () => "signed");
    const { renew } = await prepare("returning", sign);
    mocks.writeRegistration.mockImplementationOnce(async () => {
      mocks.blockingRecord.mockResolvedValue({ gameIndex: index, phase: "registered", surface: "app" });
    });
    expect(await renew()).toBe("pending");
    expect(sign).not.toHaveBeenCalled();
    expect(mocks.writeRegistration.mock.calls).toEqual([
      [expect.objectContaining({ surface: "humanity", phase: "registering" })], [null],
    ]);
  });

  it("leaves Register available when a pending sign-up cannot be read", async () => {
    mocks.blockingRecord.mockRejectedValue(new Error("host disconnected"));
    const sign = vi.fn(async () => "signed");
    const { renew } = await prepare("returning", sign);
    expect(await renew()).toBe("failed");
    expect(sign).not.toHaveBeenCalled();
  });

  it("checks for a competing sign-up at the real signer after the adapter starts", async () => {
    const sign = vi.fn(async () => "signed");
    const { renew, submit } = await prepare("returning", sign);
    submit.mockImplementationOnce(async (_tx, signer) => {
      mocks.blockingRecord.mockResolvedValue({ gameIndex: index, phase: "sent", surface: "app" });
      await signer({ context: { bestBlockHash: "best", bestBlockHeight: 100 }, extensions: [] }, {});
      return { ok: true };
    });
    await renew();
    expect(sign).not.toHaveBeenCalled();
  });

  it("submits once using the checked returning seat", async () => {
    const { seat, register, submit, renew } = await prepare();
    expect(await renew()).toBe("registered");
    expect(register).toHaveBeenCalledWith(expect.anything(), expect.anything(), expect.objectContaining({ seat }));
    expect(submit).toHaveBeenCalledTimes(1);
    await expectJollityCanSignal(register.mock.calls[0]![1]);
  });

  it.each(["free", "deposit", "unfunded"])("leaves a %s seat to Register", async (path) => {
    const { register, submit, renew } = await prepare(path);
    expect(await renew()).toBe("manual");
    expect(register).not.toHaveBeenCalled();
    expect(submit).not.toHaveBeenCalled();
  });

  it.each(["returning", "deposit", "free"] as const)("journals the verified %s transaction", async (route) => {
    const { renew } = await prepare(route);
    if (route === "returning") expect(await renew()).toBe("registered");
    else expect((await submitManual({ gameIndex: index, preparedRoute: route })).ok).toBe(true);
    const tx = route === "free" ? "Game.sign_up_with_account_lite_invite" : "Game.sign_up_with_account";
    expect(mocks.recordMutation.mock.calls).toEqual([[tx, "submitted", SEAT], [tx, "finalized", SEAT]]);
  });

  it("leaves an unlinked name to the manual path without asking for a signature", async () => {
    mocks.hasLinkedSeatName.mockResolvedValueOnce(false);
    const { submit, renew } = await prepare();
    expect(await renew()).toBe("manual");
    expect(mocks.hasLinkedSeatName).toHaveBeenCalledWith(SEAT);
    expect(submit).not.toHaveBeenCalled();
  });

  it("skips a registered player and a seat from a different game", async () => {
    const { seat, submit, renew } = await prepare();
    seat.registered = true;
    expect(await renew()).toBe("already-registered");
    seat.requirement.gameIndex++;
    expect(await renew()).toBe("closed");
    expect(submit).not.toHaveBeenCalled();
  });

  it("discards a signature returned after the deadline even when the timer has not run", async () => {
    const start = Date.now();
    const clock = vi.spyOn(Date, "now").mockReturnValue(start);
    try {
      const { renew } = await prepare("returning", async () => {
        clock.mockReturnValue(start + 61_000);
        return "late signature";
      });
      expect(await renew()).toBe("closed");
    } finally {
      clock.mockRestore();
    }
  });

  it("discards approval if the game was cancelled while the signer was open", async () => {
    const sign = vi.fn(async () => {
      game.mockResolvedValue({ index, state: { type: "Cancelling" }, registration_ends: ends() });
      return "signed";
    });
    const { game, renew } = await prepare("returning", sign);
    expect(await renew()).toBe("closed");
    expect(sign).toHaveBeenCalledOnce();
  });

  it("drops a request when the game changes during proof preparation", async () => {
    const { game, submit, renew } = await prepare();
    game.mockResolvedValue({ index: index + 1, state: { type: "Registration" }, registration_ends: ends() });
    expect(await renew()).toBe("closed");
    expect(submit).not.toHaveBeenCalled();
  });
});
