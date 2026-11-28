// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/** The card's sign-up wiring (#68): the shared flow is handed a telemetry
 *  object and a `confirmDrawTickets`, and the ticket check reads the game's
 *  draws back and says plainly at error level when the player holds no ticket
 *  in a scheduled draw. */
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  createSignUpFlow: vi.fn(),
  createNameGate: vi.fn(() => ({ ready: () => true, request: vi.fn(), pending: () => false, subscribe: () => () => {}, unowned: () => false, clearRetry: vi.fn() })),
  signUpFlowChain: vi.fn(() => ({})),
  getPeopleClient: vi.fn(),
  getAccountsProvider: vi.fn(),
  hostGameRegistrationCapabilities: vi.fn(),
  gameAirdropEventIds: vi.fn(),
  openFlow: vi.fn(() => ({
    stage: vi.fn(),
    step: vi.fn(() => Promise.resolve()),
    set: vi.fn(),
    finish: vi.fn(),
    fail: vi.fn(),
    finished: false,
  })),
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
vi.mock("@humanity/shared/telemetry/flow.ts", () => ({ openFlow: mocks.openFlow }));
vi.mock("@features/card/chain/communication-key.ts", () => ({ communicationIdentifier: vi.fn() }));
vi.mock("@features/card/chain/game-registration-read.ts", () => ({ ownGameRegistration: { write: vi.fn() } }));
vi.mock("@features/card/chain/seat-name-link.ts", () => ({ linkSeatName: vi.fn() }));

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

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getAccountsProvider.mockResolvedValue({});
  mocks.hostGameRegistrationCapabilities.mockResolvedValue({ ok: true, value: { account: { address: SEAT, publicKey: new Uint8Array(32) } } });
  mocks.getPeopleClient.mockResolvedValue({ client: { getTypedApi: () => ({}) }, network: { dotnsSuffix: "paseo" } });
  mocks.gameAirdropEventIds.mockReturnValue(["0xevent01"]);
});

describe("createGameSignUp", () => {
  it("hands the flow a telemetry object and a confirmDrawTickets (#68)", async () => {
    mocks.createSignUpFlow.mockReturnValue({});
    await createGameSignUp(SEAT);
    const options = mocks.createSignUpFlow.mock.calls[0]![0];
    expect(options.telemetry).toBeTypeOf("object");
    expect(options.telemetry.journey).toBeTypeOf("function");
    expect(options.telemetry.failure).toBeTypeOf("function");
    expect(options.telemetry.draws).toBeTypeOf("function");
    expect(options.confirmDrawTickets).toBeTypeOf("function");
  });

  it("reports a draw the sign-up entered no ticket for as an error-level failure", async () => {
    mocks.createSignUpFlow.mockReturnValue({});
    await createGameSignUp(SEAT);
    const { telemetry } = mocks.createSignUpFlow.mock.calls[0]![0];
    telemetry.failure("draw-skipped", { reason: "signature", context: { skipped: "no VRF signer" } });
    telemetry.draws(0, "no VRF signer");
    expect(mocks.error).toHaveBeenCalledWith("sign-up failure {kind}: {reason}", expect.objectContaining({ kind: "draw-skipped", reason: "signature" }));
    expect(mocks.error).toHaveBeenCalledWith("draw-skipped: {skipped}", expect.objectContaining({ skipped: "no VRF signer" }));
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
