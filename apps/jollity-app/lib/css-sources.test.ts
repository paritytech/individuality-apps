// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

// `next dev --webpack` (what an app=local dev run uses) watches every directory the app's Tailwind @source names.
// An `@source "../../.."` (the repo root) makes Fast Refresh rebuild ~140 times a minute on an idle page, until the
// app chunks time out and the stale-build check never reads the version file. This compiles the real stylesheet the
// way the app's PostCSS setup does and pins what it scans.
import { globSync, readFileSync } from "node:fs"
import { resolve } from "node:path"
import { compile } from "@tailwindcss/node"
import { describe, expect, it } from "vitest"

const APP = resolve(__dirname, "..")
const ROOT = resolve(APP, "../..")
const FILE = resolve(APP, "app/globals.css")

const compiled = () => compile(readFileSync(FILE, "utf8"), { base: resolve(APP, "app"), onDependency: () => {} })

async function sources() {
  const { sources } = await compiled()
  return sources.map((s) => ({ dir: resolve(s.base, s.pattern === "**/*" ? "." : s.pattern), negated: s.negated }))
}

describe("the app's Tailwind @source folders", () => {
  it("compiles, and scans the workspace packages and the worker", async () => {
    const dirs = (await sources()).filter((s) => !s.negated).map((s) => s.dir)
    expect(dirs).toContain(resolve(ROOT, "packages"))
    expect(dirs).toContain(resolve(ROOT, "apps/jollity-worker"))
  })
  it("never scans the repo root, apps/, scripts/ or the bots' output", async () => {
    for (const { dir, negated } of await sources()) {
      if (negated) continue
      for (const wide of [ROOT, resolve(ROOT, "apps"), resolve(ROOT, "scripts")]) expect(dir, "watched by next dev --webpack").not.toBe(wide)
    }
  })
})

describe("the docklet bars", () => {
  it("builds every docklet utility", async () => {
    const css = (await compiled()).build(["docklet-lift", "docklet-glide", "docklet-clear-4"])
    for (const rule of [".docklet-lift {", ".docklet-glide {", ".docklet-clear-4 {"]) expect(css).toContain(rule)
  })
  it("lifts a bar by the docklet inset, or by what its screen sets", async () => {
    const css = (await compiled()).build(["docklet-lift"])
    expect(css).toContain("translate: 0 calc(-1 * var(--docklet-lift, var(--docklet-inset)))")
  })
  it("reads the bottom inset in one place, so one hold covers every bar", () => {
    const readers = globSync("{app,components,lib}/**/*.{ts,tsx,css}", { cwd: APP })
      .filter((file) => !file.endsWith(".test.ts"))
      .flatMap((file) => readFileSync(resolve(APP, file), "utf8").split("\n").filter((line) => line.includes("safe-area-inset-bottom")))
    expect(readers).toEqual(["  --docklet-inset: env(safe-area-inset-bottom, 0px);"])
  })
  it("mounts the hold in the layout, so it covers every screen", () => {
    expect(readFileSync(resolve(APP, "app/layout.tsx"), "utf8")).toMatch(/^\s*<DockletHold \/>$/m)
  })
})
