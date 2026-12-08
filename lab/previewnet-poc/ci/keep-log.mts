// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

// Keeps a log of a bot run for its upload, without its chat lines (log-rules.ts); network addresses are masked later,
// by the redaction step, in every file. Never fails the run: a log that cannot be kept says so in its place.
//
//   node --import tsx lab/previewnet-poc/ci/keep-log.mts <raw log> <kept file> <title> [<max lines>]
//   node --import tsx lab/previewnet-poc/ci/keep-log.mts --counts <raw log> <kept file> <title>
//       only how many lines each process and subsystem wrote: a log whose chat lines have not been seen yet
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { keepLog, linesBySource } from './log-rules.ts';

const counts = process.argv[2] === '--counts';
const [raw, kept, title, max] = process.argv.slice(counts ? 3 : 2);
if (!raw || !kept || !title) { console.error('usage: keep-log.mts [--counts] <raw log> <kept file> <title> [<max lines>]'); process.exit(0); }
try {
  const text = existsSync(raw) ? readFileSync(raw, 'utf8') : '';
  if (counts) {
    const sources = linesBySource(text), total = sources.reduce((sum, one) => sum + one.lines, 0);
    writeFileSync(kept, `${title}: ${total} lines; only their count by process and subsystem leaves the runner\n${sources.map(one => `${String(one.lines).padStart(8)}  ${one.source}`).join('\n')}\n`);
    console.log(`keep-log: ${kept}: the counts of ${total} lines from ${sources.length} sources`);
  } else {
    const result = keepLog(text, Number(max) || 100_000);
    writeFileSync(kept, `${title}: ${result.kept} of ${result.total} lines kept (${result.chat} chat line(s) left out${result.total - result.chat > result.kept ? `, the first ${result.total - result.chat - result.kept} cut` : ''})\n${result.text}`);
    console.log(`keep-log: ${kept}: ${result.kept} of ${result.total} lines, ${result.chat} chat line(s) left out`);
  }
} catch (error) {
  try { writeFileSync(kept, `${title}: not kept (${String(error).slice(0, 200)})\n`); } catch { /* nothing to keep it in */ }
  console.log(`keep-log: ${raw} not kept: ${String(error).slice(0, 200)}`);
}
