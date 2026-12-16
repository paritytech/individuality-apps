// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import { existsSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it } from "vitest"
import { descriptorAliases, descriptorChains } from "./descriptor-aliases.mjs"

const APP = resolve(__dirname, "../..")
const DESCRIPTORS = "@parity/product-sdk-descriptors"

const specifier = (chain: string) => `${DESCRIPTORS}/${chain}`
const descriptorName = (chain: string) => chain.replaceAll("-", "_")

describe("descriptor aliasing works", () => {
  it("stubs every chain but paseo-individuality on a paseo build", () => {
    // Given
    const stubbed = [
      "devnet-asset-hub",
      "devnet-bulletin",
      "devnet-individuality",
      "kusama-asset-hub",
      "paseo-asset-hub",
      "paseo-bulletin",
      "polkadot-asset-hub",
      "polkadot-bulletin",
      "polkadot-individuality",
      "previewnet-asset-hub",
      "previewnet-bulletin",
      "previewnet-individuality",
    ].map(specifier)

    // When
    const aliases = descriptorAliases("paseo")

    // Then
    expect(Object.keys(aliases).sort()).toEqual(stubbed)
  })

  it("keeps only the two individuality chains on a previewnet build", () => {
    // Given
    const stubbed = [
      "devnet-asset-hub",
      "devnet-bulletin",
      "devnet-individuality",
      "kusama-asset-hub",
      "paseo-asset-hub",
      "paseo-bulletin",
      "polkadot-asset-hub",
      "polkadot-bulletin",
      "polkadot-individuality",
      "previewnet-asset-hub",
      "previewnet-bulletin",
    ].map(specifier)

    // When
    const aliases = descriptorAliases("previewnet")

    // Then
    expect(Object.keys(aliases).sort()).toEqual(stubbed)
  })

  it("stubs nothing on a local build, with no network or for a name the object prototype holds", () => {
    // When
    const local = descriptorAliases("local")
    const unset = descriptorAliases(undefined)
    const constructorName = descriptorAliases("constructor")
    const protoName = descriptorAliases("__proto__")

    // Then
    expect(local).toEqual({})
    expect(unset).toEqual({})
    expect(constructorName).toEqual({})
    expect(protoName).toEqual({})
  })

  it("points every stubbed chain at the stub module, resolved from the app folder", () => {
    // When
    const targets = [...Object.values(descriptorAliases("paseo")), ...Object.values(descriptorAliases("previewnet"))]

    // Then
    expect(targets.length).toBeGreaterThan(0)
    for (const target of targets) {
      expect(existsSync(resolve(APP, target)), target).toBe(true)
      expect(resolve(APP, target)).toBe(resolve(__dirname, "descriptor-stub.ts"))
    }
  })
})

describe("the descriptor stub works", () => {
  it("exports every descriptor of the SDK with no genesis, so a read of it at load gets undefined and no throw", async () => {
    // Given
    const stub = (await import("./descriptor-stub")) as Record<string, unknown>

    // When
    const names = descriptorChains().map(descriptorName)

    // Then
    expect(names.length).toBeGreaterThan(0)
    for (const name of names) {
      expect(stub[name], name).toBeInstanceOf(Object)
      expect((stub[name] as { genesis?: unknown }).genesis, name).toBeUndefined()
    }
  })
})
