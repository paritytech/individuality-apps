// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

// The redaction's rules (redact-players.mts), pure so that they are tested apart.

import { createHash } from 'node:crypto';

/** An SS58 account of Paseo's and Previewnet's chains (generic prefix 42): `5` and 47 base58 characters. */
const ACCOUNT = /(?<![1-9A-HJ-NP-Za-km-z])5[1-9A-HJ-NP-Za-km-z]{47}(?![1-9A-HJ-NP-Za-km-z])/g;
/** Where the lab names its own people: `"name":"Pat","account":"5…"`, also with escaped quotes inside JSON strings. */
const OWN = /\\?"name\\?":\\?"[^"\\]{1,40}\\?",\\?"account\\?":\\?"(5[1-9A-HJ-NP-Za-km-z]{47})\\?"/g;
/** A whole string that is one account. */
const ALONE = /^5[1-9A-HJ-NP-Za-km-z]{47}$/;
/** A base64 string long enough to hold text worth reading (a report's attachments). */
const BASE64 = /"([A-Za-z0-9+/]{40,}={0,2})"/g;

const decode = (value: string): string | null => {
  try {
    const text = Buffer.from(value, 'base64').toString('utf8');
    // Text only: a picture or other bytes decode to replacement characters and are left as they are.
    return text.includes('�') || Buffer.from(text, 'utf8').toString('base64').replace(/=+$/, '') !== value.replace(/=+$/, '') ? null : text;
  } catch { return null; }
};

/**
 * The check that her recovery phrase reached none of a run's files (onboard-android.mts reads it off the app's screen,
 * nightly of 9 Dec 2026 on). The onboarding leaves on the runner, outside the uploaded folder, the words' SHA-256 under
 * a salt of the run's; this finds a stretch of any text, base64 attachments included, where four or more of her words
 * stand within twelve words of each other: the phrase's screens printed, whole or in part. Her words are common English
 * ones, so a single word or two in a long log are not counted.
 */
export type PhraseCheck = { salt: string; hashes: string[] };
export const phraseHash = (salt: string, word: string) => createHash('sha256').update(`${salt}:${word.toLowerCase()}`).digest('hex');
const PHRASE_WINDOW = 12, PHRASE_WORDS = 4;

export function phraseStretches(text: string, check: PhraseCheck): number {
  const hashes = new Set(check.hashes);
  const count = (plain: string) => {
    const tokens = plain.match(/[A-Za-z]+/g) ?? [];
    const own = tokens.map(token => token.length >= 3 && token.length <= 8 && hashes.has(phraseHash(check.salt, token)) ? token.toLowerCase() : '');
    let stretches = 0;
    for (let start = 0; start < own.length; start++) {
      if (!own[start]) continue;
      if (new Set(own.slice(start, start + PHRASE_WINDOW).filter(Boolean)).size >= PHRASE_WORDS) { stretches++; start += PHRASE_WINDOW - 1; }
    }
    return stretches;
  };
  let found = count(text);
  for (const match of text.matchAll(BASE64)) { const decoded = decode(match[1]!); if (decoded) found += count(decoded); }
  return found;
}

/** The accounts of the bot's own people in a run's texts, base64 attachments included, and those given. */
export function keptAccounts(texts: readonly string[], given: readonly string[] = []): Set<string> {
  const keep = new Set(given);
  const scan = (text: string) => { for (const match of text.matchAll(OWN)) keep.add(match[1]!); };
  for (const text of texts) {
    scan(text);
    for (const match of text.matchAll(BASE64)) { const decoded = decode(match[1]!); if (decoded) scan(decoded); }
  }
  return keep;
}

/**
 * The start of an account that a page view or a log line cut short (`…,5CFpXVfzxxuu"` in game 388's evidence): `5`
 * and 9 to 46 base58 characters, one of them a letter, so that a plain number is not one.
 */
const CUT = /(?<![1-9A-HJ-NP-Za-km-z])5(?=[1-9A-HJ-NP-Za-km-z]*[A-HJ-NP-Za-km-z])[1-9A-HJ-NP-Za-km-z]{9,46}(?![1-9A-HJ-NP-Za-km-z])/g;

/**
 * A network address (8 Dec 2026: a run's logs are kept whole, without chat text and network addresses). IPv4 with each
 * part at most 255, so that a version like 142.0.7444.0 is not one; the machine's own (127.x, 0.0.0.0) stays readable.
 */
const OCTET = '(?:25[0-5]|2[0-4]\\d|1\\d\\d|[1-9]?\\d)';
const IPV4 = new RegExp(`(?<![\\w.])(?:${OCTET}\\.){3}${OCTET}(?!\\w|\\.\\d)`, 'g');
const OWN_MACHINE = /^(127\.|0\.0\.0\.0$)/;
/**
 * IPv6, and the like of it (a MAC address): hex groups and colons, with a `::` or at least five colons, so that a clock
 * (17:02:39.304) is not one; `::1` is the machine's own. A longer run of hex pairs (a DTLS fingerprint) is not matched.
 */
const IPV6 = /(?<![\w:.])(?:[0-9a-f]{0,4}:){2,7}[0-9a-f]{0,4}(?![\w:])/gi;
const isIpv6 = (value: string) => value !== '::1' && /[0-9a-f]/i.test(value) && (value.includes('::') || value.split(':').length > 5);

/**
 * The text with every account not kept replaced by its alias, and every cut-short one by `player-…`, every network
 * address by `ip-…`, inside base64 attachments too, and how many of each were. Base64 is only ever decoded and encoded
 * again whole: the plain pass skips it, so that a run of letters inside it is never taken for an account.
 */
export function redactText(text: string, keep: ReadonlySet<string>, alias: (account: string) => string): { text: string; count: number; addresses: number } {
  let count = 0, addresses = 0;
  const kept = [...keep];
  const plain = (value: string) => value
    .replace(ACCOUNT, account => keep.has(account) ? account : (count++, alias(account)))
    .replace(CUT, start => kept.some(account => account.startsWith(start)) ? start : (count++, 'player-…'))
    .replace(IPV4, address => OWN_MACHINE.test(address) ? address : (addresses++, 'ip-…'))
    .replace(IPV6, address => isIpv6(address) ? (addresses++, 'ip-…') : address);
  let out = '', from = 0;
  for (const match of text.matchAll(BASE64)) {
    out += plain(text.slice(from, match.index));
    // An account alone in a JSON string (`"peers": ["5Fy9…"]`) has base64's letters too: it is an account first.
    if (ALONE.test(match[1]!)) { out += plain(match[0]); from = match.index + match[0].length; continue; }
    const decoded = decode(match[1]!), before = count + addresses;
    const redacted = decoded === null ? null : plain(decoded);
    out += redacted === null || count + addresses === before ? match[0] : `"${Buffer.from(redacted, 'utf8').toString('base64')}"`;
    from = match.index + match[0].length;
  }
  return { text: out + plain(text.slice(from)), count, addresses };
}
