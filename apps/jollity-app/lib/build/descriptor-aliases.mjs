// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import { readFileSync } from "node:fs"

const DESCRIPTORS = "@parity/product-sdk-descriptors"
const STUB = "./lib/build/descriptor-stub.ts"

// Jollity reads a descriptor only for the People chain, and the game chain client types every network with the paseo one.
// A build that turns the SDK cloud storage on needs the asset hub and bulletin of the cloud storage environment kept here too.
const KEPT_CHAINS = {
  paseo: (chain) => chain === "paseo-individuality",
  previewnet: (chain) => chain === "previewnet-individuality" || chain === "paseo-individuality",
}

// The package exports hide its package.json from require.resolve, so it is read by path.
// "stacks" is no chain: the individuality SDK calls into it to name the network of an error.
export function descriptorChains() {
  const manifest = new URL(`../../../../node_modules/${DESCRIPTORS}/package.json`, import.meta.url)
  return Object.keys(JSON.parse(readFileSync(manifest, "utf8")).exports)
    .map((key) => key.replace(/^\.\//, ""))
    .filter((key) => !key.startsWith("stacks"))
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
