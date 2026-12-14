// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * The genesis of a chain to ask the host for: the one it serves.
 *
 * Previewnet restarts from a new genesis every few weeks, and a host refuses
 * a chain it does not serve, so a stale hash leaves the page without a chain.
 * Every source can lag a reset. The host's own chain discovery can lag too:
 * the Android host answers it from a stack descriptor packed into the app,
 * while the chains it serves follow the network. So the candidates (the
 * host's discovery, then `chainGenesis`, the build's override or the table)
 * go through `servedGenesis` (`@individuality/people-chain`). The first the
 * host serves (`isChainSupported`) wins, and when it serves none the
 * network's public endpoint names the genesis, which the host checks too.
 *
 * The engine (People and Asset Hub), the name link and the TURN proof all
 * take their genesis from here, so they sign and read on one chain.
 */
import { readLiveGenesis, servedGenesis, type Genesis, type ServedGenesis } from "@individuality/people-chain"
import { chainGenesis, NETWORK_CONFIG, networkName } from "@jollity/protocol"
import { devLog } from "../debug/log-store"
import { describeError } from "./error-detail"

type HostSdk = Pick<typeof import("@parity/product-sdk-host"), "getHostChainInfo"> &
  Partial<Pick<typeof import("@parity/product-sdk-host"), "isChainSupported">>

/** Discovery on a host without the handler may never answer; nothing waits on it forever. */
export const DISCOVERY_TIMEOUT_MS = 5_000
/** As long as a host's yes or no on one genesis is waited for. */
const SERVES_TIMEOUT_MS = 3_000
/** As long as the network's endpoint is waited for, a permission prompt included. */
const LIVE_TIMEOUT_MS = 8_000

/** truapi's ChainIdentifier status values; the codec refuses lowercase ones. */
export type HostChain = "People" | "AssetHub"

export interface ChosenGenesis extends ServedGenesis {
  /** What the host's discovery named, if anything. */
  readonly discovered: Genesis | null
}

/**
 * The genesis of `chain` the host serves, chosen among discovery, the build
 * and the table, else the network's own. Never rejects.
 */
export async function hostChainGenesis(sdk: HostSdk, chain: HostChain): Promise<ChosenGenesis> {
  const discovered = await discover(sdk, chain)
  const chosen = await servedGenesis({
    candidates: [discovered, tableGenesis(chain)],
    // Read here, not above: an SDK without it throws on the read, and servedGenesis takes a throw as "cannot say".
    serves: async (genesis) => {
      const isChainSupported = sdk.isChainSupported
      if (typeof isChainSupported !== "function") return null
      const answer = await within(isChainSupported(genesis), SERVES_TIMEOUT_MS)
      return answer == null || !answer.ok ? null : answer.value
    },
    live: async () => {
      const name = networkName()
      if (name === "local") return null
      const { peopleRpc, assetHubRpc } = NETWORK_CONFIG[name]
      return readLiveGenesis(chain === "People" ? peopleRpc : assetHubRpc, LIVE_TIMEOUT_MS)
    },
  })
  devLog(
    "engine",
    `${chain} chain genesis`,
    { via: chosen.via, genesis: chosen.genesis, discovered },
    chosen.via === "none" || (discovered != null && discovered !== chosen.genesis) ? "warn" : "info",
  )
  return { ...chosen, discovered }
}

/** The build's override or the table's genesis; none for a build that names no network, as tests are. */
function tableGenesis(chain: HostChain): Genesis | undefined {
  try {
    return chainGenesis(chain === "People" ? "people" : "hubNextV2")
  } catch {
    return undefined
  }
}

async function discover(sdk: HostSdk, chain: HostChain): Promise<Genesis | null> {
  const answer = await within(
    sdk.getHostChainInfo([chain]).catch((error: unknown) => {
      devLog("engine", "chain discovery failed", { detail: describeError(error) }, "warn")
      return undefined
    }),
    DISCOVERY_TIMEOUT_MS,
  )
  return ((answer?.chains as Partial<Record<HostChain, string>> | undefined)?.[chain] as Genesis | undefined) ?? null
}

/** The promise's value, or undefined if it has none within `ms`. */
async function within<T>(promise: Promise<T>, ms: number): Promise<T | undefined> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      promise,
      new Promise<undefined>((resolve) => {
        timer = setTimeout(() => resolve(undefined), ms)
      }),
    ])
  } finally {
    clearTimeout(timer)
  }
}
