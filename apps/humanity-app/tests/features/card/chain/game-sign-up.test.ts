// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/** The card's sign-up wiring and telemetry levels (#68): the shared flow is
 *  handed a telemetry object and a `confirmDrawTickets`; failures log at
 *  warning when they are expected (refusal, unfunded, retried) and at error
 *  otherwise; draw-skipped is no higher than warning; bind outcomes finish as
 *  success; and the ticket check reads the game's draws back and says plainly
 *  at error level when the player holds no ticket in a scheduled draw. */
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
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

vi.mock("@parity/product-sdk-descriptors/paseo-individuality", () => ({ paseo_individuality: {} }));
vi.mock("@individuality/name-link", () => ({ createNameGate: mocks.createNameGate }));
vi.mock("@individuality/sign-up", () => ({ createSignUpFlow: mocks.createSignUpFlow }));
vi.mock("@individuality/sign-up/chain", () => ({ signUpFlowChain: mocks.signUpFlowChain }));
vi.mock("@humanity/shared/chain/client.ts", () => ({ getPeopleClient: mocks.getPeopleClient }));
vi.mock("@humanity/shared/chain/host-api.ts", () => ({ getAccountsProvider: mocks.getAccountsProvider }));
vi.mock("@humanity/shared/chain/individuality.ts", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  hostGameRegistrationCapabilities: mocks.hostGameRegistrationCapabilities,
  gameAirdropEventIds: mocks.gameAirdropEventIds,
}));
vi.mock("@humanity/shared/logging/logger.ts", () => ({
  loggerFor: () => ({ error: mocks.error, warning: mocks.warning, info: mocks.info, debug: mocks.debug }),
}));
vi.mock("@humanity/shared/telemetry/flow.ts", async (original) => ({ ...(await original<object>()), openFlow: mocks.openFlow }));
vi.mock("@features/card/chain/communication-key.ts", () => ({ communicationIdentifier: vi.fn(async () => new Uint8Array(65)) }));
vi.mock("@features/card/chain/game-registration-read.ts", () => ({ ownGameRegistration: { write: vi.fn(async () => {}) } }));
vi.mock("@features/card/chain/seat-name-link.ts", () => ({ linkSeatName: vi.fn(), hasLinkedSeatName: mocks.hasLinkedSeatName }));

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
  vi.clearAllMocks();
  mocks.getAccountsProvider.mockResolvedValue({});
  mocks.hostGameRegistrationCapabilities.mockResolvedValue({ ok: true, value: { account: { address: SEAT, publicKey: new Uint8Array(32) } } });
  mocks.getPeopleClient.mockResolvedValue({ client: { getTypedApi: () => ({}) }, network: { dotnsSuffix: "paseo", peopleChain: { genesisHash: "test" } } });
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
  const ends = () => Math.floor(Date.now() / 1000) + 60;
  async function prepare(path = "returning", sign = async () => "signed") {
    const seat = { open: true, registered: false, path, requirement: { gameIndex: index } };
    const game = vi.fn(async () => ({ index, state: { type: "Registration" }, registration_ends: ends() }));
    const submit = vi.fn(async (_tx: object, signer: () => Promise<string>) => {
      await signer();
      return { ok: true };
    });
    const signer = Object.assign(sign, { publicKey: new Uint8Array(32), signBytes: vi.fn() });
    const register = vi.fn(async (caps: { submit: (tx: object, sign: typeof signer, options: object) => Promise<{ ok: boolean; code?: string }> }) => {
      const result = await caps.submit({}, signer, {});
      return result.ok ? result : { ...result, error: result.code };
    });
    mocks.signUpFlowChain.mockReturnValue({ seat: async () => seat, player: async () => ({ registered: false }), game, register });
    mocks.hostGameRegistrationCapabilities.mockResolvedValue({ ok: true, value: { account: { address: SEAT }, submit } });
    const signUp = await createGameSignUp(SEAT);
    if (!signUp) throw new Error("fixture has no sign-up");
    const renew = () => signUp.renew({ index, ends: ends(), signal: new AbortController().signal });
    return { seat, game, register, submit, renew };
  }

  it("submits once using the checked returning seat", async () => {
    const { seat, register, submit, renew } = await prepare();
    expect(await renew()).toBe("registered");
    expect(register).toHaveBeenCalledWith(expect.anything(), expect.anything(), expect.objectContaining({ seat }));
    expect(submit).toHaveBeenCalledTimes(1);
  });

  it.each(["free", "deposit", "unfunded"])("leaves a %s seat to Register", async (path) => {
    const { register, submit, renew } = await prepare(path);
    expect(await renew()).toBe("manual");
    expect(register).not.toHaveBeenCalled();
    expect(submit).not.toHaveBeenCalled();
  });

  it("leaves an unlinked name to the manual path without asking for a signature", async () => {
    mocks.createNameGate.mockReturnValueOnce({ ready: () => false, request: vi.fn() });
    const { submit, renew } = await prepare();
    expect(await renew()).toBe("manual");
    expect(mocks.hasLinkedSeatName).toHaveBeenCalledWith(SEAT);
    expect(submit).not.toHaveBeenCalled();
  });

  it("skips a registered player and a seat from a different game", async () => {
    const { seat, submit, renew } = await prepare();
    seat.registered = true;
    expect(await renew()).toBe("registered");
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
    const { game, renew } = await prepare();
    game.mockResolvedValueOnce({ index, state: { type: "Registration" }, registration_ends: ends() });
    game.mockResolvedValueOnce({ index, state: { type: "Cancelling" }, registration_ends: ends() });
    expect(await renew()).toBe("closed");
  });

  it("drops a request when the game changes during proof preparation", async () => {
    const { game, submit, renew } = await prepare();
    game.mockResolvedValue({ index: index + 1, state: { type: "Registration" }, registration_ends: ends() });
    expect(await renew()).toBe("closed");
    expect(submit).not.toHaveBeenCalled();
  });
});
