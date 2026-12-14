// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("../debug/log-store", () => ({ devLog: vi.fn() }))

const live = vi.hoisted(() => ({ read: vi.fn<(url: string, timeoutMs: number) => Promise<string | null>>() }))
vi.mock("@individuality/people-chain", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@individuality/people-chain")>()),
  readLiveGenesis: live.read,
}))

const STALE = `0x${"7f".repeat(32)}` as const
const CURRENT = `0x${"ec".repeat(32)}` as const
const TABLE = `0x${"cd".repeat(32)}` as const

/** A host whose discovery names `discovered` and that serves `served`; `served` null for a host without the question. */
function host(discovered: string | null, served: readonly string[] | null) {
  return {
    getHostChainInfo: vi.fn(async () => ({ chains: discovered == null ? {} : { People: discovered } })),
    ...(served == null
      ? {}
      : { isChainSupported: vi.fn(async (genesis: string) => ({ ok: true, value: served.includes(genesis) })) }),
  } as unknown as Parameters<typeof import("./chain-genesis").hostChainGenesis>[0]
}

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_NETWORK_NAME", "previewnet")
  live.read.mockReset()
  live.read.mockResolvedValue(null)
})
afterEach(() => vi.unstubAllEnvs())

describe("the genesis the host serves", () => {
  it("is the discovered one when the host serves it", async () => {
    const { hostChainGenesis } = await import("./chain-genesis")
    expect(await hostChainGenesis(host(CURRENT, [CURRENT]), "People")).toMatchObject({ genesis: CURRENT, via: "served" })
    expect(live.read).not.toHaveBeenCalled()
  })

  // The Android host answers discovery from a stack packed into the app, which lags a previewnet reset.
  it("passes over a discovered genesis the host refuses, for the build's", async () => {
    vi.stubEnv("NEXT_PUBLIC_PEOPLE_GENESIS", TABLE)
    const { hostChainGenesis } = await import("./chain-genesis")
    expect(await hostChainGenesis(host(STALE, [TABLE]), "People")).toMatchObject({
      genesis: TABLE,
      via: "served",
      discovered: STALE,
    })
  })

  it("asks the network's own endpoint when the host serves none it knows", async () => {
    live.read.mockResolvedValue(CURRENT)
    const { hostChainGenesis } = await import("./chain-genesis")
    const { NETWORK_CONFIG } = await import("@jollity/protocol")
    expect(await hostChainGenesis(host(STALE, [CURRENT]), "People")).toMatchObject({ genesis: CURRENT, via: "live" })
    expect(live.read).toHaveBeenCalledWith(NETWORK_CONFIG.previewnet.peopleRpc, expect.any(Number))
  })

  it("keeps the discovered one on a host that cannot say what it serves", async () => {
    const { hostChainGenesis } = await import("./chain-genesis")
    expect(await hostChainGenesis(host(STALE, null), "People")).toMatchObject({ genesis: STALE, via: "unconfirmed" })
  })
})
