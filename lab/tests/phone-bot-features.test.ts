// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import { readFileSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { repositoryRoot } from '../shared/paths.ts';

// product-lab runs a feature file only when its lab lists it ("Feature … is not one of the lab's feature files").
// A phone bot names its features on the command line, so a feature added to a script but not to its lab fails only
// when that leg runs (Paseo game 416, 10 December 2026: the notified run's play lab, reached only after the page the
// game's reminder brought up had lost its host, refused phone-notified-play.feature).
const SCRIPTS = ['lab/previewnet-poc/ci/android-phone-bot.sh', 'lab/previewnet-poc/ci/ios-phone-bot.sh'];
const FEATURE = /lab\/previewnet-poc\/([\w-]+\.feature)/g;

function labFeatures(config: string): string[] {
  const source = readFileSync(resolve(repositoryRoot, config), 'utf8');
  const list = /features:\s*\[([^\]]*)\]/.exec(source);
  if (!list) throw Error(`${config} lists no features`);
  return [...list[1]!.matchAll(/'\.\/([\w-]+\.feature)'/g)].map(match => match[1]!);
}

/** Each feature file a script runs, with the lab it runs under: the line's LAB_CONFIG, else the script's own config. */
function scriptFeatures(script: string): { feature: string; config: string; line: number }[] {
  const lines = readFileSync(resolve(repositoryRoot, script), 'utf8').split('\n');
  const own = lines.map(line => /^\s*config=(\S+)/.exec(line)?.[1]).find(Boolean);
  if (!own) throw Error(`${script} sets no config`);
  return lines.flatMap((text, index) => {
    const config = /LAB_CONFIG=(\S+)/.exec(text)?.[1] ?? own;
    return [...text.matchAll(FEATURE)].map(match => ({ feature: match[1]!, config, line: index + 1 }));
  });
}

describe.each(SCRIPTS)('%s', script => {
  const runs = scriptFeatures(script);

  it('names feature files', () => {
    expect(runs.length).toBeGreaterThan(0);
  });

  it.each(runs.map(run => [`${run.feature} (line ${run.line})`, run] as const))('runs %s under a lab that lists it', (_, run) => {
    expect(labFeatures(run.config), `${basename(run.config)} must list ./${run.feature}`).toContain(run.feature);
  });
});

it('reads the notified play lab under the phone lab, where game 416 found it missing', () => {
  expect(scriptFeatures(SCRIPTS[0]!)).toContainEqual(expect.objectContaining({ feature: 'phone-notified-play.feature', config: 'lab/previewnet-poc/lab.paseo-phone.config.ts' }));
});
