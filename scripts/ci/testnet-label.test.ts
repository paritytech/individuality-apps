// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import { spawnSync } from "node:child_process"
import { chmodSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { describe, expect, it } from "vitest"

const script = join(__dirname, "testnet-label.sh")

// A stand-in for `gh` that answers a read from a JSON file through jq, the way
// `gh api --jq` does, and records each delete.
const FAKE_GH = `#!/usr/bin/env bash
dir=$(dirname "$0")
filter=.
url=
method=GET
while [ $# -gt 0 ]; do
  case "$1" in
    --jq) filter="$2"; shift ;;
    -X) method="$2"; shift ;;
    repos/*) url="$1" ;;
  esac
  shift
done
[ ! -f "$dir/fail" ] || exit 1
if [ "$method" = DELETE ]; then echo "$url" >> "$dir/deleted"; exit 0; fi
echo "$url" >> "$dir/read"
jq -r "$filter" "$dir/answer.json"
`

function run(command: string, answer: unknown, { fail = false } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "testnet-label-"))
  writeFileSync(join(dir, "gh"), FAKE_GH)
  chmodSync(join(dir, "gh"), 0o755)
  writeFileSync(join(dir, "answer.json"), JSON.stringify(answer))
  if (fail) writeFileSync(join(dir, "fail"), "")
  const r = spawnSync("bash", [script, command], {
    encoding: "utf8",
    env: { PATH: `${dir}:${process.env.PATH ?? ""}`, REPO: "o/r", PR_NUMBER: "7" },
  })
  const lines = (f: string) => (existsSync(join(dir, f)) ? readFileSync(join(dir, f), "utf8").trim().split("\n") : [])
  return { ...r, deleted: lines("deleted"), read: lines("read") }
}

describe("testnet-label take", () => {
  it("removes the label from every other pull request, and leaves this one and plain issues", () => {
    const r = run("take", [{ number: 7, pull_request: {} }, { number: 5, pull_request: {} }, { number: 3, pull_request: {} }, { number: 2 }])
    expect(r.status, r.stderr).toBe(0)
    expect(r.deleted).toEqual(["repos/o/r/issues/5/labels/testnet", "repos/o/r/issues/3/labels/testnet"])
    expect(r.read[0]).toContain("state=all")
  })
  it("does nothing when no other pull request has it", () => {
    const r = run("take", [{ number: 7, pull_request: {} }])
    expect(r.status, r.stderr).toBe(0)
    expect(r.deleted).toEqual([])
  })
  it("fails when GitHub does not answer", () => {
    expect(run("take", [], { fail: true }).status).not.toBe(0)
  })
})

describe("testnet-label check", () => {
  it("says whether the pull request has the label now", () => {
    expect(run("check", { labels: [{ name: "bug" }, { name: "testnet" }] }).stdout).toBe("held=1\n")
    expect(run("check", { labels: [{ name: "deploy-preview" }] }).stdout).toBe("held=\n")
    expect(run("check", { labels: [] }).stdout).toBe("held=\n")
  })
  it("fails instead of guessing when GitHub does not answer", () => {
    const r = run("check", {}, { fail: true })
    expect(r.status).not.toBe(0)
    expect(r.stdout).toBe("")
  })
})
