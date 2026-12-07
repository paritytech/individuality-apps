// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

// Writes evidence.txt next to every product-lab-test.json under a bot run's folder: the report's steps and their
// attachments as plain text (ci/evidence-rules.ts). Run before ci/redact-players.mts, which goes through it as
// through every text file. It never fails a run: a report it cannot read is said and passed over.
//
//   node --import tsx lab/previewnet-poc/ci/write-evidence.mts <folder>
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { evidenceText } from './evidence-rules.ts';

const folder = process.argv[2];
if (!folder) { console.error('usage: write-evidence.mts <folder>'); process.exit(2); }
if (!existsSync(folder)) { console.log(`write-evidence: ${folder} does not exist: nothing to write`); process.exit(0); }
const reports = (function walk(dir: string): string[] {
  return readdirSync(dir).flatMap(name => { const path = join(dir, name); return statSync(path).isDirectory() ? walk(path) : name === 'product-lab-test.json' ? [path] : []; });
})(folder);
for (const report of reports) {
  const out = join(dirname(report), 'evidence.txt');
  try {
    const text = evidenceText(JSON.parse(readFileSync(report, 'utf8')));
    writeFileSync(out, text);
    console.log(`write-evidence: ${out}: ${text.split('\n').length - 1} lines`);
  } catch (error) {
    console.log(`write-evidence: ${report} unreadable, no evidence.txt: ${String(error).slice(0, 200)}`);
  }
}
if (!reports.length) console.log(`write-evidence: no product-lab-test.json under ${folder}`);
