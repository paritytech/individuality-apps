// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Which People chain entries Humanity reads or calls a live runtime no longer
 * matches, per network.
 *
 *   npm run humanity:chain:compat
 *
 * Run it when a network upgrades its runtime. The typed API refuses a read
 * whose entry changed shape (`Incompatible runtime entry`), so every entry
 * this lists as changed is a read that fails on that network today. Fix
 * each one there before it reaches the other network: read it untyped in
 * `src/chain/runtime-records.ts` and accept both shapes, or, once every
 * network runs the new runtime, refresh the metadata (`npm run papi:update`
 * in this package).
 *
 * The entries come from the source itself (every `api.query|tx|constants|apis`
 * use), so the list cannot go stale. An entry the People runtime does not have
 * belongs to another chain's API (Asset Hub) and is listed apart.
 */

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { people } from "@polkadot-api/descriptors";
import { decAnyMetadata, unifyMetadata } from "@polkadot-api/substrate-bindings";
import { CompatibilityLevel, createClient } from "polkadot-api";
import { getWsProvider } from "polkadot-api/ws";

import { paseo } from "../.papi/paseo-descriptors/dist/index.js";

const ROOT = resolve(fileURLToPath(import.meta.url), "../../../..");
const SOURCES = ["packages/humanity-shared/src", "apps/humanity-app/src", "apps/humanity-worker/src"];
const KINDS = ["query", "tx", "constants", "apis"] as const;
type Kind = (typeof KINDS)[number];

interface CompatHelper {
  isCompatible: (from?: CompatibilityLevel) => boolean;
}
type CompatApi = Record<Kind, Record<string, Record<string, CompatHelper | undefined> | undefined>>;

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return /\.tsx?$/.test(name) ? [path] : [];
  });
}

function usedEntries(): Map<string, { kind: Kind; pallet: string; name: string }> {
  const entries = new Map<string, { kind: Kind; pallet: string; name: string }>();
  const pattern = /\bapi\.(query|tx|constants|apis)\.([A-Z]\w*)\.(\w+)/g;
  for (const file of SOURCES.flatMap((dir) => sourceFiles(join(ROOT, dir)))) {
    for (const [, kind, pallet, name] of readFileSync(file, "utf8").matchAll(pattern)) {
      entries.set(`${kind} ${pallet}.${name}`, { kind: kind as Kind, pallet: pallet!, name: name! });
    }
  }
  return entries;
}

/** Every entry the live runtime has, labelled as {@link usedEntries} labels them. */
function presentEntries(metadata: ReturnType<typeof unifyMetadata>): Set<string> {
  const present = new Set<string>();
  for (const pallet of metadata.pallets) {
    for (const item of pallet.storage?.items ?? []) present.add(`query ${pallet.name}.${item.name}`);
    for (const constant of pallet.constants) present.add(`constants ${pallet.name}.${constant.name}`);
    const calls = pallet.calls == null ? undefined : metadata.lookup[pallet.calls.type];
    if (calls?.def.tag === "variant") {
      for (const call of calls.def.value) present.add(`tx ${pallet.name}.${call.name}`);
    }
  }
  for (const api of metadata.apis) {
    for (const method of api.methods) present.add(`apis ${api.name}.${method.name}`);
  }
  return present;
}

const entries = usedEntries();
let changed = 0;
// Each descriptor's own papi config names the node it was generated from.
const PAPI = resolve(fileURLToPath(import.meta.url), "../../.papi");
function wsUrl(config: string, entry: string): string {
  const parsed = JSON.parse(readFileSync(join(PAPI, config), "utf8")) as {
    entries: Record<string, { wsUrl: string }>;
  };
  return parsed.entries[entry]!.wsUrl;
}
const NETWORKS = [
  { name: "paseo-next-v2", url: wsUrl("paseo.json", "paseo"), descriptors: paseo },
  { name: "Previewnet", url: wsUrl("polkadot-api.json", "people"), descriptors: people },
] as const;

for (const { name: network, url, descriptors } of NETWORKS) {
  const client = createClient(getWsProvider(url));
  try {
    const version = (await client.getUnsafeApi().constants.System.Version()) as { spec_version: number };
    const { compat } = (await client.getTypedApi(descriptors).getStaticApis()) as unknown as { compat: CompatApi };
    const block = await client.getFinalizedBlock();
    const live = presentEntries(unifyMetadata(decAnyMetadata(await client.getMetadata(block.hash))));
    const incompatible: string[] = [];
    const elsewhere: string[] = [];
    for (const [label, { kind, pallet, name }] of [...entries].sort()) {
      if (!live.has(label)) elsewhere.push(label);
      else if (compat[kind][pallet]?.[name]?.isCompatible(CompatibilityLevel.BackwardsCompatible) !== true) {
        incompatible.push(label);
      }
    }
    changed += incompatible.length;
    console.log(`${network}, runtime ${version.spec_version}: ${entries.size} entries`);
    console.log(incompatible.length === 0 ? "  every People entry matches" : incompatible.map((e) => `  changed: ${e}`).join("\n"));
    if (elsewhere.length > 0) console.log(`  not in this runtime, so another chain's API: ${elsewhere.join(", ")}`);
  } finally {
    client.destroy();
  }
}
console.log(
  changed === 0
    ? "Nothing to do."
    : "A changed entry fails its typed read, unless it is one of runtime-records.ts' untyped reads, which accept both shapes.",
);
process.exit(0);
