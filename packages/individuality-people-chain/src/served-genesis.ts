// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Which genesis of a chain to ask the host for, when no single source can be
 * trusted to be current.
 *
 * Test networks restart from a new genesis (previewnet, every few weeks), and
 * a host serves only the chains of the network it is on: asked for any other
 * hash it refuses, and the product cannot read the chain. Every source of the
 * hash can lag a reset. A product's own table and build overrides lag until
 * someone edits them. The host's chain discovery can lag too: the Android
 * host answers it from a stack descriptor packed into the app at build time,
 * while the chains it actually serves follow the network.
 *
 * So no source is believed on its own. The candidates are asked in order, and
 * the first one the host says it serves wins. Only when the host serves none
 * of them is the network itself asked, through its public endpoint, which
 * names the current genesis; the host checks that one too, so a wrong answer
 * can at worst name another chain the host already serves.
 *
 * Host-free: the product hands in how to ask its host (`serves`) and the
 * network (`live`).
 */

export type Genesis = `0x${string}`

export interface ServedGenesisSources {
  /** The hashes to try, best first. Missing ones and repeats are skipped. */
  readonly candidates: readonly (Genesis | null | undefined)[]
  /**
   * Whether the host serves the chain with this genesis: true or false, or
   * null when it cannot say (no host, or the question failed).
   */
  readonly serves: (genesis: Genesis) => Promise<boolean | null>
  /**
   * The genesis the network itself names now, or null. Asked only when the
   * host serves none of the candidates.
   */
  readonly live?: () => Promise<Genesis | null>
}

/** The chosen genesis and where it came from, for the product's own log. */
export interface ServedGenesis {
  /** The hash to ask the host for; null when there is no candidate at all. */
  readonly genesis: Genesis | null
  /**
   * `served`: the host said it serves `genesis`. `unconfirmed`: the host
   * could not say, so `genesis` is the best candidate it did not refuse.
   * `live`: no candidate was served, the network's own did. `none`: the
   * host serves none, and `genesis` is the first candidate, which it will refuse.
   */
  readonly via: "served" | "unconfirmed" | "live" | "none"
  /** Index of `genesis` among the de-duplicated candidates; -1 for `live` or no candidate. */
  readonly index: number
}

/**
 * The first candidate the host serves, else the network's live genesis when
 * the host serves that, else the first candidate. Never rejects: a `serves`
 * or `live` that throws counts as "cannot say" and "no answer".
 */
export async function servedGenesis(sources: ServedGenesisSources): Promise<ServedGenesis> {
  const candidates = distinct(sources.candidates)
  const first = candidates[0] ?? null
  for (const [index, genesis] of candidates.entries()) {
    const answer = await ask(sources.serves, genesis)
    // A host that cannot answer is an older host or a broken bridge: connect
    // as before, to the best candidate not yet refused, and let the
    // connection say the rest.
    if (answer == null) return { genesis, via: "unconfirmed", index }
    if (answer) return { genesis, via: "served", index }
  }
  const live = await read(sources.live)
  if (live != null && !candidates.includes(live) && (await ask(sources.serves, live)) === true) {
    return { genesis: live, via: "live", index: -1 }
  }
  return { genesis: first, via: "none", index: first == null ? -1 : 0 }
}

/**
 * The genesis a node reports over a JSON-RPC WebSocket (`chain_getBlockHash(0)`),
 * or null when it does not answer in `timeoutMs`, fails, or answers something
 * that is not a hash. Inside a host the socket may wait on the person's
 * permission, which counts against the timeout.
 */
export function readLiveGenesis(
  url: string,
  timeoutMs: number,
  open: (url: string) => WebSocket = (target) => new WebSocket(target),
): Promise<Genesis | null> {
  return new Promise((resolve) => {
    let socket: WebSocket | undefined
    const finish = (genesis: Genesis | null) => {
      clearTimeout(timer)
      resolve(genesis)
      try {
        socket?.close()
      } catch {
        /* already closed */
      }
    }
    const timer = setTimeout(() => finish(null), timeoutMs)
    try {
      socket = open(url)
    } catch {
      finish(null)
      return
    }
    socket.onopen = () => {
      socket?.send(JSON.stringify({ id: 1, jsonrpc: "2.0", method: "chain_getBlockHash", params: [0] }))
    }
    socket.onmessage = (message: MessageEvent) => {
      finish(hashIn(message.data))
    }
    socket.onerror = () => finish(null)
    socket.onclose = () => finish(null)
  })
}

const HASH = /^0x[0-9a-f]{64}$/

function hashIn(data: unknown): Genesis | null {
  if (typeof data !== "string") return null
  try {
    const reply = JSON.parse(data) as { id?: unknown; result?: unknown }
    if (reply.id !== 1 || typeof reply.result !== "string") return null
    const result = reply.result.toLowerCase()
    return HASH.test(result) ? (result as Genesis) : null
  } catch {
    return null
  }
}

function distinct(candidates: readonly (Genesis | null | undefined)[]): Genesis[] {
  const seen: Genesis[] = []
  for (const candidate of candidates) {
    const genesis = candidate?.toLowerCase() as Genesis | undefined
    if (genesis != null && HASH.test(genesis) && !seen.includes(genesis)) seen.push(genesis)
  }
  return seen
}

async function ask(serves: ServedGenesisSources["serves"], genesis: Genesis): Promise<boolean | null> {
  try {
    return await serves(genesis)
  } catch {
    return null
  }
}

async function read(live: ServedGenesisSources["live"]): Promise<Genesis | null> {
  if (live == null) return null
  try {
    const genesis = (await live())?.toLowerCase()
    return genesis != null && HASH.test(genesis) ? (genesis as Genesis) : null
  } catch {
    return null
  }
}
