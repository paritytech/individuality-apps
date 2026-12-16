// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Tests the sign-up's chain side (./sign-up.ts) over the SDK's game
 * registration, mocked: what the flow is handed back, finality, and the draw
 * rule Jollity adds (#167). The SDK's own tests cover the seat, the bind and
 * the sign-up themselves.
 */
import { beforeEach, describe, expect, it, vi } from "vitest"
import type { GameRegistrationCapabilities, RegisterForGameOptions } from "@parity/product-sdk-individuality"
import type { PeopleClient } from "@individuality/people-chain"

const sdk = vi.hoisted(() => ({
  readGameSeat: vi.fn(),
  holdsLiteKey: vi.fn(),
  bindGameSeat: vi.fn(),
  registerForGame: vi.fn(),
}))
vi.mock("@parity/product-sdk-individuality", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@parity/product-sdk-individuality")>()),
  fromPapi: () => ({ chain: "papi" }),
  ...sdk,
}))
const { GameRegistrationError, GameSeatBindError } = await import("@parity/product-sdk-individuality")
const { signUpFlowChain } = await import("./sign-up")
const { verifyVrf } = await import("./vrf")

const PLAYER = "5GameAccount"
const ok = <T>(value: T) => ({ ok: true as const, value })
const err = (error: unknown) => ({ ok: false as const, error })

const SCORE_CONTEXT = "0x1111111111111111111111111111111111111111111111111111111111111111"
const ALIAS = "0xabababababababababababababababababababababababababababababababab"
const OTHER_CONTEXT = "0x2222222222222222222222222222222222222222222222222222222222222222"
const externallyRecognized = { score: 21, streak: { type: "Attended", value: 3 }, recognition: { type: "ExternallyRecognized", value: 1n }, reached_personhood: true }

/** the kinds the flow's onDraws saw, across every call */
const drawKinds = (onDraws: ReturnType<typeof vi.fn>) => onDraws.mock.calls.map(([draws]) => (draws as { kind?: string }).kind)

/** a People client whose player has `participant` for a score row, under a threshold of 10.
 *  `aliasBinding` is the `People.AccountToAlias[player]` row: when given, an empty
 *  Account-keyed participant falls through to the `Person(alias)` row (the fallback
 *  Humanity's card read applies for externally-recognized people), but only when the
 *  binding's context is `Score.score_context()`. `aliasFails` makes the binding and
 *  context reads reject, as an RPC hiccup would. */
function client(
  participant?: Record<string, unknown> | "fails",
  aliasBinding?: { alias: string; context: string },
  aliasParticipant?: Record<string, unknown>,
  aliasFails = false,
  player: Record<string, unknown> = { registered: true },
) {
  const read = (value: unknown) => vi.fn(async () => (value === "fails" ? Promise.reject(new Error("no answer")) : value))
  const aliasRead = vi.fn(async () => {
    if (aliasFails) throw new Error("no answer")
    return aliasBinding && { revision: 1, ring: 0, ca: aliasBinding }
  })
  const scoreContext = vi.fn(async () => {
    if (aliasFails) throw new Error("no answer")
    return SCORE_CONTEXT
  })
  const participants = vi.fn(async (key: { type?: string; value?: unknown }) => {
    if (participant === "fails") throw new Error("no answer")
    if (key.type === "Person") {
      // the alias the binding names, never any other Person key
      expect(key.value).toBe(aliasBinding?.alias)
      return aliasParticipant
    }
    return participant
  })
  // Game.Players and Score.Participants go through the unsafe API: their shapes differ between runtimes
  const unsafe = {
    query: {
      Score: { Participants: { getValue: participants } },
      Game: { Players: { getValue: vi.fn(async () => player) } },
    },
  }
  return {
    client: { getUnsafeApi: () => unsafe },
    api: {
      query: {
        Score: { PersonhoodThreshold: { getValue: read(10) } },
        People: {
          AccountToAlias: {
            getValue: aliasRead,
          },
        },
        Game: {
          Game: { getValue: vi.fn(async () => ({ index: 7, state: { type: "Registration" }, registration_ends: 900 })) },
        },
      },
      constants: { Score: { score_context: scoreContext } },
    },
  } as unknown as PeopleClient
}

const signVrf = vi.fn()
const capabilities = (): GameRegistrationCapabilities => ({
  account: { address: PLAYER, publicKey: new Uint8Array(32) },
  signer: {} as GameRegistrationCapabilities["signer"],
  submit: vi.fn(),
  signVrf,
})
/** the options the SDK's `registerForGame` was called with, and the capabilities */
const registered = () => {
  const [, caps, options] = sdk.registerForGame.mock.calls[0]! as [unknown, GameRegistrationCapabilities, RegisterForGameOptions]
  return { caps, options }
}
const DRAWS = { entered: 2, scheduled: 2, waitedMs: 0, retries: 0 }

beforeEach(() => {
  vi.clearAllMocks()
  sdk.registerForGame.mockResolvedValue(ok({ kind: "registered", route: "deposit", draws: DRAWS, report: { steps: {} } }))
})

describe("the seat and the lite key", () => {
  it("reads the SDK's seat for the account, at the network's TLD", async () => {
    sdk.readGameSeat.mockResolvedValue(ok({ path: "free", ready: true }))
    const seat = await signUpFlowChain(client(), { tld: "paseo" }).seat(PLAYER, { litePerson: true, bound: true })
    expect(seat).toEqual({ path: "free", ready: true })
    expect(sdk.readGameSeat).toHaveBeenCalledWith({ chain: "papi" }, { account: PLAYER, tld: "paseo", litePerson: true, bound: true })
  })

  it("throws a seat the SDK could not read", async () => {
    sdk.readGameSeat.mockResolvedValue(err(new Error("no answer")))
    await expect(signUpFlowChain(client(), { tld: "paseo" }).seat(PLAYER, { litePerson: false })).rejects.toThrow("no answer")
  })

  it("asks the SDK whether the host holds the person's lite key", async () => {
    sdk.holdsLiteKey.mockResolvedValue(ok(true))
    expect(await signUpFlowChain(client(), { tld: "paseo" }).holdsLiteKey(capabilities())).toBe(true)
  })
})

describe("the bind", () => {
  it("hands back the SDK's outcome", async () => {
    sdk.bindGameSeat.mockResolvedValue(ok("already-bound"))
    expect(await signUpFlowChain(client(), { tld: "paseo" }).bind(capabilities())).toEqual({ kind: "already-bound" })
  })

  it("hands back a refusal for good, with the account the seat is pinned to", async () => {
    sdk.bindGameSeat.mockResolvedValue(err(new GameSeatBindError("pinned-elsewhere", "AnotherAccountInvited", "5Other")))
    expect(await signUpFlowChain(client(), { tld: "paseo" }).bind(capabilities())).toMatchObject({
      kind: "refused",
      permanent: true,
      refusal: "pinned-elsewhere",
      account: "5Other",
    })
  })

  it("hands back a refusal the next try can pass as one to retry", async () => {
    sdk.bindGameSeat.mockResolvedValue(err(new GameSeatBindError("rejected", "CallBlockOutOfRange")))
    expect(await signUpFlowChain(client(), { tld: "paseo" }).bind(capabilities())).toMatchObject({ kind: "refused", permanent: false })
  })

  it("throws anything else, for the flow to retry", async () => {
    sdk.bindGameSeat.mockResolvedValue(err(new Error("host gone")))
    await expect(signUpFlowChain(client(), { tld: "paseo" }).bind(capabilities())).rejects.toThrow("host gone")
  })
})

describe("the sign-up", () => {
  it("uses the seat the caller just checked for this submission", async () => {
    const chain = signUpFlowChain(client(), { tld: "paseo" })
    sdk.readGameSeat.mockResolvedValue(ok({ path: "returning", registered: false, open: true }))
    const seat = await chain.seat(PLAYER, { litePerson: false })
    await chain.register(capabilities(), new Uint8Array(65), { seat })
    expect(registered().options.seat).toBe(seat)
  })

  it("lands at finality, says when it is on the wire, and checks every ticket", async () => {
    const onBroadcast = vi.fn()
    const result = await signUpFlowChain(client({ score: 0, streak: { type: "Attended", value: 0 }, recognition: { type: "Recognized" }, reached_personhood: false }), { tld: "paseo" })
      .register(capabilities(), new Uint8Array(65), { onBroadcast })
    expect(result).toEqual({ ok: true })
    const { caps, options } = registered()
    expect(options).toMatchObject({ tld: "paseo", waitFor: "finalized" })
    expect(caps.verifyVrf).toBe(verifyVrf)
    expect(caps.signVrf).toBe(signVrf)
    options.onStage?.("draws")
    expect(onBroadcast).not.toHaveBeenCalled()
    options.onStage?.("broadcast")
    expect(onBroadcast).toHaveBeenCalledTimes(1)
  })

  it("names what the flow reads as in already, or as a closed window", async () => {
    const chain = signUpFlowChain(client(), { tld: "paseo" })
    sdk.registerForGame.mockResolvedValueOnce(ok({ kind: "already-registered", report: { steps: {} } }))
    expect(await chain.register(capabilities(), new Uint8Array(65))).toEqual({ ok: false, error: "AlreadyRegistered" })
    sdk.registerForGame.mockResolvedValueOnce(ok({ kind: "not-open", report: { steps: {} } }))
    expect(await chain.register(capabilities(), new Uint8Array(65))).toEqual({ ok: false, error: "NoRegistration" })
  })

  it("hands back a failure with its code and words, and whether it may still land", async () => {
    sdk.registerForGame.mockResolvedValue(err(new GameRegistrationError("sign", "Timeout", { retryable: true, landingUnknown: true })))
    const result = await signUpFlowChain(client(), { tld: "paseo" }).register(capabilities(), new Uint8Array(65))
    expect(result).toEqual({ ok: false, error: "game registration failed at sign: Timeout", code: "Timeout", landingUnknown: true })
  })

  it("keeps the player's own refusal in words the flow reads as one", async () => {
    sdk.registerForGame.mockResolvedValue(err(new GameRegistrationError("sign", "SigningRejected", { retryable: false })))
    const result = await signUpFlowChain(client(), { tld: "paseo" }).register(capabilities(), new Uint8Array(65))
    expect(result).toEqual({ ok: false, error: "game registration failed at sign: SigningRejected", code: "SigningRejected" })
  })
})

describe("the draw rule (#167)", () => {
  /** a player this game cannot make a member: a score of 0, five games short */
  const candidate = { score: 0, streak: { type: "Absent", value: 0 }, recognition: { type: "NotRecognized" }, reached_personhood: false }
  const candidateRow = candidate

  it("signs up a player this game cannot make a member without a ticket, and says why", async () => {
    const onDraws = vi.fn()
    await signUpFlowChain(client(candidate), { tld: "paseo" }).register(capabilities(), new Uint8Array(65), { onDraws })
    const { caps, options } = registered()
    expect(caps.signVrf).toBeUndefined()
    options.onDraws?.({ entered: 0, scheduled: 2, skipped: "no VRF signer", kind: "signature", waitedMs: 0, retries: 0 })
    expect(onDraws).toHaveBeenCalledWith(expect.objectContaining({ kind: "not-member-yet", skipped: "this game cannot make the player a member (4 games to go)" }))
  })

  it("keeps the SDK's reason for a draw it could not enter anyway", async () => {
    const onDraws = vi.fn()
    await signUpFlowChain(client(candidate), { tld: "paseo" }).register(capabilities(), new Uint8Array(65), { onDraws })
    registered().options.onDraws?.({ entered: 0, scheduled: 2, skipped: "the game is in Shuffle", kind: "closed", waitedMs: 0, retries: 0 })
    expect(onDraws).toHaveBeenCalledWith(expect.objectContaining({ kind: "closed" }))
  })

  it("keeps the ticket of a player this game makes a member", async () => {
    const lastGame = { score: 9, streak: { type: "Attended", value: 1 }, recognition: { type: "NotRecognized" }, reached_personhood: false }
    await signUpFlowChain(client(lastGame), { tld: "paseo" }).register(capabilities(), new Uint8Array(65))
    expect(registered().caps.signVrf).toBe(signVrf)
  })

  it("leaves the tickets to the SDK when the standing cannot be read", async () => {
    await signUpFlowChain(client("fails"), { tld: "paseo" }).register(capabilities(), new Uint8Array(65))
    expect(registered().caps.signVrf).toBe(signVrf)
  })

  it("signs up a first-time player (no Score row, no alias binding) without a ticket, as the draw rule always did", async () => {
    const onDraws = vi.fn()
    await signUpFlowChain(client(undefined), { tld: "paseo" }).register(capabilities(), new Uint8Array(65), { onDraws })
    expect(registered().caps.signVrf).toBeUndefined()
    registered().options.onDraws?.({ entered: 0, scheduled: 2, skipped: "no VRF signer", kind: "signature", waitedMs: 0, retries: 0 })
    expect(onDraws).toHaveBeenCalledWith(expect.objectContaining({ kind: "not-member-yet", skipped: "this game cannot make the player a member (4 games to go)" }))
  })

  it("reads a Person(alias)-keyed participant through the score-context alias binding, so an externally recognized member keeps their ticket", async () => {
    // Given: no Account-keyed row, a score-context binding, and an ExternallyRecognized Person(alias) row
    const onDraws = vi.fn()

    // When
    await signUpFlowChain(client(undefined, { alias: ALIAS, context: SCORE_CONTEXT }, externallyRecognized), { tld: "paseo" }).register(capabilities(), new Uint8Array(65), { onDraws })
    registered().options.onDraws?.({ entered: 0, scheduled: 2, skipped: "no VRF signer", kind: "signature", waitedMs: 0, retries: 0 })

    // Then: the ticket goes with the sign-up, and the SDK's reason passes through unchanged
    expect(registered().caps.signVrf).toBe(signVrf)
    expect(drawKinds(onDraws)).toEqual(["signature"])
  })

  it("ignores an alias binding in another context: the standing reads as no row, and the player gets no ticket", async () => {
    // Given: no Account-keyed row, a binding under a foreign context, and a Person(alias) row behind it
    const onDraws = vi.fn()

    // When
    await signUpFlowChain(client(undefined, { alias: ALIAS, context: OTHER_CONTEXT }, externallyRecognized), { tld: "paseo" }).register(capabilities(), new Uint8Array(65), { onDraws })
    registered().options.onDraws?.({ entered: 0, scheduled: 2, skipped: "no VRF signer", kind: "signature", waitedMs: 0, retries: 0 })

    // Then: the foreign-context binding is not followed, so the read standing has no row, and a player with no row is a candidate
    expect(registered().caps.signVrf).toBeUndefined()
    expect(drawKinds(onDraws)).toEqual(["not-member-yet"])
  })

  it("reads no alias binding when the Account-keyed row is already there", async () => {
    // Given: a candidate Account-keyed row; the alias reads would reject if asked
    const onDraws = vi.fn()

    // When
    await signUpFlowChain(client(candidateRow, { alias: ALIAS, context: SCORE_CONTEXT }, externallyRecognized, true), { tld: "paseo" }).register(capabilities(), new Uint8Array(65), { onDraws })
    registered().options.onDraws?.({ entered: 0, scheduled: 2, skipped: "no VRF signer", kind: "signature", waitedMs: 0, retries: 0 })

    // Then: the Account row alone judged the ticket — the candidate stays out of the draw, reason recorded
    expect(registered().caps.signVrf).toBeUndefined()
    expect(drawKinds(onDraws)).toContain("not-member-yet")
  })

  it("treats a failed alias read, with no Account row, as an unreadable standing: an externally recognized member keeps the ticket", async () => {
    const onDraws = vi.fn()
    await signUpFlowChain(client(undefined, { alias: ALIAS, context: SCORE_CONTEXT }, externallyRecognized, true), { tld: "paseo" }).register(capabilities(), new Uint8Array(65), { onDraws })
    registered().options.onDraws?.({ entered: 0, scheduled: 2, skipped: "no VRF signer", kind: "signature", waitedMs: 0, retries: 0 })
    expect(registered().caps.signVrf).toBe(signVrf)
    expect(drawKinds(onDraws)).toEqual(["signature"])
  })

  it("withholds the ticket of a non-member when the alias reads fail, rather than handing one out", async () => {
    // Given: a candidate Account-keyed row, and the alias binding and score_context reads reject
    const onDraws = vi.fn()

    // When: the sign-up goes out
    await signUpFlowChain(client(candidateRow, { alias: ALIAS, context: SCORE_CONTEXT }, externallyRecognized, true), { tld: "paseo" }).register(capabilities(), new Uint8Array(65), { onDraws })
    registered().options.onDraws?.({ entered: 0, scheduled: 2, skipped: "no VRF signer", kind: "signature", waitedMs: 0, retries: 0 })

    // Then: the Account row still judged the ticket (#167 holds despite the RPC failure), and not-member-yet is recorded
    expect(registered().caps.signVrf).toBeUndefined()
    expect(drawKinds(onDraws)).toContain("not-member-yet")
  })
})

describe("the flow's reads", () => {
  it("reads the player at the best block and the game at the finalized one", async () => {
    const chain = signUpFlowChain(client(), { tld: "paseo" })
    expect(await chain.player(PLAYER)).toEqual({ registered: true })
    expect(await chain.game()).toEqual({ index: 7, state: { type: "Registration" }, registration_ends: 900 })
  })

  it.each([
    [{ registration: { type: "Registered" } }, true],
    [{ registration: { type: "NotRegistered" } }, false],
    [{ registration: { type: "Unregistered" } }, false],
    [{ registered: false }, false],
  ])("reads the player's registration from either runtime's Game.Players row: %j", async (row, registered) => {
    const chain = signUpFlowChain(client(undefined, undefined, undefined, false, row), { tld: "paseo" })
    expect(await chain.player(PLAYER)).toEqual({ registered })
  })
})

describe("the sign-ups a runtime without the play deposit refuses", () => {
  it.each([
    ["ineligible", "NotActivePlayer"],
    ["unregistered-from-game", "UnregisteredFromGame"],
  ])("hands the flow the pallet's word for %s, which no retry changes", async (kind, error) => {
    sdk.registerForGame.mockResolvedValue(ok({ kind, seat: {}, report: { steps: {} } }))
    const result = await signUpFlowChain(client(), { tld: "paseo" }).register(capabilities(), new Uint8Array(65))
    expect(result).toEqual({ ok: false, error })
  })

  it("judges the ticket of a newly recognized member by its recognition, in the shape the newer runtime stores it", async () => {
    const onDraws = vi.fn()
    // five games short by the score, so only the recognition earns the ticket
    const newlyRecognized = { score: 0, streak: { type: "Absent", value: 0 }, recognition: { type: "Recognized", value: { id: 4n, newly_recognized: true } }, reached_personhood: false }
    await signUpFlowChain(client(newlyRecognized), { tld: "paseo" }).register(capabilities(), new Uint8Array(65), { onDraws })
    expect(registered().caps.signVrf).toBe(signVrf)
  })
})
