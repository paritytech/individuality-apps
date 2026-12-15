// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

// After a failed game lab on Android: did the play step fail because the emulator could not send video, its H264
// encoder not starting on links that agreed on H264 alone (codec-rules.ts)? Then it names that case in the job, next to
// the step's own error; the step's result and the strict rule for a vote stay as they are. Reads only.
//
//   node --import tsx lab/previewnet-poc/ci/codec-check.mts <device-log-game.txt> <lab-game.log>
import { readFileSync } from 'node:fs';
import { codecSignals, h264WithoutFallback, playStepFailed } from './codec-rules.ts';

const [deviceLog = '', labLog = ''] = process.argv.slice(2);
const read = (file: string) => { try { return readFileSync(file, 'utf8'); } catch { return ''; } };

if (playStepFailed(read(labLog))) {
  const signals = codecSignals(read(deviceLog));
  const reason = h264WithoutFallback(signals);
  console.log(reason
    ? `::error title=Play step: the emulator could not send video::${reason}`
    : `the play step failed; Chrome's codec lines: ${JSON.stringify(signals)} (not the case of game 428)`);
}
