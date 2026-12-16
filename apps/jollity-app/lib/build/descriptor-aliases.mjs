// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import { existsSync, readdirSync, readFileSync } from "node:fs"

const DESCRIPTORS = "@parity/product-sdk-descriptors"
const STUB = "./lib/build/descriptor-stub.ts"
const PARITY = new URL("../../../../node_modules/@parity/", import.meta.url)

// Jollity reads a descriptor only for the People chain, and the game chain client types every network with the paseo one.
// A build that turns the SDK cloud storage on needs the asset hub and bulletin of the cloud storage environment kept here too.
const KEPT_CHAINS = {
  paseo: (chain) => chain === "paseo-individuality",
  previewnet: (chain) => chain === "previewnet-individuality" || chain === "paseo-individuality",
}

// The package exports hide its package.json from require.resolve, so each copy is read by path: the hoisted one, and
// the older ones SDK packages pinned behind it keep under their own node_modules (chain-client and cloud-storage). Every
// chain any copy exports is listed, and `stacks` is not a chain: the individuality SDK reads the network values there.
export function descriptorChains() {
  const manifests = [
    new URL("product-sdk-descriptors/package.json", PARITY),
    ...readdirSync(PARITY).map((name) => new URL(`${name}/node_modules/${DESCRIPTORS}/package.json`, PARITY)),
  ].filter((manifest) => existsSync(manifest))
  const chains = manifests.flatMap((manifest) =>
    Object.keys(JSON.parse(readFileSync(manifest, "utf8")).exports).map((key) => key.replace(/^\.\//, "")),
  )
  return [...new Set(chains)].filter((chain) => !chain.startsWith("stacks")).sort()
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
