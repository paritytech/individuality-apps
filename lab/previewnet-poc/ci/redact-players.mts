// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

// Replaces every other player's account in a bot run's files before they are uploaded: this repository is public and
// a bot plays among real people, whose accounts its evidence names (the tiles of its group, its co-players' votes).
// The bot's own people stay readable: they are found where the lab names them (`"name":"Pat","account":"5…"`), and
// KEEP_ACCOUNTS adds more. An account becomes `player-<8 hex of its SHA-256>`, the same in every file, so a run's files
// still agree with each other. Network addresses become `ip-…` (the machine's own stay). Text inside a report's base64
// attachments is decoded, redacted and encoded again.
//
//   node --import tsx lab/previewnet-poc/ci/redact-players.mts <folder>
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import { type PhraseCheck, keptAccounts, phraseStretches, redactText } from './redact-rules.ts';

const folder = process.argv[2];
if (!folder) { console.error('usage: redact-players.mts <folder>'); process.exit(2); }
// A job that ended before its bot wrote anything has nothing to upload either.
if (!existsSync(folder)) { console.log(`redact-players: ${folder} does not exist: nothing to redact`); process.exit(0); }
const TEXT = new Set(['.json', '.log', '.txt', '.xml', '.html', '.md', '.csv', '']);
const files = (function walk(dir: string): string[] {
  return readdirSync(dir).flatMap(name => { const path = join(dir, name); return statSync(path).isDirectory() ? walk(path) : TEXT.has(extname(name)) ? [path] : []; });
})(folder);
const texts = new Map(files.map(path => [path, readFileSync(path, 'utf8')]));
const keep = keptAccounts([...texts.values()], (process.env.KEEP_ACCOUNTS ?? '').split(',').map(account => account.trim()).filter(Boolean));
const alias = (account: string) => `player-${createHash('sha256').update(account).digest('hex').slice(0, 8)}`;
let replaced = 0, masked = 0;
for (const [path, text] of texts) {
  const result = redactText(text, keep, alias);
  if (result.count || result.addresses) { writeFileSync(path, result.text); replaced += result.count; masked += result.addresses; }
}
console.log(`redact-players: ${files.length} files, ${replaced} account(s) of other players replaced, ${masked} network address(es) masked; kept the bot's own: ${[...keep].map(account => `${account.slice(0, 8)}…`).join(', ') || 'none found'}`);

// Her recovery phrase reached no file (redact-rules.ts, phraseStretches): when one holds it, this step fails, and the
// workflow uploads nothing from a run whose redaction did not succeed. The onboarding leaves the check on the runner.
const checkPath = process.env.PREVIEWNET_POC_PHRASE_CHECK ?? (process.env.RUNNER_TEMP ? join(process.env.RUNNER_TEMP, 'onboard-phrase-check.json') : '');
if (checkPath && existsSync(checkPath)) {
  const check = JSON.parse(readFileSync(checkPath, 'utf8')) as PhraseCheck;
  const holding = files.map(path => [path, phraseStretches(readFileSync(path, 'utf8'), check)] as const).filter(([, found]) => found > 0);
  if (holding.length) {
    for (const [path, found] of holding) console.log(`::error file=${path}::${found} stretch(es) of her recovery phrase's words in ${path}: nothing of this run is uploaded`);
    process.exit(1);
  }
  console.log(`redact-players: her recovery phrase is in none of the ${files.length} files`);
}
