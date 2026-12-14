// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { codecSignals, h264WithoutFallback, playStepFailed, type CodecSignals } from '../previewnet-poc/ci/codec-rules.ts';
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

describe('codec-check.mts, as the Android bot runs it', () => {
  const dir = mkdtempSync(join(tmpdir(), 'codec-check-'));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  const check = (signals: CodecSignals, lab: string) => {
    const device = join(dir, 'device-log-game.txt'), labLog = join(dir, 'lab-game.log');
    writeFileSync(device, deviceLog(signals));
    writeFileSync(labLog, lab);
    return execFileSync('node', ['--import', 'tsx', 'lab/previewnet-poc/ci/codec-check.mts', device, labLog], { cwd: repositoryRoot, encoding: 'utf8' }).trim();
  };

  it('puts an error on the job for game 428\'s case', () => {
    expect(check(GAME_428_NOTIFIED, LAB_428)).toMatch(/^::error title=Play step: the emulator could not send video::the emulator cannot encode H264 .*5980 encoder failure\(s\)/);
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
  });
});
