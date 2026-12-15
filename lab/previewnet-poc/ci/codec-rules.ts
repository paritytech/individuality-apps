// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

// Why an Android bot sent no video, read from Chrome's WebRTC lines in the game's device log (codec-check.mts), pure so
// that it is tested apart.
//
// Paseo game 428 (14 December 2026): both Android bots failed the play step with "reached the post-game screen without
// any UI tile vote"; the page said "You're connected, but no video is coming through" and, before the game, "Switch to
// mobile data". The network was not the cause. The emulator's WebView offers H264 but cannot encode it (its encoder
// does not start: "Failed to initialize VideoEncodeAccelerator"), and Jollity puts H264 first in its offer with VP8
// after it (videoCodecPreferences, apps/jollity-app/lib/webrtc/mesh.ts). In game 427, three hours before, the encoder
// failed a few times and fell back to VP8, and the bots played. In 428 the links agreed on H264 alone, so the fallback
// had nothing to switch to ("Encoder failed but no fallback codec is available", some 6000 to 7500 times a bot), and no
// frame was ever encoded. A phone with an H264 encoder (the iOS simulator in the same game) was not touched by it.

/** How often each of Chrome's codec lines came in a device log. */
export interface CodecSignals {
  /** The H264 encoder did not start: "Failed to initialize VideoEncodeAccelerator". */
  encoderDidNotStart: number;
  /** "Encoder failed, failing encoder format: Codec name: H264". */
  h264Failed: number;
  /** "Encoder failed but no fallback codec is available": a link whose only codec was the one that failed. */
  noFallback: number;
  /** "Too many frames backed up in the decoder": frames that came in and were dropped before they were decoded. */
  decoderBackedUp: number;
}

const SIGNALS: Readonly<Record<keyof CodecSignals, string>> = {
  encoderDidNotStart: 'Failed to initialize VideoEncodeAccelerator',
  h264Failed: 'failing encoder format: Codec name: H264',
  noFallback: 'Encoder failed but no fallback codec is available',
  decoderBackedUp: 'Too many frames backed up in the decoder',
};

/** The counts of each codec line in a device log. */
export function codecSignals(log: string): CodecSignals {
  const counts: CodecSignals = { encoderDidNotStart: 0, h264Failed: 0, noFallback: 0, decoderBackedUp: 0 };
  const keys = Object.keys(SIGNALS) as Array<keyof CodecSignals>;
  for (const line of log.split('\n')) {
    for (const key of keys) if (line.includes(SIGNALS[key])) counts[key]++;
  }
  return counts;
}

/** Did the game lab's play step fail? Its line in the lab's log: "  ✗ And Pat plays the game and votes for …". */
export function playStepFailed(labLog: string): boolean {
  return /^\s*✗ .*\bplays the game\b/m.test(labLog);
}

/**
 * The red's reason when the emulator could not send video because it cannot encode H264 and its links agreed on H264
 * alone, or undefined when the log does not show that: both lines must be there, the encoder that did not start and
 * the fallback that had nothing to switch to. An encoder that did not start and then fell back (game 427) is not it.
 */
export function h264WithoutFallback(signals: CodecSignals): string | undefined {
  if (signals.encoderDidNotStart === 0 || signals.noFallback === 0) return undefined;
  return `the emulator cannot encode H264 and its links agreed on H264 only, so its video had no fallback codec: ` +
    `${signals.noFallback} encoder failure(s) with no fallback ("Encoder failed but no fallback codec is available"; ` +
    `the H264 encoder did not start ${signals.encoderDidNotStart} time(s)), and ${signals.decoderBackedUp} incoming ` +
    `frame(s) dropped in the decoder. On those links she sent no video: a codec failure on the emulator, not the ` +
    `network (Paseo game 428)`;
}
