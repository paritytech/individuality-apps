// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import { readFileSync } from "node:fs"

const DESCRIPTORS = "@parity/product-sdk-descriptors"
const STUB = "./lib/build/descriptor-stub.ts"

// The game chain client types every network with the paseo individuality set, so previewnet keeps it.
const KEPT_CHAINS = {
  paseo: (chain) => chain.startsWith("paseo-"),
  previewnet: (chain) => chain.startsWith("previewnet-") || chain === "paseo-individuality",
}

// The package exports hide its package.json from require.resolve, so it is read by path.
export function descriptorChains() {
  const manifest = new URL(`../../../../node_modules/${DESCRIPTORS}/package.json`, import.meta.url)
  return Object.keys(JSON.parse(readFileSync(manifest, "utf8")).exports).map((key) => key.replace(/^\.\//, ""))
}

export function descriptorAliases(networkName) {
  if (!Object.hasOwn(KEPT_CHAINS, networkName)) return {}
  const isKept = KEPT_CHAINS[networkName]
  return Object.fromEntries(
    descriptorChains()
      .filter((chain) => !isKept(chain))
      .map((chain) => [`${DESCRIPTORS}/${chain}`, STUB]),
  )
}
