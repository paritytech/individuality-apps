// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import { describe, expect, it } from 'vitest';
import { CHAT_LINE, keepLog, LINE_CHARS, linesBySource } from '../previewnet-poc/ci/log-rules.ts';
import { redactText } from '../previewnet-poc/ci/redact-rules.ts';

describe("what a bot run keeps of a log", () => {
  it("leaves out chat lines (the Android app's, game 385) and keeps the rest whole", () => {
    const log = [
      '12-08 10:25:36.123  4321  4400 I ChainHealth: best 4134538',
      '12-08 10:25:37.001  4321  4400 D MessageRepo: MessageSaved id=7 content=see you at 11',
      '12-08 10:25:37.002  4321  4400 D Renderer: rendererId=3 text=hi',
      '12-08 10:25:38.000  4321  4400 I truapi.core: getUserId answered jolciiwnhut.01',
      '2026-12-08 11:56:13.792 Df PolkadotApp[1:2b] [io.parity:chat] chat message text: dinner?',
    ].join('\n') + '\n';
    const kept = keepLog(log, 100);
    expect(kept).toMatchObject({ total: 5, chat: 3, kept: 2 });
    expect(kept.text).toBe('12-08 10:25:36.123  4321  4400 I ChainHealth: best 4134538\n12-08 10:25:38.000  4321  4400 I truapi.core: getUserId answered jolciiwnhut.01\n');
  });

  it('keeps the last lines when there are too many, and cuts a line that is a whole page source', () => {
    const kept = keepLog(`first\nsecond\n${'x'.repeat(LINE_CHARS + 50)}\n`, 2);
    expect(kept).toMatchObject({ total: 3, chat: 0, kept: 2 });
    expect(kept.text.split('\n')[0]).toBe('second');
    expect(kept.text.split('\n')[1]).toHaveLength(LINE_CHARS + 1);
  });

  it('control: an ordinary line about the chat tab or a message count is no chat line', () => {
    for (const line of ['[onboard] screen: Chats', 'the app is on its tabs', '[statement] 3 messages pending', 'Any collectables you earned this game will be in the chat'])
      expect(CHAT_LINE.test(line), line).toBe(false);
  });

  it("counts a simulator log's lines by process and subsystem, and nothing of their words", () => {
    const log = [
      'Timestamp               Ty Process[PID:TID]',
      '2026-12-08 11:56:13.792 Df PolkadotApp[812:2b0f] [io.parity.host:truapi] getUserId answered',
      '2026-12-08 11:56:13.800 E  PolkadotApp[812:2b0f] [io.parity.host:truapi] failed',
      '2026-12-08 11:56:14.001 I  com.apple.WebKit.WebContent[900:3c] [com.apple.WebKit:Loading] loaded',
      '2026-12-08 11:56:14.002 Df PolkadotApp[812:2b0f] no subsystem here',
    ].join('\n');
    expect(linesBySource(log)).toEqual([
      { source: 'PolkadotApp io.parity.host', lines: 2 },
      { source: 'com.apple.WebKit.WebContent com.apple.WebKit', lines: 1 },
      { source: 'PolkadotApp', lines: 1 },
    ]);
  });
});

describe('network addresses in what is uploaded', () => {
  const none = new Set<string>(), alias = (account: string) => `player-${account.slice(1, 9)}`;

  it('masks IPv4 and IPv6 addresses, and keeps the machine\'s own readable', () => {
    const result = redactText('turn:203.0.113.7:3478 from 10.0.2.15, local 127.0.0.1:4723 and 0.0.0.0; v6 2001:db8::8a2e:370:7334 fe80:0:0:0:200:f8ff:fe21:67cf ::1', none, alias);
    expect(result.text).toBe('turn:ip-…:3478 from ip-…, local 127.0.0.1:4723 and 0.0.0.0; v6 ip-… ip-… ::1');
    expect(result).toMatchObject({ count: 0, addresses: 4 });
  });

  it('masks them inside a base64 attachment, which stays base64', () => {
    const b64 = Buffer.from('[rtc] candidate udp 198.51.100.23 54321 typ srflx').toString('base64');
    const result = redactText(`{"data":"${b64}"}`, none, alias);
    expect(result.addresses).toBe(1);
    const out = JSON.parse(result.text) as { data: string };
    expect(Buffer.from(out.data, 'base64').toString('utf8')).toBe('[rtc] candidate udp ip-… 54321 typ srflx');
  });

  it('control: clocks, versions, block numbers, durations and a fingerprint are no addresses', () => {
    const text = [
      '12-08 10:25:36.123', '17:02:39.304', '2026-12-08T10:25:36.000Z', 'Chrome/142.0.7444.175', 'appium@4.0.0', 'xcuitest 13.1.1',
      'block 4103381', 'duration 1591.234567', 'took 1.2.3', 'sha-256 AB:CD:EF:01:23:45:67:89:AB:CD:EF:01:23:45:67:89', 'std::string',
    ].join(' | ');
    const result = redactText(text, none, alias);
    expect(result.text).toBe(text);
    expect(result.addresses).toBe(0);
  });
});
