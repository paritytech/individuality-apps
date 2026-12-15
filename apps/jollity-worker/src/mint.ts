// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Mints each collectible a game earned into the `jollity` purse of the host, in
 * the background, one claim at a time.
 *
 * Each claimable credit of the game account becomes one `NftClaims.claim` into a
 * new item of that purse, in the collection the collectables screen deals it in.
 * A claim fixes the collection, so a credit waits until the player closes the
 * Pocket book with it inside, which ends its picks, or until a day after its
 * award for one that no close held.
 *
 * Another product reads the purse once the player lets it, so the purse is found
 * by its name and its lowest id, as the Stash finds its own, and never stored.
 *
 * A credit spent elsewhere, by the Stash or an earlier run, counts as minted. A
 * credit that failed three times waits until the worker restarts, so it cannot
 * hold the others behind a 15 min pause.
 */
import { asProductId, hostErrorName, type NftPurseManager } from "@parity/product-sdk-host"
import type { Claim } from "@parity/product-sdk-nfts"
import { isNonceRefusal, type DispatchResult } from "@individuality/people-chain"
import { normalizeCreditHash } from "@jollity/collectables"
import type { CommonSignerTxCreator } from "@polkadot-api/signers-common"
import { chatCount, chatFailure } from "./telemetry"

const PURSE_NAME = "jollity"
const PAUSE_MS = 60_000
const MAX_PAUSE_MS = 15 * 60_000
const TRIES_PER_CREDIT = 3
// Just under the 60 s beat, so the next beat finds the wait over and tries the claim again.
const ALLOWANCE_WAIT_MS = 45_000
const HOLD_MS = 24 * 60 * 60_000

/** The arguments of `NftClaims.claim` but the claimant, which is always the game account. */
export interface MintCall {
  block: number
  credit: string
  leaf_index: number
  proof: string[]
  collection: number
  mint_to: string
}

export interface MintDependencies {
  productId: string
  purses(): Promise<Pick<NftPurseManager, "listPurses" | "createPurse" | "createItems"> | null>
  /** The credits of the game account, or null while they cannot be read. */
  credits(): Promise<Claim[] | null>
  /** The collection the collectables screen of the game deals the credit in, or null while it deals none. */
  collection(hash: string, gameIndex: number): Promise<number | null>
  /** The credits of the game that were in the Pocket book when the player closed it, as normalizeCreditHash writes them. */
  pocketed(gameIndex: number): Promise<readonly string[]>
  /** The time of the chain now, in milliseconds. */
  now(): Promise<number>
  signer(): Promise<CommonSignerTxCreator | null>
  submit(signer: CommonSignerTxCreator, call: MintCall): Promise<DispatchResult>
  allowance?(): Promise<string>
  /** Whether a failed send was the player declining the signature, after which nothing more is minted while the worker runs. */
  declined(error: string): boolean
  sleep(ms: number): Promise<void>
  log(kind: "info" | "error", text: string): void
}

export interface Minting {
  tick(): Promise<void>
}

type Mintable = Claim & { hash: string; gameIndex: number; leafIndex: number; proof: string[] }

const mintable = (claim: Claim): claim is Mintable =>
  claim.state === "claimable" && claim.hash !== null && claim.gameIndex !== null && claim.leafIndex !== null && claim.proof !== null

const isFeeRefusal = (error: string) => /\bPayment\b|[Ii]nability to pay/.test(error)

class Skip extends Error {
  constructor(
    message: string,
    readonly waitMs = 0,
  ) {
    super(message)
  }
}

const DECLINED = "the player declined the signature"

export function createMinting(dependencies: MintDependencies): Minting {
  const { productId, log } = dependencies
  let purse: number | null = null
  let running = false
  let failures = 0
  let lastSkip: string | null = null
  let created = false
  let stopped = false
  let settledInRun = 0
  let allowanceWaits = 0
  const failed = new Map<string, number>()
  const keys = new Map<string, string>()

  const skip = (why: string) => {
    if (why !== lastSkip) log("info", `Minting waits: ${why}.`)
    lastSkip = why
  }

  const jollityPurse = async (manager: Pick<NftPurseManager, "listPurses" | "createPurse">) => {
    const lowest = async () => {
      const purses = await manager.listPurses({ owner: { tag: "Product", value: asProductId(productId) } })
      const ids = purses.filter((each) => each.name === PURSE_NAME).map((each) => each.id)
      return ids.length > 0 ? Math.min(...ids) : null
    }
    const found = await lowest()
    if (found !== null || created) return found
    await manager.createPurse({ name: PURSE_NAME })
    created = true
    return lowest()
  }

  const spent = async (hash: string) => (await dependencies.credits())?.some((claim) => claim.hash === hash && claim.state === "claimed") === true

  const newItem = async (manager: Pick<NftPurseManager, "createItems">, id: number) => {
    try {
      return (await manager.createItems({ purse: id, count: 1 }))[0]
    } catch (error) {
      // The host names no lost purse for this call, so any failure looks the purse up again.
      purse = null
      created = false
      keys.clear()
      throw error
    }
  }

  const mintOne = async (
    manager: Pick<NftPurseManager, "createItems">,
    signer: CommonSignerTxCreator,
    id: number,
    credit: Mintable,
    collection: number,
  ) => {
    const key = keys.get(credit.hash) ?? (await newItem(manager, id))
    if (!key) throw new Error("the host created no item")
    keys.set(credit.hash, key)
    const call: MintCall = {
      block: credit.awardBlock,
      credit: credit.hash,
      leaf_index: credit.leafIndex,
      proof: credit.proof,
      collection,
      mint_to: key,
    }
    const send = () =>
      dependencies.submit(signer, call).catch((error: unknown): DispatchResult => ({ ok: false, error: error instanceof Error ? error.message : String(error) }))
    let result = await send()
    if (!result.ok && isFeeRefusal(result.error) && dependencies.allowance) {
      const answer = await dependencies.allowance().catch((error: unknown) => `failed: ${error instanceof Error ? error.message : String(error)}`)
      log("info", `Minting asked the host for the PGAS allowance: ${answer}`)
      result = await send()
      if (!result.ok && isFeeRefusal(result.error) && answer === "Allocated" && allowanceWaits < TRIES_PER_CREDIT) {
        allowanceWaits += 1
        throw new Skip("the PGAS allowance has not landed yet", ALLOWANCE_WAIT_MS)
      }
    }
    if (!result.ok && isNonceRefusal(result.error)) result = await send()
    if (result.ok) {
      keys.delete(credit.hash)
      allowanceWaits = 0
      chatCount("chat.mint.landed")
      log("info", `Minted the collectible of game ${credit.gameIndex} into the ${PURSE_NAME} purse.`)
      return
    }
    if (dependencies.declined(result.error)) {
      stopped = true
      throw new Skip(DECLINED)
    }
    if (await spent(credit.hash)) {
      keys.delete(credit.hash)
      log("info", `The collectible of game ${credit.gameIndex} was already claimed.`)
      return
    }
    throw new Error(result.error)
  }

  const charge = (credit: Mintable, error: unknown): never => {
    const tries = (failed.get(credit.hash) ?? 0) + 1
    failed.set(credit.hash, tries)
    if (tries === TRIES_PER_CREDIT) log("error", `Minting gives up on the collectible of game ${credit.gameIndex} until the worker restarts: it failed ${tries} times.`)
    throw error
  }

  const releaseCheck = () => {
    const inBookOf = new Map<number, ReadonlySet<string>>()
    let now: number | null = null
    return async (credit: Mintable) => {
      if (credit.awardedAt === null) return true
      now ??= await dependencies.now()
      if (now >= credit.awardedAt * 1000 + HOLD_MS) return true
      const inBook = inBookOf.get(credit.gameIndex) ?? new Set(await dependencies.pocketed(credit.gameIndex).catch(() => []))
      inBookOf.set(credit.gameIndex, inBook)
      const hash = normalizeCreditHash(credit.hash)
      return hash !== null && inBook.has(hash)
    }
  }

  const run = async () => {
    settledInRun = 0
    if (stopped) throw new Skip(DECLINED)
    const manager = await dependencies.purses()
    if (!manager) throw new Skip("the host has no purses")
    try {
      purse ??= await jollityPurse(manager)
    } catch (error) {
      const name = hostErrorName(error)
      if (name === "Unsupported" || name === "Denied") throw new Skip(`the host answered ${name} for the purses`)
      throw error
    }
    if (purse === null) throw new Error(`the host lists no ${PURSE_NAME} purse after creating one`)
    let signer: CommonSignerTxCreator | null = null
    const passed = new Set<string>()
    const released = releaseCheck()
    for (;;) {
      const credits = await dependencies.credits()
      if (!credits) throw new Skip("the credits of the game account cannot be read")
      const waiting = credits
        .filter(mintable)
        .filter((credit) => !passed.has(credit.hash) && (failed.get(credit.hash) ?? 0) < TRIES_PER_CREDIT)
        .sort((a, b) => (failed.get(a.hash) ?? 0) - (failed.get(b.hash) ?? 0) || a.awardBlock - b.awardBlock)
      let next: Mintable | null = null
      for (const credit of waiting) {
        passed.add(credit.hash)
        if (!(await released(credit))) continue
        next = credit
        break
      }
      if (!next) return
      // Read after the Pocket check, since a pick read before it could be older than the close.
      const collection = await dependencies.collection(next.hash, next.gameIndex).catch((error: unknown) => charge(next, error))
      if (collection === null) continue
      signer ??= await dependencies.signer()
      if (!signer) throw new Skip("the host hands over no signer")
      try {
        await mintOne(manager, signer, purse, next, collection)
      } catch (error) {
        if (error instanceof Skip) throw error
        charge(next, error)
      }
      failed.delete(next.hash)
      settledInRun += 1
    }
  }

  return {
    async tick() {
      if (running) return
      running = true
      try {
        await run()
        failures = 0
        lastSkip = null
      } catch (error) {
        if (error instanceof Skip) {
          skip(error.message)
          if (error.waitMs > 0) await dependencies.sleep(error.waitMs)
          return
        }
        failures = settledInRun > 0 ? 1 : failures + 1
        const reason = error instanceof Error ? error.message : String(error)
        chatFailure("mint-failed", "failed", { error: reason })
        log("error", `Minting failed: ${reason}`)
        await dependencies.sleep(Math.min(PAUSE_MS * 2 ** (failures - 1), MAX_PAUSE_MS))
      } finally {
        running = false
      }
    },
  }
}
