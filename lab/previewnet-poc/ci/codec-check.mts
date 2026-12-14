// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

// After a failed game lab on Android: did the play step fail because the emulator could not send video, its H264
// encoder not starting on links that agreed on H264 alone (codec-rules.ts)? Then it names that case in the job, next to
// the step's own error; the step's result and the strict rule for a vote stay as they are. Where the codec watch read
// the links (codec-watch.mts), the red says what it saw: that the other side listed H264 alone, or that it did not.
// Reads only.
//
//   node --import tsx lab/previewnet-poc/ci/codec-check.mts <device-log-game.txt> <lab-game.log> [<codecs-game.jsonl>]
import { existsSync, readFileSync } from 'node:fs';
import { codecSignals, codecWatch, h264WithoutFallback, playStepFailed } from './codec-rules.ts';

const [deviceLog = '', labLog = '', watchFile = ''] = process.argv.slice(2);
const read = (file: string) => { try { return readFileSync(file, 'utf8'); } catch { return ''; } };

if (playStepFailed(read(labLog))) {
  const signals = codecSignals(read(deviceLog));
  const watch = watchFile && existsSync(watchFile) ? codecWatch(read(watchFile)) : undefined;
  const reason = h264WithoutFallback(signals, watch);
  console.log(reason
    ? `::error title=Play step: the emulator could not send video::${reason}`
    : `the play step failed; Chrome's codec lines: ${JSON.stringify(signals)} (not the case of game 428)${watch ? `; codec watch: ${JSON.stringify(watch)}` : ''}`);
}
