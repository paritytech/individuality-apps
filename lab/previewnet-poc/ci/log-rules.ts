// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

// What of a device's or a driver's log a bot run keeps (keep-log.mts), pure so that it is tested apart. A run keeps its
// logs whole, with two things taken out (8 Dec 2026): chat text, here, line by line, and network addresses, which the
// redaction step masks in every file it uploads (redact-rules.ts). Usernames may stay.

/**
 * A line that may carry a chat message's text. The Android app writes these (game 385: a "rendererId" line held one;
 * "content=" and "MessageSaved" are its message lines); the others are the words such lines use on any host.
 */
export const CHAT_LINE = /rendererId=|content=|MessageSaved|chat\s*message|message\s*text|messageText|messageBody|\bchat\b.*\b(text|body)\b/i;

/** A line cut to this many characters: a whole response or page source is not a log line. */
export const LINE_CHARS = 600;

/** The log without its chat lines, its lines cut to length, and at most its last `maxLines`: what was kept of what. */
export function keepLog(text: string, maxLines: number): { text: string; total: number; chat: number; kept: number } {
  const lines = text.split('\n');
  if (lines.at(-1) === '') lines.pop();
  const clean = lines.filter(line => !CHAT_LINE.test(line)).map(line => line.length > LINE_CHARS ? `${line.slice(0, LINE_CHARS)}…` : line);
  const kept = clean.slice(-maxLines);
  return { text: kept.length ? `${kept.join('\n')}\n` : '', total: lines.length, chat: lines.length - clean.length, kept: kept.length };
}

/**
 * How many lines each process and subsystem wrote, from a log in `log stream --style compact`'s shape
 * (`2026-12-08 11:56:13.792 Df launchd[1:2b0f560] [com.apple.x:y] text`), most first: a log's shape without its words.
 */
export function linesBySource(text: string): Array<{ source: string; lines: number }> {
  const counts = new Map<string, number>();
  for (const line of text.split('\n')) {
    const found = /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d\.\d+\s+\S+\s+([^\s[]+)\[[^\]]*\](?:\s+\[([^\]:]+)(?::[^\]]*)?\])?/.exec(line);
    if (!found) continue;
    const source = found[2] ? `${found[1]} ${found[2]}` : found[1]!;
    counts.set(source, (counts.get(source) ?? 0) + 1);
  }
  return [...counts].map(([source, lines]) => ({ source, lines })).sort((a, b) => b.lines - a.lines || a.source.localeCompare(b.source));
}
