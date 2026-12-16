// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * THE SIGN-UP, ON THE CHAIN: the product SDK's game registration
 * (`@parity/product-sdk-individuality`: `readGameSeat`, `holdsLiteKey`,
 * `bindGameSeat`, `registerForGame`), in the shape the flow (../sign-up-flow.ts)
 * reads, with one rule of Jollity's on top: a player this game cannot make a
 * member signs up without a draw ticket (../draw-ticket.ts, #167).
 *
 * Nothing here decides a route or retries; the SDK decides the route, and the
 * flow retries. What only a surface can reach, its game account, signer,
 * submission, ticket signer and personhood keys, comes in as the SDK's
 * `GameRegistrationCapabilities`.
 */
import { Enum } from "polkadot-api"
import {
  bindGameSeat,
  fromPapi,
  GameRegistrationError,
  GameSeatBindError,
  holdsLiteKey,
  readGameSeat,
  registerForGame,
  toPersonhoodParticipant,
  toPlayerRegistrationState,
  type GameRegistrationCapabilities,
  type GameRegistrationChain,
  type ParticipantsEntry,
  type PlayerKey,
  type PlayersEntry,
} from "@parity/product-sdk-individuality"
import type { PeopleClient } from "@individuality/people-chain"
import { drawTicketCanPay, gamesToMembership, type ScoreStanding } from "../draw-ticket"
import type { BindResult, SignUpDraws, SignUpFlowChain } from "../sign-up-types"
import { verifyVrf } from "./vrf"

const accountKey = (address: string): PlayerKey => Enum("Account", address)
const personKey = (alias: string): PlayerKey => Enum("Person", alias)
const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

/** `Game.Players` and `Score.Participants` changed shape between the People
 *  runtimes of the two networks, and papi's typed API refuses either
 *  descriptor against the other runtime. They are read through the unsafe API
 *  of the same client, as the SDK reads them, in the SDK's types for both
 *  shapes. */
interface ShapeShiftingRows {
  query: { Game: { Players: PlayersEntry }; Score: { Participants: ParticipantsEntry } }
}
const rowsOf = (client: PeopleClient) => client.client.getUnsafeApi() as unknown as ShapeShiftingRows

/** The player's `Score.Participants` row and the threshold, at the best block:
 *  what the draw rule judges a ticket by.
 *
 *  A participant recognized outside this game is filed under `Person(alias)`,
 *  not under the account (`apps/humanity-app/STATES.md`, "Two roads to
 *  Membership"): `Score.Participants[Account]` is empty for them and the row
 *  is found through the account's `People.AccountToAlias` binding — but only
 *  when that binding's context is `Score.score_context()`. That context guard
 *  is Humanity's card read's (`packages/humanity-shared/src/card/read-humanity-card.ts`,
 *  `readAliasKeyedParticipant`), the twin of this lookup; the SDK's
 *  `readPersonhoodState` follows the binding without it, so this does not
 *  reuse the SDK read. A binding under another context (Resources, airdrops)
 *  is never followed.
 *
 *  The alias reads run only when the Account-keyed row is missing. A failed
 *  alias read rejects, so the caller reads the standing as unreadable and the
 *  SDK keeps the ticket: with no Account row, a failed read cannot tell a
 *  first-time player from an externally recognized member, and the member
 *  must not lose their ticket to an RPC hiccup. No binding, or a binding under
 *  another context, is a read that succeeded: no row. */
async function readStanding(client: PeopleClient, address: string): Promise<{ row: ScoreStanding | undefined; threshold: number }> {
  const api = client.api
  const rows = rowsOf(client)
  const at = { at: "best" } as const
  const [participant, threshold] = await Promise.all([
    rows.query.Score.Participants.getValue(accountKey(address), at),
    api.query.Score.PersonhoodThreshold.getValue(at),
  ])
  // the alias fallback, only for an empty Account row, and never fatal on its own
  const aliasParticipant = async (): Promise<typeof participant> => {
    if (participant !== undefined) return undefined
    const [binding, scoreContext] = await Promise.all([
      api.query.People.AccountToAlias.getValue(address, at),
      api.constants.Score.score_context(),
    ])
    // no binding (read fine, nothing there) is a first-time player: no row
    if (binding === undefined) return undefined
    if (binding.ca.context.toLowerCase() !== scoreContext.toLowerCase()) return undefined
    return rows.query.Score.Participants.getValue(personKey(binding.ca.alias), at)
  }
  const raw = participant ?? (await aliasParticipant())
  // the SDK's decode takes both recognition shapes, and throws on a variant it
  // does not know: a standing that cannot be read
  const decoded = raw === undefined ? undefined : toPersonhoodParticipant(raw)
  const row: ScoreStanding | undefined =
    decoded === undefined
      ? undefined
      : {
          score: decoded.score,
          streak: { type: decoded.streak.tag, count: decoded.streak.count },
          recognition: { type: decoded.recognition },
          reached_personhood: decoded.reachedPersonhood,
        }
  return { row, threshold }
}

/**
 * The chain a sign-up flow runs over: the SDK's registration calls for the
 * network `tld` (such as `"paseo"`), and the two reads the flow reconciles
 * with, `Game.Players` at the best block and `Game.Game` at the finalized one.
 */
export function signUpFlowChain(client: PeopleClient, options: { tld: string }): SignUpFlowChain {
  const { tld } = options
  const api = client.api
  const chain: GameRegistrationChain = fromPapi(client.client, api)

  return {
    async seat(account, facts) {
      const seat = await readGameSeat(chain, { account, tld, litePerson: facts.litePerson, bound: facts.bound })
      if (!seat.ok) throw seat.error
      return seat.value
    },

    async holdsLiteKey(capabilities) {
      const holds = await holdsLiteKey(chain, capabilities, { tld })
      if (!holds.ok) throw holds.error
      return holds.value
    },

    async bind(capabilities, bindOptions) {
      const bound = await bindGameSeat(chain, capabilities, { tld, signal: bindOptions?.signal })
      if (bound.ok) return { kind: bound.value }
      const error = bound.error
      if (!(error instanceof GameSeatBindError)) throw error
      const refused: BindResult = {
        kind: "refused",
        permanent: error.permanent,
        refusal: error.refusal,
        code: error.code,
        detail: error.message,
      }
      return error.account ? { ...refused, account: error.account } : refused
    },

    async register(capabilities, identifierKey, registerOptions) {
      // THE DRAW RULE (#167): a ticket this game can never pay goes nowhere.
      // A standing that cannot be read leaves the tickets to the SDK.
      const standing = await readStanding(client, capabilities.account.address).catch(() => undefined)
      // Only a standing that could not be READ (`standing` undefined) leaves the
      // tickets to the SDK. A standing that was read and has no row (a first-time
      // player: no Score row, no alias binding the guard follows) is judged like
      // any candidate, five games from the threshold, and gets no ticket.
      const memberYet = !standing || drawTicketCanPay(standing.row, standing.threshold)
      const games = standing && !memberYet ? gamesToMembership(standing.row, standing.threshold) : 0
      // without the ticket signer the SDK enters no account ticket, and says "signature"
      const { signVrf, ...unsigned } = capabilities
      const signUpCapabilities: GameRegistrationCapabilities = {
        ...(memberYet ? { ...unsigned, signVrf } : unsigned),
        // a ticket that does not verify fails the whole sign-up on chain
        verifyVrf: capabilities.verifyVrf ?? verifyVrf,
      }
      const draws = (outcome: SignUpDraws): SignUpDraws =>
        memberYet || outcome.kind !== "signature"
          ? outcome
          : { ...outcome, kind: "not-member-yet", skipped: `this game cannot make the player a member (${games} games to go)` }

      const result = await registerForGame(chain, signUpCapabilities, {
        tld,
        identifierKey,
        seat: registerOptions?.seat,
        // the sign-up counts as landed at finality, as Jollity's always has
        waitFor: "finalized",
        signal: registerOptions?.signal,
        onStage: (stage) => {
          if (stage === "broadcast") registerOptions?.onBroadcast?.()
        },
        onDraws: (outcome) => registerOptions?.onDraws?.(draws(outcome)),
      })
      if (result.ok) {
        switch (result.value.kind) {
          case "registered":
            return { ok: true }
          // in already: the flow reads the chain and ends it as landed
          case "already-registered":
            return { ok: false, error: "AlreadyRegistered" }
          case "not-open":
            return { ok: false, error: "NoRegistration" }
          case "unfunded":
            return { ok: false, error: `the account is ${result.value.missing} short of the deposit` }
          // the pallet's own words, so the flow reads both as a refusal no retry changes
          case "unregistered-from-game":
            return { ok: false, error: "UnregisteredFromGame" }
          // a runtime without the play deposit seats no account that is not an active player
          case "ineligible":
            return { ok: false, error: "NotActivePlayer" }
        }
      }
      const error = result.error
      if (error instanceof GameRegistrationError)
        return { ok: false, error: error.message, code: error.code, ...(error.landingUnknown ? { landingUnknown: true as const } : {}) }
      return { ok: false, error: messageOf(error) }
    },

    async player(address) {
      const record = await rowsOf(client).query.Game.Players.getValue(accountKey(address), { at: "best" })
      return record === undefined ? undefined : { registered: toPlayerRegistrationState(record) === "Registered" }
    },

    async game() {
      const game = await api.query.Game.Game.getValue({ at: "finalized" })
      return game === undefined ? undefined : { index: game.index, state: { type: game.state.type }, registration_ends: game.registration_ends }
    },
  }
}
