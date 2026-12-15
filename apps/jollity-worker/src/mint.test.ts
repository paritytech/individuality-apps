// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import { beforeEach, describe, expect, it, vi } from "vitest"
import { AccountId } from "polkadot-api"
import type { Claim, ClaimState } from "@parity/product-sdk-nfts"
import type { DispatchResult } from "@individuality/people-chain"
import type { CommonSignerTxCreator } from "@polkadot-api/signers-common"

const counts: string[] = []
const failures: [string, string][] = []
vi.mock("./telemetry", () => ({
  chatCount: (name: string) => void counts.push(name),
  chatFailure: (kind: string, reason: string) => void failures.push([kind, reason]),
}))

const { createMinting } = await import("./mint")
type MintDependencies = Parameters<typeof createMinting>[0]

const PRODUCT = "dim2.testnet"
const SIGNER = { signer: "game account" } as unknown as CommonSignerTxCreator

const keyHex = (n: number): `0x${string}` => `0x${n.toString(16).padStart(2, "0").repeat(32)}`
const hex = (bytes: Uint8Array) => `0x${Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("")}`

function keyOf(mintTo: unknown): string {
  if (mintTo instanceof Uint8Array) return hex(mintTo)
  const text = String(mintTo)
  return text.startsWith("0x") ? text.toLowerCase() : hex(AccountId().enc(text))
}

function credit(hash: string, gameIndex: number, awardBlock: number, state: ClaimState = "claimable", awardedAt = 1_700_000_000): Claim {
  const rooted = state !== "earned"
  return {
    hash,
    awardBlock,
    awardedAt: rooted ? awardedAt : null,
    gameIndex: rooted ? gameIndex : null,
    leafIndex: rooted ? awardBlock % 7 : null,
    proof: rooted ? [`0x${"ab".repeat(32)}`] : null,
    state,
  }
}

const NOW_MS = 1_800_000_000_000
const DAY_SECONDS = 24 * 60 * 60
const awardedAgo = (seconds: number) => NOW_MS / 1000 - seconds
const fresh = (hash: string, gameIndex: number, awardBlock: number) => credit(hash, gameIndex, awardBlock, "claimable", awardedAgo(60))

const hostError = (tag: string) => new Error(tag, { cause: { tag } })

interface SentClaim {
  block: number
  credit: string
  leaf_index: number
  proof: string[]
  collection: number
  mint_to: unknown
}

interface Setup {
  purses?: { id: number; name: string }[]
  credits: Claim[]
  refuse?: Record<string, string>
  reject?: Record<string, { error: string; landed: boolean }>
  declined?: (error: string) => boolean
  fail?: Record<string, string[]>
  noCollection?: string[]
  manager?: "none" | "unsupported" | "denied"
  hidesCreated?: boolean
  signer?: boolean
  assetHub?: boolean
  holdLandings?: boolean
  holdSleeps?: boolean
  allowance?: string | Error
  losesPurse?: boolean
  failsItems?: number[]
  collectionFails?: string[]
  pocketed?: Record<number, string[]>
  pocketFails?: boolean
}

function mintingWith(options: Setup) {
  const steps: string[] = []
  const logs: string[] = []
  const purses = [...(options.purses ?? [])]
  const listed: unknown[] = []
  const created: unknown[] = []
  const itemRequests: unknown[] = []
  const sent: SentClaim[] = []
  const signers: unknown[] = []
  const sleeps: number[] = []
  const signerAsks: number[] = []
  const allowanceAsks: number[] = []
  const collectionReads: string[] = []
  const releaseReads: string[] = []
  const creditsReads: number[] = []
  const pendingLandings: (() => void)[] = []
  const pendingSleeps: (() => void)[] = []
  const states = new Map(options.credits.map((claim) => [claim.hash, claim.state]))
  const failing = new Map(Object.entries(options.fail ?? {}).map(([hash, errors]) => [hash, [...errors]]))
  const hostRefusal = () => (options.manager === "unsupported" ? hostError("Unsupported") : options.manager === "denied" ? hostError("Denied") : null)
  let nextKey = 1
  let purseLost = false
  const allowance = options.allowance

  const manager = {
    listPurses: async (request: { owner: unknown }) => {
      listed.push(request)
      const refusal = hostRefusal()
      if (refusal) throw refusal
      steps.push("listPurses")
      return (options.hidesCreated ? (options.purses ?? []) : purses).map((purse) => ({ ...purse }))
    },
    createPurse: async (request: { name: string }) => {
      created.push(request)
      const refusal = hostRefusal()
      if (refusal) throw refusal
      const id = Math.max(0, ...purses.map((purse) => purse.id)) + 1
      purses.push({ id, name: request.name })
      steps.push(`createPurse ${request.name}`)
      return id
    },
    createItems: async (request: { purse: number; count: number }) => {
      itemRequests.push(request)
      const refusal = hostRefusal()
      if (refusal) throw refusal
      if (options.losesPurse && !purseLost) {
        purseLost = true
        purses.splice(0, purses.length, ...purses.filter((purse) => purse.id !== request.purse))
        throw hostError("Other")
      }
      if (options.failsItems?.includes(itemRequests.length)) throw hostError("Other")
      const keys = Array.from({ length: request.count }, () => keyHex(nextKey++))
      steps.push(`createItems ${keys.join(",")}`)
      return keys
    },
  }

  const dependencies: MintDependencies = {
    productId: PRODUCT,
    purses: async () => (options.manager === "none" ? null : manager),
    credits: async () => {
      creditsReads.push(sent.length)
      if (options.assetHub === false) return null
      return options.credits.map((claim) => ({ ...claim, state: states.get(claim.hash) ?? claim.state }))
    },
    collection: async (hash: string) => {
      collectionReads.push(hash)
      releaseReads.push(`collection:${hash}`)
      if (options.collectionFails?.includes(hash)) throw new Error("collectables read timed out")
      return options.noCollection?.includes(hash) ? null : Number.parseInt(hash.slice(2, 4), 16) + 1000
    },
    pocketed: async (gameIndex: number) => {
      releaseReads.push(`pocketed:${gameIndex}`)
      if (options.pocketFails) throw new Error("storage gone")
      return (options.pocketed?.[gameIndex] ?? []).map((hash) => hash.slice(2))
    },
    now: async () => NOW_MS,
    signer: async () => {
      signerAsks.push(sent.length)
      return options.signer === false ? null : SIGNER
    },
    submit: async (signer: unknown, call: SentClaim): Promise<DispatchResult> => {
      signers.push(signer)
      sent.push(call)
      steps.push(`claim ${call.credit} to ${keyOf(call.mint_to)}`)
      const refusal = options.refuse?.[call.credit]
      if (refusal) {
        states.set(call.credit, "claimed")
        return { ok: false, error: refusal }
      }
      const rejection = options.reject?.[call.credit]
      if (rejection) {
        if (rejection.landed) states.set(call.credit, "claimed")
        throw new Error(rejection.error)
      }
      const failure = failing.get(call.credit)?.shift()
      if (failure) return { ok: false, error: failure }
      if (options.holdLandings) await new Promise<void>((resolve) => pendingLandings.push(resolve))
      states.set(call.credit, "claimed")
      steps.push(`landed ${call.credit}`)
      return { ok: true }
    },
    declined: options.declined ?? (() => false),
    ...(allowance === undefined
      ? {}
      : {
          allowance: async () => {
            allowanceAsks.push(sent.length)
            if (allowance instanceof Error) throw allowance
            return allowance
          },
        }),
    sleep: async (ms: number) => {
      sleeps.push(ms)
      if (options.holdSleeps) await new Promise<void>((resolve) => pendingSleeps.push(resolve))
    },
    log: (_kind: "info" | "error", text: string) => void logs.push(text),
  }

  const minting = createMinting(dependencies)
  return { minting, steps, logs, listed, created, itemRequests, sent, signers, sleeps, signerAsks, allowanceAsks, collectionReads, releaseReads, creditsReads, pendingLandings, pendingSleeps }
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

const HASH_A = `0x0a${"11".repeat(31)}`
const HASH_B = `0x0b${"22".repeat(31)}`
const HASH_C = `0x0c${"33".repeat(31)}`
const HASH_D = `0x0d${"44".repeat(31)}`

describe("minting the collectibles a game earned into the jollity purse", () => {
  beforeEach(() => {
    counts.splice(0)
    failures.splice(0)
  })

  it("creates the jollity purse once and mints each claimable credit into a new item, one landed claim at a time", async () => {
    // Given
    const newer = credit(HASH_B, 42, 120)
    const older = credit(HASH_A, 42, 110)
    const unrooted = credit(HASH_C, 42, 130, "earned")
    const { minting, steps, listed, created, itemRequests, sent, signers, pendingLandings } = mintingWith({
      credits: [newer, older, unrooted],
      holdLandings: true,
    })

    // When
    const ticked = minting.tick()
    await vi.waitFor(() => expect(sent).toHaveLength(1))
    await settle()

    // Then
    expect(itemRequests).toHaveLength(1)
    expect(sent).toHaveLength(1)

    // When
    pendingLandings.shift()!()
    await vi.waitFor(() => expect(sent).toHaveLength(2))
    pendingLandings.shift()!()
    await ticked

    // Then
    expect(listed[0]).toEqual({ owner: { tag: "Product", value: PRODUCT } })
    expect(created).toEqual([{ name: "jollity" }])
    const purse = (itemRequests[0] as { purse: number }).purse
    expect(itemRequests).toEqual([{ purse, count: 1 }, { purse, count: 1 }])
    expect(steps.filter((step) => !step.startsWith("listPurses"))).toEqual([
      "createPurse jollity",
      `createItems ${keyHex(1)}`,
      `claim ${HASH_A} to ${keyHex(1)}`,
      `landed ${HASH_A}`,
      `createItems ${keyHex(2)}`,
      `claim ${HASH_B} to ${keyHex(2)}`,
      `landed ${HASH_B}`,
    ])
    expect(sent[0]).toMatchObject({
      block: older.awardBlock,
      credit: HASH_A,
      leaf_index: older.leafIndex,
      proof: older.proof,
      collection: 1010,
    })
    expect(sent[1]).toMatchObject({ block: newer.awardBlock, credit: HASH_B, leaf_index: newer.leafIndex, collection: 1011 })
    expect(signers).toEqual([SIGNER, SIGNER])
    expect(counts.filter((name) => name === "chat.mint.landed")).toHaveLength(2)
    expect(failures).toEqual([])
  })

  it("reuses the purse it created on the next tick", async () => {
    // Given
    const { minting, created, sent } = mintingWith({ credits: [credit(HASH_A, 42, 110)] })
    await minting.tick()

    // When
    await minting.tick()

    // Then
    expect(created).toEqual([{ name: "jollity" }])
    expect(sent).toHaveLength(1)
  })

  it("mints into the jollity purse the host already lists, and never creates one", async () => {
    // Given
    const { minting, created, itemRequests, sent } = mintingWith({
      purses: [{ id: 3, name: "stash" }, { id: 9, name: "jollity" }],
      credits: [credit(HASH_A, 42, 110)],
    })

    // When
    await minting.tick()

    // Then
    expect(created).toEqual([])
    expect(itemRequests).toEqual([{ purse: 9, count: 1 }])
    expect(sent.map((call) => keyOf(call.mint_to))).toEqual([keyHex(1)])
  })

  it("takes the lowest id when the host lists two jollity purses", async () => {
    // Given
    const { minting, created, itemRequests } = mintingWith({
      purses: [{ id: 12, name: "jollity" }, { id: 1, name: "other" }, { id: 7, name: "jollity" }],
      credits: [credit(HASH_A, 42, 110)],
    })

    // When
    await minting.tick()

    // Then
    expect(created).toEqual([])
    expect(itemRequests).toEqual([{ purse: 7, count: 1 }])
  })

  it("counts a credit the chain refuses as already claimed as done and mints the next one", async () => {
    // Given
    const { minting, sent, steps } = mintingWith({
      purses: [{ id: 9, name: "jollity" }],
      credits: [credit(HASH_A, 42, 110), credit(HASH_B, 42, 120)],
      refuse: { [HASH_A]: "NftClaims.AlreadyClaimed" },
    })

    // When
    await minting.tick()

    // Then
    expect(sent.map((call) => call.credit)).toEqual([HASH_A, HASH_B])
    expect(steps).toContain(`landed ${HASH_B}`)
    expect(failures).toEqual([])

    // When
    await minting.tick()

    // Then
    expect(sent.map((call) => call.credit)).toEqual([HASH_A, HASH_B])
  })

  it.each([
    ["a host with no purses", { manager: "unsupported" as const }],
    ["no host purse manager", { manager: "none" as const }],
    ["no signer", { signer: false }],
    ["no Asset Hub", { assetHub: false }],
  ])("does nothing and logs one line with %s", async (_case, setup) => {
    // Given
    const { minting, sent, itemRequests, logs } = mintingWith({
      purses: [{ id: 9, name: "jollity" }],
      credits: [credit(HASH_A, 42, 110)],
      ...setup,
    })

    // When
    await minting.tick()

    // Then
    expect(sent).toEqual([])
    expect(itemRequests).toEqual([])
    expect(logs).toHaveLength(1)
    expect(failures).toEqual([])
  })

  it("creates the jollity purse once, even when the host never lists it, and fails each tick until it does", async () => {
    // Given
    const { minting, created, sent, logs } = mintingWith({ credits: [credit(HASH_A, 42, 110)], hidesCreated: true })

    // When
    await minting.tick()
    await minting.tick()

    // Then
    expect(created).toEqual([{ name: "jollity" }])
    expect(sent).toEqual([])
    expect(failures).toEqual([
      ["mint-failed", "failed"],
      ["mint-failed", "failed"],
    ])
    expect(logs).toEqual([
      "Minting failed: the host lists no jollity purse after creating one",
      "Minting failed: the host lists no jollity purse after creating one",
    ])
  })

  it("tries a credit that failed after the credits that have not", async () => {
    // Given
    const { minting, sent } = mintingWith({
      purses: [{ id: 9, name: "jollity" }],
      credits: [credit(HASH_A, 42, 110), credit(HASH_B, 42, 120)],
      fail: { [HASH_A]: ["NftClaims.BadProof"] },
    })

    // When
    await minting.tick()

    // Then
    expect(sent.map((call) => call.credit)).toEqual([HASH_A])
    expect(failures).toEqual([["mint-failed", "failed"]])

    // When
    await minting.tick()

    // Then
    expect(sent.map((call) => call.credit)).toEqual([HASH_A, HASH_B, HASH_A])
  })

  it("mints a credit refused once into the item it created for the first try", async () => {
    // Given
    const { minting, itemRequests, sent, steps } = mintingWith({
      purses: [{ id: 9, name: "jollity" }],
      credits: [credit(HASH_A, 42, 110)],
      fail: { [HASH_A]: ["NftClaims.BadProof"] },
    })

    // When
    await minting.tick()
    await minting.tick()

    // Then
    expect(itemRequests).toEqual([{ purse: 9, count: 1 }])
    expect(sent.map((call) => keyOf(call.mint_to))).toEqual([keyHex(1), keyHex(1)])
    expect(steps).toContain(`landed ${HASH_A}`)
  })

  it("pauses 60 s after a failed tick, doubles the pause up to 15 min, and starts at 60 s again after a tick that lands", async () => {
    // Given
    const credits = [credit(HASH_A, 42, 110), credit(HASH_B, 42, 120)]
    const badProofs = () => Array.from({ length: 3 }, () => "NftClaims.BadProof")
    const { minting, sleeps, sent } = mintingWith({
      purses: [{ id: 9, name: "jollity" }],
      credits,
      fail: { [HASH_A]: badProofs(), [HASH_B]: badProofs(), [HASH_D]: ["NftClaims.BadProof"] },
    })

    // When
    for (let tick = 0; tick < 6; tick += 1) await minting.tick()

    // Then
    expect(sent.map((call) => call.credit)).toEqual([HASH_A, HASH_B, HASH_A, HASH_B, HASH_A, HASH_B])
    expect(sleeps).toEqual([60_000, 120_000, 240_000, 480_000, 900_000, 900_000])

    // When
    credits.push(credit(HASH_C, 43, 130))
    await minting.tick()

    // Then
    expect(sent.slice(6).map((call) => call.credit)).toEqual([HASH_C])
    expect(sleeps).toHaveLength(6)

    // When
    credits.push(credit(HASH_D, 44, 140))
    await minting.tick()

    // Then
    expect(sent.slice(7).map((call) => call.credit)).toEqual([HASH_D])
    expect(sleeps).toEqual([60_000, 120_000, 240_000, 480_000, 900_000, 900_000, 60_000])
  })

  it("pauses 60 s again after a failed tick that minted other credits", async () => {
    // Given
    const { minting, sleeps, sent } = mintingWith({
      purses: [{ id: 9, name: "jollity" }],
      credits: [credit(HASH_A, 42, 110), credit(HASH_B, 42, 120), credit(HASH_C, 42, 130)],
      fail: { [HASH_A]: ["NftClaims.BadProof", "NftClaims.BadProof"] },
    })

    // When
    await minting.tick()
    await minting.tick()

    // Then
    expect(sent.map((call) => call.credit)).toEqual([HASH_A, HASH_B, HASH_C, HASH_A])
    expect(sleeps).toEqual([60_000, 60_000])
  })

  it("gives up on a credit after three failures until the worker restarts", async () => {
    // Given
    const { minting, sent, sleeps, logs } = mintingWith({
      purses: [{ id: 9, name: "jollity" }],
      credits: [credit(HASH_A, 42, 110)],
      fail: { [HASH_A]: Array.from({ length: 4 }, () => "NftClaims.BadProof") },
    })

    // When
    for (let tick = 0; tick < 3; tick += 1) await minting.tick()

    // Then
    expect(sent).toHaveLength(3)
    expect(failures).toEqual([
      ["mint-failed", "failed"],
      ["mint-failed", "failed"],
      ["mint-failed", "failed"],
    ])
    expect(sleeps).toEqual([60_000, 120_000, 240_000])
    expect(logs).toEqual([
      "Minting failed: NftClaims.BadProof",
      "Minting failed: NftClaims.BadProof",
      "Minting gives up on the collectible of game 42 until the worker restarts: it failed 3 times.",
      "Minting failed: NftClaims.BadProof",
    ])

    // When
    await minting.tick()

    // Then
    expect(sent).toHaveLength(3)
    expect(failures).toHaveLength(3)
    expect(sleeps).toHaveLength(3)
    expect(logs).toHaveLength(4)
  })

  it("sends nothing from a tick that starts while the last one still waits for its claim to land", async () => {
    // Given
    const { minting, sent, pendingLandings } = mintingWith({
      purses: [{ id: 9, name: "jollity" }],
      credits: [credit(HASH_A, 42, 110)],
      holdLandings: true,
    })
    const first = minting.tick()
    await vi.waitFor(() => expect(sent).toHaveLength(1))

    // When
    const second = minting.tick()
    await settle()

    // Then
    expect(sent).toHaveLength(1)
    while (pendingLandings.length > 0) pendingLandings.shift()!()
    await Promise.all([first, second])
    expect(sent.map((call) => call.credit)).toEqual([HASH_A])
  })

  it("passes over a credit the collectables screen deals in no collection and mints the next one", async () => {
    // Given
    const { minting, sent, logs } = mintingWith({
      purses: [{ id: 9, name: "jollity" }],
      credits: [credit(HASH_A, 42, 110), credit(HASH_B, 42, 120)],
      noCollection: [HASH_A],
    })

    // When
    await minting.tick()

    // Then
    expect(sent.map((call) => call.credit)).toEqual([HASH_B])
    expect(failures).toEqual([])
    expect(logs).toEqual(["Minted the collectible of game 42 into the jollity purse."])
  })

  it("does nothing and logs one line when the host denies the purses", async () => {
    // Given
    const { minting, sent, itemRequests, logs } = mintingWith({
      purses: [{ id: 9, name: "jollity" }],
      credits: [credit(HASH_A, 42, 110)],
      manager: "denied",
    })

    // When
    await minting.tick()

    // Then
    expect(sent).toEqual([])
    expect(itemRequests).toEqual([])
    expect(logs).toEqual(["Minting waits: the host answered Denied for the purses."])
    expect(failures).toEqual([])
  })

  it("logs why it waits once for ticks that wait for the same reason, and again after a tick that minted", async () => {
    // Given
    const setup: Setup = { purses: [{ id: 9, name: "jollity" }], credits: [credit(HASH_A, 42, 110)], assetHub: false }
    const { minting, logs, sent } = mintingWith(setup)
    const waits = () => logs.filter((line) => line.startsWith("Minting waits:"))

    // When
    await minting.tick()
    await minting.tick()

    // Then
    expect(waits()).toEqual(["Minting waits: the credits of the game account cannot be read."])

    // When
    setup.assetHub = true
    await minting.tick()
    setup.assetHub = false
    await minting.tick()

    // Then
    expect(sent).toHaveLength(1)
    expect(waits()).toEqual([
      "Minting waits: the credits of the game account cannot be read.",
      "Minting waits: the credits of the game account cannot be read.",
    ])
  })

  it("never asks the host for the signer while no credit is ready to mint", async () => {
    // Given
    const { minting, sent, signerAsks, logs } = mintingWith({
      purses: [{ id: 9, name: "jollity" }],
      credits: [credit(HASH_A, 42, 110, "earned"), credit(HASH_B, 43, 120, "claimed")],
    })

    // When
    await minting.tick()

    // Then
    expect(signerAsks).toEqual([])
    expect(sent).toEqual([])
    expect(logs).toEqual([])
  })

  it("never asks the host for the signer while every credit is held", async () => {
    // Given
    const { minting, sent, signerAsks, itemRequests, logs } = mintingWith({
      purses: [{ id: 9, name: "jollity" }],
      credits: [fresh(HASH_A, 42, 110), fresh(HASH_B, 43, 120)],
    })

    // When
    await minting.tick()

    // Then
    expect(signerAsks).toEqual([])
    expect(itemRequests).toEqual([])
    expect(sent).toEqual([])
    expect(logs).toEqual([])
  })

  it("holds a credit awarded under a day ago until a close lists it, and mints it on the next tick", async () => {
    // Given
    const pocketed: Record<number, string[]> = {}
    const { minting, sent } = mintingWith({
      purses: [{ id: 9, name: "jollity" }],
      credits: [credit(HASH_A, 42, 110, "claimable", awardedAgo(DAY_SECONDS - 1))],
      pocketed,
    })

    // When
    await minting.tick()
    await minting.tick()

    // Then
    expect(sent).toEqual([])

    // When
    pocketed[42] = [HASH_A]
    await minting.tick()

    // Then
    expect(sent.map((call) => call.credit)).toEqual([HASH_A])
  })

  it("mints a credit a day after its award though the Pocket of its game never closed", async () => {
    // Given
    const { minting, sent, releaseReads } = mintingWith({
      purses: [{ id: 9, name: "jollity" }],
      credits: [credit(HASH_A, 42, 110, "claimable", awardedAgo(DAY_SECONDS))],
    })

    // When
    await minting.tick()

    // Then
    expect(sent.map((call) => call.credit)).toEqual([HASH_A])
    expect(releaseReads).toEqual([`collection:${HASH_A}`])
  })

  it("reads the pieces in the book before the collection the pick deals", async () => {
    // Given
    const { minting, releaseReads } = mintingWith({
      purses: [{ id: 9, name: "jollity" }],
      credits: [fresh(HASH_A, 42, 110), fresh(HASH_B, 42, 120)],
      pocketed: { 42: [HASH_A, HASH_B] },
    })

    // When
    await minting.tick()

    // Then
    expect(releaseReads).toEqual(["pocketed:42", `collection:${HASH_A}`, `collection:${HASH_B}`])
  })

  it("mints a credit of a closed game behind the held credits of another, from one read of the credits", async () => {
    // Given
    const { minting, sent, creditsReads, releaseReads } = mintingWith({
      purses: [{ id: 9, name: "jollity" }],
      credits: [fresh(HASH_A, 42, 110), fresh(HASH_B, 42, 120), fresh(HASH_C, 43, 130)],
      pocketed: { 43: [HASH_C] },
    })

    // When
    await minting.tick()

    // Then
    expect(sent.map((call) => call.credit)).toEqual([HASH_C])
    expect(creditsReads).toEqual([0, 1])
    expect(releaseReads).toEqual(["pocketed:42", "pocketed:43", `collection:${HASH_C}`])
  })

  it("holds a credit of a closed game that was not in the book until a later close holds it", async () => {
    // Given
    const pocketed = { 42: [HASH_A] }
    const { minting, sent } = mintingWith({
      purses: [{ id: 9, name: "jollity" }],
      credits: [fresh(HASH_A, 42, 110), fresh(HASH_B, 42, 120)],
      pocketed,
    })

    // When
    await minting.tick()

    // Then
    expect(sent.map((call) => call.credit)).toEqual([HASH_A])

    // When
    pocketed[42].push(HASH_B)
    await minting.tick()

    // Then
    expect(sent.map((call) => call.credit)).toEqual([HASH_A, HASH_B])
  })

  it("holds the credit and charges no failure when the record of its game cannot be read", async () => {
    // Given
    const { minting, sent, sleeps, logs } = mintingWith({
      purses: [{ id: 9, name: "jollity" }],
      credits: [fresh(HASH_A, 42, 110)],
      pocketFails: true,
    })

    // When
    await minting.tick()

    // Then
    expect(sent).toEqual([])
    expect(sleeps).toEqual([])
    expect(logs).toEqual([])
    expect(failures).toEqual([])
  })

  it("sends the same claim again when the chain refuses it for its nonce, and counts no failure", async () => {
    // Given
    const { minting, sent, sleeps, logs } = mintingWith({
      purses: [{ id: 9, name: "jollity" }],
      credits: [credit(HASH_A, 42, 110)],
      fail: { [HASH_A]: ["Future"] },
    })

    // When
    await minting.tick()

    // Then
    expect(sent).toHaveLength(2)
    expect(sent[1]).toEqual(sent[0])
    expect(failures).toEqual([])
    expect(sleeps).toEqual([])
    expect(logs).toEqual(["Minted the collectible of game 42 into the jollity purse."])
  })

  it("counts a claim whose send rejected as minted when the claim landed anyway", async () => {
    // Given
    const { minting, sent, sleeps, logs } = mintingWith({
      purses: [{ id: 9, name: "jollity" }],
      credits: [credit(HASH_A, 42, 110)],
      reject: { [HASH_A]: { error: "the claim did not land in time", landed: true } },
    })

    // When
    await minting.tick()

    // Then
    expect(sent.map((call) => call.credit)).toEqual([HASH_A])
    expect(logs).toEqual(["The collectible of game 42 was already claimed."])
    expect(failures).toEqual([])
    expect(sleeps).toEqual([])
  })

  it("fails the tick when the send rejected and the claim did not land", async () => {
    // Given
    const { minting, sent, sleeps, logs } = mintingWith({
      purses: [{ id: 9, name: "jollity" }],
      credits: [credit(HASH_A, 42, 110)],
      reject: { [HASH_A]: { error: "the claim did not land in time", landed: false } },
    })

    // When
    await minting.tick()

    // Then
    expect(sent.map((call) => call.credit)).toEqual([HASH_A])
    expect(failures).toEqual([["mint-failed", "failed"]])
    expect(logs).toEqual(["Minting failed: the claim did not land in time"])
    expect(sleeps).toEqual([60_000])
  })

  it("stops minting for the rest of the run once the player declines the signature", async () => {
    // Given
    const { minting, sent, sleeps, logs, listed } = mintingWith({
      purses: [{ id: 9, name: "jollity" }],
      credits: [credit(HASH_A, 42, 110), credit(HASH_B, 43, 120)],
      fail: { [HASH_A]: ["Transaction signing was rejected."] },
      declined: (error) => error === "Transaction signing was rejected.",
    })

    // When
    await minting.tick()
    await minting.tick()
    await minting.tick()

    // Then
    expect(sent.map((call) => call.credit)).toEqual([HASH_A])
    expect(logs).toEqual(["Minting waits: the player declined the signature."])
    expect(failures).toEqual([])
    expect(sleeps).toEqual([])
    expect(listed).toHaveLength(1)
  })

  it("waits for a PGAS allowance that has not landed and mints into the same item on the next tick", async () => {
    // Given
    const { minting, sent, itemRequests, allowanceAsks, sleeps, logs } = mintingWith({
      purses: [{ id: 9, name: "jollity" }],
      credits: [credit(HASH_A, 42, 110)],
      fail: { [HASH_A]: ["Payment", "Payment"] },
      allowance: "Allocated",
    })

    // When
    await minting.tick()
    await minting.tick()

    // Then
    expect(sent.map((call) => keyOf(call.mint_to))).toEqual([keyHex(1), keyHex(1), keyHex(1)])
    expect(itemRequests).toEqual([{ purse: 9, count: 1 }])
    expect(allowanceAsks).toHaveLength(1)
    expect(failures).toEqual([])
    expect(sleeps).toEqual([45_000])
    expect(logs).toEqual([
      "Minting asked the host for the PGAS allowance: Allocated",
      "Minting waits: the PGAS allowance has not landed yet.",
      "Minted the collectible of game 42 into the jollity purse.",
    ])
  })

  it("fails the tick on a fee refusal when the host gave no PGAS allowance", async () => {
    // Given
    const { minting, sent, sleeps, logs } = mintingWith({
      purses: [{ id: 9, name: "jollity" }],
      credits: [credit(HASH_A, 42, 110)],
      fail: { [HASH_A]: ["Payment", "Payment"] },
      allowance: "Rejected",
    })

    // When
    await minting.tick()

    // Then
    expect(sent).toHaveLength(2)
    expect(failures).toEqual([["mint-failed", "failed"]])
    expect(sleeps).toEqual([60_000])
    expect(logs.at(-1)).toBe("Minting failed: Payment")
  })

  it("asks for no PGAS allowance when the claim failed for another reason than the fee", async () => {
    // Given
    const { minting, sent, allowanceAsks } = mintingWith({
      purses: [{ id: 9, name: "jollity" }],
      credits: [credit(HASH_A, 42, 110)],
      fail: { [HASH_A]: ["NftClaims.BadProof"] },
      allowance: "Allocated",
    })

    // When
    await minting.tick()

    // Then
    expect(allowanceAsks).toEqual([])
    expect(sent).toHaveLength(1)
  })

  it("sends the claim once more when the ask for the PGAS allowance rejects", async () => {
    // Given
    const { minting, sent, logs } = mintingWith({
      purses: [{ id: 9, name: "jollity" }],
      credits: [credit(HASH_A, 42, 110)],
      fail: { [HASH_A]: ["Payment"] },
      allowance: new Error("host gone"),
    })

    // When
    await minting.tick()

    // Then
    expect(sent).toHaveLength(2)
    expect(logs).toEqual([
      "Minting asked the host for the PGAS allowance: failed: host gone",
      "Minted the collectible of game 42 into the jollity purse.",
    ])
    expect(failures).toEqual([])
  })

  it("asks for no PGAS allowance when the error only names funds", async () => {
    // Given
    const { minting, sent, allowanceAsks, logs } = mintingWith({
      purses: [{ id: 9, name: "jollity" }],
      credits: [credit(HASH_A, 42, 110)],
      fail: { [HASH_A]: ["FundsUnavailable"] },
      allowance: "Allocated",
    })

    // When
    await minting.tick()

    // Then
    expect(allowanceAsks).toEqual([])
    expect(sent).toHaveLength(1)
    expect(logs).toEqual(["Minting failed: FundsUnavailable"])
  })

  it("asks for the PGAS allowance when the chain says it is unable to pay the fees", async () => {
    // Given
    const { minting, sent, allowanceAsks } = mintingWith({
      purses: [{ id: 9, name: "jollity" }],
      credits: [credit(HASH_A, 42, 110)],
      fail: { [HASH_A]: ["Inability to pay some fees"] },
      allowance: "Allocated",
    })

    // When
    await minting.tick()

    // Then
    expect(allowanceAsks).toHaveLength(1)
    expect(sent).toHaveLength(2)
  })

  it("looks the jollity purse up again after the host lost it", async () => {
    // Given
    const { minting, listed, created, itemRequests, logs, steps } = mintingWith({
      purses: [{ id: 9, name: "jollity" }],
      credits: [credit(HASH_A, 42, 110)],
      losesPurse: true,
    })

    // When
    await minting.tick()

    // Then
    expect(failures).toEqual([["mint-failed", "failed"]])
    expect(logs).toEqual(["Minting failed: Other"])

    // When
    await minting.tick()

    // Then
    expect(listed).toHaveLength(3)
    expect(created).toEqual([{ name: "jollity" }])
    expect(itemRequests[1]).toEqual({ purse: 1, count: 1 })
    expect(steps).toContain(`landed ${HASH_A}`)
  })

  it("makes a new item for a credit whose kept item belonged to a purse the host failed to create an item in", async () => {
    // Given
    const { minting, sent, listed, sleeps, logs } = mintingWith({
      purses: [{ id: 9, name: "jollity" }],
      credits: [credit(HASH_A, 42, 110), credit(HASH_B, 42, 120)],
      fail: { [HASH_A]: ["NftClaims.BadProof"] },
      failsItems: [2],
    })

    // When
    await minting.tick()

    // Then
    expect(sent.map((call) => [call.credit, keyOf(call.mint_to)])).toEqual([[HASH_A, keyHex(1)]])
    expect(failures).toEqual([["mint-failed", "failed"]])

    // When
    await minting.tick()

    // Then
    expect(sent).toHaveLength(1)
    expect(failures).toEqual([
      ["mint-failed", "failed"],
      ["mint-failed", "failed"],
    ])
    expect(logs.at(-1)).toBe("Minting failed: Other")
    expect(listed).toHaveLength(1)

    // When
    await minting.tick()

    // Then
    expect(listed).toHaveLength(2)
    expect(sent.slice(1).map((call) => [call.credit, keyOf(call.mint_to)])).toEqual([
      [HASH_A, keyHex(2)],
      [HASH_B, keyHex(3)],
    ])
    expect(sleeps).toEqual([60_000, 120_000])
  })

  it("waits three ticks for a PGAS allowance that never lands, then fails, and still gives the credit three tries", async () => {
    // Given
    const { minting, sent, sleeps, logs, allowanceAsks } = mintingWith({
      purses: [{ id: 9, name: "jollity" }],
      credits: [credit(HASH_A, 42, 110)],
      fail: { [HASH_A]: Array.from({ length: 12 }, () => "Payment") },
      allowance: "Allocated",
    })
    const asked = "Minting asked the host for the PGAS allowance: Allocated"

    // When
    for (let tick = 0; tick < 3; tick += 1) await minting.tick()

    // Then
    expect(sent).toHaveLength(6)
    expect(failures).toEqual([])
    expect(sleeps).toEqual([45_000, 45_000, 45_000])
    expect(logs).toEqual([asked, "Minting waits: the PGAS allowance has not landed yet.", asked, asked])

    // When
    await minting.tick()

    // Then
    expect(sent).toHaveLength(8)
    expect(failures).toEqual([["mint-failed", "failed"]])
    expect(sleeps.slice(3)).toEqual([60_000])
    expect(logs.slice(4)).toEqual([asked, "Minting failed: Payment"])

    // When
    await minting.tick()
    await minting.tick()

    // Then
    expect(sent).toHaveLength(12)
    expect(failures).toHaveLength(3)
    expect(sleeps.slice(3)).toEqual([60_000, 120_000, 240_000])
    expect(logs.slice(6)).toEqual([
      asked,
      "Minting failed: Payment",
      asked,
      "Minting gives up on the collectible of game 42 until the worker restarts: it failed 3 times.",
      "Minting failed: Payment",
    ])

    // When
    await minting.tick()

    // Then
    expect(sent).toHaveLength(12)
    expect(allowanceAsks).toHaveLength(6)
    expect(failures).toHaveLength(3)
    expect(sleeps).toHaveLength(6)
  })

  it("sends nothing from a tick that starts while it waits for the PGAS allowance, and spends no try on it", async () => {
    // Given
    const { minting, sent, sleeps, pendingSleeps } = mintingWith({
      purses: [{ id: 9, name: "jollity" }],
      credits: [credit(HASH_A, 42, 110)],
      fail: { [HASH_A]: Array.from({ length: 6 }, () => "Payment") },
      allowance: "Allocated",
      holdSleeps: true,
    })
    const waiting = minting.tick()
    await vi.waitFor(() => expect(pendingSleeps).toHaveLength(1))

    // When
    void minting.tick()
    await settle()

    // Then
    expect(sent).toHaveLength(2)

    // When
    pendingSleeps.shift()!()
    await waiting
    for (let wait = 0; wait < 2; wait += 1) {
      const next = minting.tick()
      await vi.waitFor(() => expect(pendingSleeps).toHaveLength(1))
      pendingSleeps.shift()!()
      await next
    }

    // Then
    expect(sent).toHaveLength(6)
    expect(sleeps).toEqual([45_000, 45_000, 45_000])
    expect(failures).toEqual([])
  })

  it("charges a collectables read that throws to its credit", async () => {
    // Given
    const { minting, sent, sleeps, logs, collectionReads } = mintingWith({
      purses: [{ id: 9, name: "jollity" }],
      credits: [credit(HASH_A, 42, 110), credit(HASH_B, 42, 120)],
      collectionFails: [HASH_A],
    })

    // When
    await minting.tick()

    // Then
    expect(sent).toEqual([])
    expect(failures).toEqual([["mint-failed", "failed"]])
    expect(logs).toEqual(["Minting failed: collectables read timed out"])

    // When
    await minting.tick()

    // Then
    expect(sent.map((call) => call.credit)).toEqual([HASH_B])

    // When
    await minting.tick()

    // Then
    expect(logs.slice(1)).toEqual([
      "Minted the collectible of game 42 into the jollity purse.",
      "Minting failed: collectables read timed out",
      "Minting gives up on the collectible of game 42 until the worker restarts: it failed 3 times.",
      "Minting failed: collectables read timed out",
    ])
    expect(sleeps).toEqual([60_000, 60_000, 120_000])

    // When
    const readsBefore = collectionReads.length
    await minting.tick()

    // Then
    expect(collectionReads.slice(readsBefore)).toEqual([])
    expect(sent).toHaveLength(1)
    expect(failures).toHaveLength(3)
  })

  it("starts the count of credits settled at 0 on each run", async () => {
    // Given
    const { minting, sent, sleeps } = mintingWith({
      purses: [{ id: 9, name: "jollity" }],
      credits: [credit(HASH_A, 42, 110), credit(HASH_B, 42, 120)],
      fail: { [HASH_A]: Array.from({ length: 3 }, () => "NftClaims.BadProof") },
    })

    // When
    for (let tick = 0; tick < 3; tick += 1) await minting.tick()

    // Then
    expect(sent.map((call) => call.credit)).toEqual([HASH_A, HASH_B, HASH_A, HASH_A])
    expect(sleeps).toEqual([60_000, 60_000, 120_000])
  })

  it("fails, and does not wait, when the claim sent after the PGAS allowance fails for another reason", async () => {
    // Given
    const { minting, sent, sleeps, logs } = mintingWith({
      purses: [{ id: 9, name: "jollity" }],
      credits: [credit(HASH_A, 42, 110)],
      fail: { [HASH_A]: ["Payment", "NftClaims.BadProof"] },
      allowance: "Allocated",
    })

    // When
    await minting.tick()

    // Then
    expect(sent).toHaveLength(2)
    expect(failures).toEqual([["mint-failed", "failed"]])
    expect(sleeps).toEqual([60_000])
    expect(logs).toEqual(["Minting asked the host for the PGAS allowance: Allocated", "Minting failed: NftClaims.BadProof"])
  })

  it("creates the jollity purse again after the host lost the one the worker created", async () => {
    // Given
    const { minting, listed, created, itemRequests, logs, steps, sleeps } = mintingWith({
      purses: [],
      credits: [credit(HASH_A, 42, 110)],
      losesPurse: true,
    })

    // When
    await minting.tick()

    // Then
    expect(created).toEqual([{ name: "jollity" }])
    expect(itemRequests).toEqual([{ purse: 1, count: 1 }])
    expect(failures).toEqual([["mint-failed", "failed"]])
    expect(logs).toEqual(["Minting failed: Other"])

    // When
    await minting.tick()

    // Then
    expect(created).toEqual([{ name: "jollity" }, { name: "jollity" }])
    expect(listed).toHaveLength(4)
    expect(itemRequests[1]).toEqual({ purse: 1, count: 1 })
    expect(steps).toContain(`landed ${HASH_A}`)
    expect(failures).toEqual([["mint-failed", "failed"]])
    expect(logs.slice(1)).toEqual(["Minted the collectible of game 42 into the jollity purse."])
    expect(sleeps).toEqual([60_000])
  })

  it("gives the next credit its own three waits for the PGAS allowance once a claim lands", async () => {
    // Given
    const { minting, sent, sleeps, logs } = mintingWith({
      purses: [{ id: 9, name: "jollity" }],
      credits: [credit(HASH_A, 42, 110), credit(HASH_B, 42, 120)],
      fail: { [HASH_A]: Array.from({ length: 6 }, () => "Payment"), [HASH_B]: ["Payment", "Payment"] },
      allowance: "Allocated",
    })
    const asked = "Minting asked the host for the PGAS allowance: Allocated"
    const minted = "Minted the collectible of game 42 into the jollity purse."

    // When
    for (let tick = 0; tick < 3; tick += 1) await minting.tick()

    // Then
    expect(sent.map((call) => call.credit)).toEqual(Array.from({ length: 6 }, () => HASH_A))
    expect(failures).toEqual([])

    // When
    await minting.tick()

    // Then
    expect(sent.slice(6).map((call) => call.credit)).toEqual([HASH_A, HASH_B, HASH_B])
    expect(failures).toEqual([])
    expect(sleeps).toEqual([45_000, 45_000, 45_000, 45_000])
    expect(logs.slice(4)).toEqual([minted, asked])

    // When
    await minting.tick()

    // Then
    expect(sent.slice(9).map((call) => call.credit)).toEqual([HASH_B])
    expect(failures).toEqual([])
    expect(logs.slice(6)).toEqual([minted])
  })

  it("never parks a credit the collectables screen deals in no collection", async () => {
    // Given
    const { minting, sent, sleeps, logs, collectionReads } = mintingWith({
      purses: [{ id: 9, name: "jollity" }],
      credits: [credit(HASH_A, 42, 110)],
      noCollection: [HASH_A],
    })

    // When
    for (let tick = 0; tick < 4; tick += 1) await minting.tick()

    // Then
    expect(collectionReads).toEqual([HASH_A, HASH_A, HASH_A, HASH_A])
    expect(failures).toEqual([])
    expect(sent).toEqual([])
    expect(sleeps).toEqual([])
    expect(logs).toEqual([])
  })

  it("never parks a credit while the host hands over no signer", async () => {
    // Given
    const { minting, sent, sleeps, logs, signerAsks, collectionReads } = mintingWith({
      purses: [{ id: 9, name: "jollity" }],
      credits: [credit(HASH_A, 42, 110)],
      signer: false,
    })

    // When
    for (let tick = 0; tick < 4; tick += 1) await minting.tick()

    // Then
    expect(signerAsks).toHaveLength(4)
    expect(collectionReads).toHaveLength(4)
    expect(failures).toEqual([])
    expect(sent).toEqual([])
    expect(sleeps).toEqual([])
    expect(logs).toEqual(["Minting waits: the host hands over no signer."])
  })
})
