// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { runInNewContext } from 'node:vm';
import { afterAll, describe, expect, it } from 'vitest';
import { codecSignals, codecWatch, describeWatch, h264WithoutFallback, playStepFailed, READ_LINKS, type CodecSample, type CodecSignals, type LinkCodecs } from '../previewnet-poc/ci/codec-rules.ts';
import { repositoryRoot } from '../shared/paths.ts';

// Chrome's lines in the Android bots' device logs (device-log-game.txt), Paseo game 428, 14 December 2026.
const DID_NOT_START = '12-14 14:00:05.096 13257 13328 E chromium: [ERROR:rtc_video_encoder.cc(1432)] NotifyErrorStatus is called with code=7, message=Failed to initialize VideoEncodeAccelerator';
const H264_FAILED = '12-14 14:00:05.104 13257 13298 E chromium: [ERROR:video_stream_encoder.cc(2026)] Encoder failed, failing encoder format: Codec name: H264, parameters: { level-asymmetry-allowed=1 packetization-mode=1 profile-level-id=42e01f }';
const SWITCH_TO_VP8 = '12-14 14:00:05.109 13257 13433 W chromium: [WARNING:webrtc_video_engine.cc(1212)] Failed to switch encoder to: Codec name: VP8, parameters: { }. Is default fallback allowed: 1';
const NO_FALLBACK = '12-14 14:00:05.109 13257 13433 W chromium: [WARNING:webrtc_video_engine.cc(1168)] Encoder failed but no fallback codec is available';
const BACKED_UP = '12-14 14:00:06.330 13257 13328 W chromium: [WARNING:generic_decoder.cc(124)] Too many frames backed up in the decoder, dropping frame with timestamp 2327218813';
const OTHER = '12-14 14:00:05.200 13257 13257 V ProductWebChromeClient: Browser: https://dim2.paseo/: [jollity-rtc] round-link stage=channel-open round=1 peer=player-312362f8';

/** A device log with each of Chrome's codec lines as often as a game's log held it. */
function deviceLog(signals: CodecSignals): string {
  const lines = [OTHER];
  for (let i = 0; i < signals.encoderDidNotStart; i++) lines.push(DID_NOT_START);
  for (let i = 0; i < signals.h264Failed; i++) lines.push(H264_FAILED);
  for (let i = 0; i < signals.noFallback; i++) lines.push(SWITCH_TO_VP8, NO_FALLBACK);
  for (let i = 0; i < signals.decoderBackedUp; i++) lines.push(BACKED_UP);
  return `${lines.join('\n')}\n`;
}

// The counts in the two games' Android bots: 427 (11:00 UTC) played, its encoder falling back to VP8; 428 (14:00 UTC)
// had links that agreed on H264 alone.
const GAME_427_NEWEST: CodecSignals = { encoderDidNotStart: 5, h264Failed: 5, noFallback: 0, decoderBackedUp: 2789 };
const GAME_427_NOTIFIED: CodecSignals = { encoderDidNotStart: 3, h264Failed: 4, noFallback: 0, decoderBackedUp: 2073 };
const GAME_428_NEWEST: CodecSignals = { encoderDidNotStart: 20, h264Failed: 7519, noFallback: 7519, decoderBackedUp: 6855 };
const GAME_428_NOTIFIED: CodecSignals = { encoderDidNotStart: 20, h264Failed: 5981, noFallback: 5980, decoderBackedUp: 6374 };

// The play step's lines in the game lab's log (lab-game.log), game 428 and game 427.
const LAB_428 = `::group::Scenario: Pat signs up in Jollity, plays, goes on after the game, and the chain holds what her pages showed (phone-flow.feature:13)
  ✓ Given Pat is a new actor (9.2 s)
  ✓ And Pat registers for the game in DIM2 (47.0 s)
  ✗ And Pat plays the game and votes for the people she sees (26 min 27 s)
      DIM2 reached the post-game screen without any UI tile vote: route /prize-draw after 222.3 s on /game; most tile slots in a read 6; most votable tiles in a read 0
  – Then Pat's report of the game is finalized (skipped)
`;
const LAB_427 = `  ✓ And Pat registers for the game in DIM2 (44.1 s)
  ✓ And Pat plays the game and votes for the people she sees (27 min 2 s)
  ✓ Then Pat's report of the game is finalized (8.1 s)
`;
const LAB_SIGNUP_FAILED = `  ✗ And Pat registers for the game in DIM2 (9 min 0 s)
  – And Pat plays the game and votes for the people she sees (skipped)
`;

describe('codecSignals', () => {
  it('counts each of Chrome\'s codec lines, and nothing else', () => {
    expect(codecSignals(deviceLog(GAME_428_NEWEST))).toEqual(GAME_428_NEWEST);
    expect(codecSignals(deviceLog(GAME_427_NOTIFIED))).toEqual(GAME_427_NOTIFIED);
    expect(codecSignals(`${OTHER}\n${SWITCH_TO_VP8}\n`)).toEqual({ encoderDidNotStart: 0, h264Failed: 0, noFallback: 0, decoderBackedUp: 0 });
    expect(codecSignals('')).toEqual({ encoderDidNotStart: 0, h264Failed: 0, noFallback: 0, decoderBackedUp: 0 });
  });
});

describe('h264WithoutFallback', () => {
  it('names game 428\'s case, with its counts', () => {
    const reason = h264WithoutFallback(GAME_428_NEWEST);
    expect(reason).toMatch(/^the emulator cannot encode H264 and its links agreed on H264 only/);
    expect(reason).toContain('7519 encoder failure(s) with no fallback');
    expect(reason).toContain('did not start 20 time(s)');
    expect(reason).toContain('6855 incoming frame(s) dropped in the decoder');
    expect(reason).toContain('not the network');
    expect(h264WithoutFallback(GAME_428_NOTIFIED)).toContain('5980 encoder failure(s) with no fallback');
  });

  it('does not name it when the encoder fell back to VP8, as in game 427', () => {
    expect(h264WithoutFallback(GAME_427_NEWEST)).toBeUndefined();
    expect(h264WithoutFallback(GAME_427_NOTIFIED)).toBeUndefined();
  });

  it('needs both lines: the encoder that did not start and the fallback with nothing to switch to', () => {
    expect(h264WithoutFallback({ ...GAME_428_NEWEST, encoderDidNotStart: 0 })).toBeUndefined();
    expect(h264WithoutFallback({ ...GAME_428_NEWEST, noFallback: 0 })).toBeUndefined();
    expect(h264WithoutFallback({ encoderDidNotStart: 1, h264Failed: 1, noFallback: 1, decoderBackedUp: 0 })).toBeDefined();
  });
});

describe('playStepFailed', () => {
  it('reads the play step\'s failed line in the game lab\'s log', () => {
    expect(playStepFailed(LAB_428)).toBe(true);
    expect(playStepFailed(LAB_427)).toBe(false);
    expect(playStepFailed(LAB_SIGNUP_FAILED)).toBe(false);
    expect(playStepFailed('')).toBe(false);
  });
});

// ── the codec watch ──────────────────────────────────────────────────────────────────────────────────────────────────

// A description as Chrome writes one, with everything that must not leave the page: addresses in candidates and in
// c= lines, ICE credentials, the certificate's fingerprint, stream and source ids.
const SECRET = { ip: '203.0.113.77', fingerprint: 'AB:CD:EF:01:23:45:67:89', pwd: 'p4ssw0rdOfIce', msid: 'stream-of-player-312362f8' };
function sdp(type: 'offer' | 'answer', ufrag: string, video: string[], port = 9): string {
  const payloads = video.map((_, index) => 96 + index);
  return [
    'v=0', 'o=- 4611731400430051336 2 IN IP4 127.0.0.1', 's=-', 't=0 0', 'a=group:BUNDLE 0 1', `a=msid-semantic: WMS ${SECRET.msid}`,
    `m=audio 9 UDP/TLS/RTP/SAVPF 111`, `c=IN IP4 ${SECRET.ip}`, 'a=rtpmap:111 opus/48000/2', `a=ice-ufrag:${ufrag}`, `a=ice-pwd:${SECRET.pwd}`,
    `a=fingerprint:sha-256 ${SECRET.fingerprint}`, `a=setup:${type === 'offer' ? 'actpass' : 'active'}`, 'a=mid:0', 'a=sendrecv',
    `m=video ${port} UDP/TLS/RTP/SAVPF ${payloads.join(' ')}`, `c=IN IP4 ${SECRET.ip}`,
    `a=candidate:842163049 1 udp 1677729535 ${SECRET.ip} 61233 typ srflx raddr 0.0.0.0 rport 0 generation 0`,
    `a=ice-ufrag:${ufrag}`, `a=ice-pwd:${SECRET.pwd}`, `a=fingerprint:sha-256 ${SECRET.fingerprint}`, 'a=mid:1', 'a=sendrecv',
    `a=msid:${SECRET.msid} track-1`,
    ...video.flatMap((codec, index) => [`a=rtpmap:${payloads[index]} ${codec}/90000`, ...(codec === 'H264' ? [`a=fmtp:${payloads[index]} profile-level-id=42e01f`] : [])]),
    `a=ssrc:1234567 cname:${SECRET.msid}`, '',
  ].join('\r\n');
}
/** An RTCPeerConnection as READ_LINKS sees it: its descriptions, its video transceiver, its stats. */
function connection(options: { state?: string; we: 'offer' | 'answer'; local: string[]; remote: string[]; sending: string[]; encoded: number; outCodec: string | null; ufrags: [string, string] }) {
  const mime = (codecs: string[]) => codecs.map(codec => ({ mimeType: `video/${codec}`, clockRate: 90000 }));
  const theirs = options.we === 'offer' ? 'answer' : 'offer';
  const stats = new Map<string, Record<string, unknown>>([
    ['OT1', { id: 'OT1', type: 'outbound-rtp', kind: 'video', codecId: options.outCodec ? 'C1' : undefined, framesEncoded: options.encoded, qualityLimitationReason: options.encoded ? 'none' : 'bandwidth', encoderImplementation: 'MediaCodec' }],
    ['IT1', { id: 'IT1', type: 'inbound-rtp', kind: 'video', codecId: 'C2', framesDecoded: 0, decoderImplementation: 'MediaCodec' }],
    ['IA1', { id: 'IA1', type: 'inbound-rtp', kind: 'audio', codecId: 'C3' }],
    ['C1', { id: 'C1', type: 'codec', mimeType: `video/${options.outCodec}` }],
    ['C2', { id: 'C2', type: 'codec', mimeType: 'video/H264' }],
    ['C3', { id: 'C3', type: 'codec', mimeType: 'audio/opus' }],
    ['CP', { id: 'CP', type: 'local-candidate', address: SECRET.ip }],
  ]);
  return {
    connectionState: options.state ?? 'connected', signalingState: options.state === 'closed' ? 'closed' : 'stable',
    currentLocalDescription: { type: options.we, sdp: sdp(options.we, options.ufrags[0], options.local) },
    currentRemoteDescription: { type: theirs, sdp: sdp(theirs, options.ufrags[1], options.remote) },
    getTransceivers: () => [
      { receiver: { track: { kind: 'audio' }, getParameters: () => ({ codecs: [{ mimeType: 'audio/opus' }] }) }, sender: { getParameters: () => ({ codecs: [{ mimeType: 'audio/opus' }] }) } },
      { receiver: { track: { kind: 'video' }, getParameters: () => ({ codecs: mime(options.local) }) }, sender: { getParameters: () => ({ codecs: mime(options.sending) }) } },
    ],
    getStats: async () => stats,
  };
}
/** READ_LINKS run as the page runs it: as source, with `this` the connections queryObjects found. */
async function readLinks(connections: unknown[], canSend = ['VP8', 'rtx', 'H264', 'AV1', 'VP9', 'red', 'ulpfec']) {
  const page = { crypto: globalThis.crypto, TextEncoder, setTimeout, RTCRtpSender: { getCapabilities: () => ({ codecs: canSend.map(codec => ({ mimeType: `video/${codec}` })) }) } } as Record<string, unknown>;
  page.self = page;
  const read = runInNewContext(`(${READ_LINKS})`, page) as (this: unknown[]) => Promise<{ capabilities: string[]; closed: number; links: LinkCodecs[] }>;
  // Through JSON, as returnByValue brings it.
  return JSON.parse(JSON.stringify(await read.call(connections))) as { capabilities: string[]; closed: number; links: LinkCodecs[] };
}
const ALL = ['H264', 'rtx', 'VP8', 'AV1', 'VP9', 'red', 'ulpfec'];
/** Game 428's case: we offered everything, the other side answered H264 alone, and our encoder never started. */
const H264_ONLY_LINK = { we: 'offer' as const, local: ALL, remote: ['H264', 'rtx', 'red', 'ulpfec'], sending: ['H264', 'rtx', 'red', 'ulpfec'], encoded: 0, outCodec: null };
/** Game 427's: the answer kept VP8, and the encoder went on in VP8. */
const WITH_VP8_LINK = { we: 'offer' as const, local: ALL, remote: ['H264', 'rtx', 'VP8', 'red', 'ulpfec'], sending: ['H264', 'rtx', 'VP8', 'red', 'ulpfec'], encoded: 880, outCodec: 'VP8' };

describe('READ_LINKS, the read on the page', () => {
  it('gives each link\'s video codecs per description, per direction and as encoded, by codec name alone', async () => {
    const read = await readLinks([
      connection({ ...H264_ONLY_LINK, ufrags: ['aaaa', 'bbbb'] }),
      connection({ ...WITH_VP8_LINK, ufrags: ['cccc', 'dddd'] }),
      connection({ ...WITH_VP8_LINK, state: 'closed', ufrags: ['eeee', 'ffff'] }),
    ]);
    expect(read.capabilities).toEqual(['VP8', 'rtx', 'H264', 'AV1', 'VP9', 'red', 'ulpfec']);
    expect(read.closed).toBe(1);
    expect(read.links).toHaveLength(2);
    const [h264Only, withVp8] = read.links;
    expect(h264Only).toMatchObject({ connection: 'connected', signaling: 'stable', we: 'offer',
      localVideo: [{ codecs: ALL, rejected: false, direction: 'sendrecv' }], remoteVideo: [{ codecs: ['H264', 'rtx', 'red', 'ulpfec'], rejected: false }],
      sending: [['H264', 'rtx', 'red', 'ulpfec']], receiving: [ALL],
      out: [{ codec: null, framesEncoded: 0, encoder: 'MediaCodec', limitation: 'bandwidth' }], in: [{ codec: 'H264', framesDecoded: 0, decoder: 'MediaCodec' }] });
    expect(withVp8!.out).toEqual([{ codec: 'VP8', framesEncoded: 880, encoder: 'MediaCodec', limitation: 'none' }]);
  });

  it('names a link by a short hash that stays the same from one read to the next, and differs between links', async () => {
    const first = await readLinks([connection({ ...H264_ONLY_LINK, ufrags: ['aaaa', 'bbbb'] }), connection({ ...WITH_VP8_LINK, ufrags: ['cccc', 'dddd'] })]);
    const again = await readLinks([connection({ ...H264_ONLY_LINK, ufrags: ['aaaa', 'bbbb'] })]);
    expect(first.links[0]!.id).toMatch(/^[0-9a-f]{8}$/);
    expect(again.links[0]!.id).toBe(first.links[0]!.id);
    expect(first.links[1]!.id).not.toBe(first.links[0]!.id);
  });

  it('lets no address, ICE credential, fingerprint, stream id or description leave the page', async () => {
    const text = JSON.stringify(await readLinks([connection({ ...H264_ONLY_LINK, ufrags: ['aaaa', 'bbbb'] })]));
    for (const secret of [...Object.values(SECRET), 'aaaa', 'bbbb', 'candidate', 'a=', 'IN IP4', '127.0.0.1', 'profile-level-id', 'opus'])
      expect(text, secret).not.toContain(secret);
  });

  it('marks a rejected video section, and reads a connection that has no description yet', async () => {
    const rejected = connection({ ...WITH_VP8_LINK, ufrags: ['aaaa', 'bbbb'] });
    rejected.currentRemoteDescription.sdp = sdp('answer', 'bbbb', ['VP8'], 0);
    const fresh = { ...connection({ ...WITH_VP8_LINK, ufrags: ['cccc', 'dddd'] }), currentLocalDescription: null, currentRemoteDescription: null, localDescription: null, remoteDescription: null };
    const read = await readLinks([rejected, fresh]);
    expect(read.links[0]!.remoteVideo).toEqual([{ codecs: ['VP8'], rejected: true, direction: 'sendrecv' }]);
    expect(read.links[1]).toMatchObject({ id: null, we: null, localVideo: null, remoteVideo: null });
  });

  it('keeps reading the other links when one cannot be read, and the summary passes over it', async () => {
    const broken = { ...connection({ ...WITH_VP8_LINK, ufrags: ['aaaa', 'bbbb'] }), getTransceivers: () => { throw Error('InvalidStateError'); } };
    const read = await readLinks([broken, connection({ ...H264_ONLY_LINK, ufrags: ['cccc', 'dddd'] })]);
    expect(read.links[0]).toEqual({ id: null, connection: 'connected', error: 'InvalidStateError' });
    expect(read.links[1]!.remoteVideo).toEqual([{ codecs: ['H264', 'rtx', 'red', 'ulpfec'], rejected: false, direction: 'sendrecv' }]);
    expect(codecWatch(`${JSON.stringify({ at: 'x', ...read })}\n`)).toMatchObject({ links: 1, remoteH264Only: 1 });
  });
});

/** codecs-game.jsonl as the watch writes it: one read of the page per line. */
async function watchFile(reads: { at: string; links: Parameters<typeof connection>[0][] }[], extra: string[] = []): Promise<string> {
  const lines: string[] = [];
  for (const { at, links } of reads) {
    const read = await readLinks(links.map(link => connection(link)));
    lines.push(JSON.stringify({ at, path: '/game', queryMs: 140, ...read } satisfies CodecSample));
  }
  return [...lines, ...extra].join('\n') + '\n';
}
const links = (count: number, link: typeof H264_ONLY_LINK | typeof WITH_VP8_LINK) =>
  Array.from({ length: count }, (_, index) => ({ ...link, ufrags: [`l${index}`, `r${index}`] as [string, string] }));

describe('codecWatch, the watch summed up', () => {
  it('shows game 428\'s case: answers to our offer that kept H264 alone, and nothing encoded', async () => {
    const watch = codecWatch(await watchFile([
      { at: '2026-12-14T13:58:50.000Z', links: links(5, H264_ONLY_LINK) },
      // The same five links read again, and round 2's five: each link is counted once.
      { at: '2026-12-14T14:01:40.000Z', links: [...links(5, H264_ONLY_LINK), ...links(10, H264_ONLY_LINK).slice(5)] },
    ], ['{"at":"2026-12-14T14:02:00.000Z","error":"no page of dim2.paseo"}', 'not json']));
    expect(watch).toMatchObject({ reads: 3, unreadable: 2, links: 10, remoteH264Only: 10, answersH264Only: 10, remoteWithVp8: 0, sendingH264Only: 10,
      encodedNothing: 10, slowestQueryMs: 140, first: '2026-12-14T13:58:50.000Z', last: '2026-12-14T14:02:00.000Z' });
    expect(watch.capabilities).toContain('H264');
    expect(describeWatch(watch)).toContain('the other side listed H264 as its only video codec on 10 (10 of them answers to our offer)');
  });

  it('sees no H264-only link in game 427\'s case, where the answers kept VP8', async () => {
    const watch = codecWatch(await watchFile([{ at: '2026-12-14T10:59:50.000Z', links: links(4, WITH_VP8_LINK) }]));
    expect(watch).toMatchObject({ links: 4, remoteH264Only: 0, answersH264Only: 0, remoteWithVp8: 4, sendingH264Only: 0, encodedNothing: 0 });
  });

  it('counts a link at its last read: a link that was renegotiated to keep VP8 is not H264-only', async () => {
    const watch = codecWatch(await watchFile([
      { at: '2026-12-14T14:00:00.000Z', links: [{ ...H264_ONLY_LINK, ufrags: ['x', 'y'] }] },
      { at: '2026-12-14T14:00:20.000Z', links: [{ ...WITH_VP8_LINK, ufrags: ['x', 'y'] }] },
    ]));
    expect(watch).toMatchObject({ links: 1, remoteH264Only: 0, remoteWithVp8: 1 });
  });

  it('reads an empty or missing watch as nothing seen', () => {
    expect(codecWatch('')).toMatchObject({ reads: 0, links: 0 });
    expect(describeWatch(codecWatch(''))).toBe('the codec watch read nothing');
  });
});

describe('h264WithoutFallback, with the codec watch', () => {
  it('says it is shown when the watch saw answers with H264 alone', async () => {
    const watch = codecWatch(await watchFile([{ at: '2026-12-14T14:01:40.000Z', links: [...links(8, H264_ONLY_LINK), ...links(10, WITH_VP8_LINK).slice(8)] }]));
    const reason = h264WithoutFallback(GAME_428_NEWEST, watch);
    expect(reason).toMatch(/^the emulator cannot encode H264 and its links agreed on H264 only, so its video had no fallback codec\. Shown by the codec watch: /);
    expect(reason).toContain('on 8 of 10 link(s) the other side\'s description listed H264 as its only video codec (8 of them answers to our offer)');
    expect(reason).toContain('7519 encoder failure(s) with no fallback');
    expect(reason).not.toContain('inferred');
  });

  it('does not claim it when the watch read the links and none kept H264 alone', async () => {
    const watch = codecWatch(await watchFile([{ at: '2026-12-14T14:01:40.000Z', links: links(5, WITH_VP8_LINK) }]));
    const reason = h264WithoutFallback(GAME_428_NEWEST, watch);
    expect(reason).toMatch(/^the emulator's H264 encoder failed with no fallback, but the codec watch saw no link whose other side listed H264 alone \(5 link\(s\), VP8 listed on 5\)/);
    expect(reason).not.toContain('agreed on H264 only, so');
  });

  it('says it is inferred without a watch, or when the watch saw no link', () => {
    expect(h264WithoutFallback(GAME_428_NEWEST)).toContain('is inferred from the "no fallback" line: there was no codec watch');
    expect(h264WithoutFallback(GAME_428_NEWEST, codecWatch('{"at":"x","error":"no DevTools socket for the app"}\n'))).toContain('is inferred from the "no fallback" line: the codec watch saw no link');
  });

  it('is still not the case when the encoder fell back, whatever the watch saw', async () => {
    const watch = codecWatch(await watchFile([{ at: '2026-12-14T14:01:40.000Z', links: links(3, H264_ONLY_LINK) }]));
    expect(h264WithoutFallback(GAME_427_NEWEST, watch)).toBeUndefined();
  });
});

describe('codec-check.mts, as the Android bot runs it', () => {
  const dir = mkdtempSync(join(tmpdir(), 'codec-check-'));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  const check = (signals: CodecSignals, lab: string, watch?: string) => {
    const device = join(dir, 'device-log-game.txt'), labLog = join(dir, 'lab-game.log'), codecs = join(dir, 'codecs-game.jsonl');
    writeFileSync(device, deviceLog(signals));
    writeFileSync(labLog, lab);
    rmSync(codecs, { force: true });
    if (watch !== undefined) writeFileSync(codecs, watch);
    return execFileSync('node', ['--import', 'tsx', 'lab/previewnet-poc/ci/codec-check.mts', device, labLog, codecs], { cwd: repositoryRoot, encoding: 'utf8' }).trim();
  };

  it('puts an error on the job for game 428\'s case', () => {
    expect(check(GAME_428_NOTIFIED, LAB_428)).toMatch(/^::error title=Play step: the emulator could not send video::the emulator cannot encode H264 .*5980 encoder failure\(s\)/);
  });

  it('names what the codec watch showed in that error', async () => {
    const watch = await watchFile([{ at: '2026-12-14T14:01:40.000Z', links: links(6, H264_ONLY_LINK) }]);
    expect(check(GAME_428_NOTIFIED, LAB_428, watch)).toMatch(/^::error title=Play step: the emulator could not send video::.*Shown by the codec watch: on 6 of 6 link\(s\)/);
  });

  it('only says what it counted when the codec lines are not that case', () => {
    expect(check(GAME_427_NEWEST, LAB_428)).toMatch(/^the play step failed; Chrome's codec lines: .*"noFallback":0.* \(not the case of game 428\)$/);
  });

  it('says nothing when the play step did not fail', () => {
    expect(check(GAME_428_NEWEST, LAB_427)).toBe('');
    expect(check(GAME_428_NEWEST, LAB_SIGNUP_FAILED)).toBe('');
  });

  it('runs after a failed game lab of the Android bot, on the logs the run keeps', () => {
    const script = readFileSync(resolve(repositoryRoot, 'lab/previewnet-poc/ci/android-phone-bot.sh'), 'utf8');
    const kept = script.indexOf('      keep_game_log\n'), checked = script.indexOf('codec-check.mts "$out/device-log-game.txt" "$out/lab-game.log"');
    expect(kept).toBeGreaterThan(0);
    expect(checked).toBeGreaterThan(kept);
    expect(script.slice(checked - 200, checked)).toContain('(( status == 0 )) || node --import tsx lab/previewnet-poc/ci/');
    expect(script.slice(checked, checked + 120)).toContain('"$out/codecs-game.jsonl"');
  });

  it('watches the codecs from the device log\'s start through every game lab, and stops it with the device log', () => {
    const script = readFileSync(resolve(repositoryRoot, 'lab/previewnet-poc/ci/android-phone-bot.sh'), 'utf8');
    const logcat = script.indexOf('logcat -v threadtime > "$device_log" 2>/dev/null & logcat_pid=$!');
    const started = script.indexOf('codec-watch.mts "$serial" "$package" dim2.paseo "$play_time" "$out/codecs-game.jsonl"');
    const labs = ['run_lab signup lab/previewnet-poc/phone-sign-up.feature', 'run_lab game lab/previewnet-poc/phone-notified-play.feature', 'run_lab game "${features[@]}"'].map(lab => script.indexOf(lab));
    const stopped = script.indexOf('kill "$codec_watch_pid" 2>/dev/null || true; wait "$codec_watch_pid" 2>/dev/null || true');
    expect(logcat).toBeGreaterThan(0);
    expect(started).toBeGreaterThan(logcat);
    for (const lab of labs) { expect(lab).toBeGreaterThan(started); expect(stopped).toBeGreaterThan(lab); }
    // In the background, its output to its own file: it never sets the run's status.
    expect(script.slice(started, started + 200)).toMatch(/> "\$out\/codec-watch\.log" 2>&1 & codec_watch_pid=\$!/);
    expect(stopped).toBeGreaterThan(script.indexOf('kill "$logcat_pid" 2>/dev/null || true'));
  });
});
