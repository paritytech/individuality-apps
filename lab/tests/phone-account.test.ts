// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { machineInputs } from '@parity/product-lab/composition';
import { AppAccountSource } from '@parity/product-lab/domain/apps';
import { afterAll, describe, expect, it } from 'vitest';
import { handedAccount, phoneAccount } from '../previewnet-poc/phone-account.ts';
import { repositoryRoot } from '../shared/paths.ts';

// Paseo games 423 and 424 (12 and 13 December 2026): the notified run's play lab opened Jollity seconds before the
// game, the page went straight into the game's room, and "Given Pat is a new actor" read the home for an account for
// 60 s and failed. Where the sign-up lab handed her account over, product-lab must take it declared and not read.

// A well-known development address (Alice), not anybody's account.
const ACCOUNT = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';
const directory = mkdtempSync(join(tmpdir(), 'phone-account-'));
afterAll(() => rmSync(directory, { recursive: true, force: true }));
const file = (name: string, text?: string) => {
  const path = join(directory, name);
  if (text !== undefined) writeFileSync(path, text);
  return path;
};
const source = (handed: string | undefined) => AppAccountSource.parse('dim2', phoneAccount(handed));

describe('the phone lab reads her account from the home', () => {
  it('when no account is handed over, with the permissions screen passed first', () => {
    const read = source(undefined);
    expect(read.readsOn('android')).toBe(true);
    expect(read.describeFirstRunScreen()).not.toBe('');
  });

  it.each([['an empty file', file('empty.txt', '\n')], ['a file that is not there', file('missing.txt')]])('when the hand-over is %s', (_, path) => {
    expect(handedAccount(path)).toBeUndefined();
    expect(source(path).readsOn('android')).toBe(true);
  });
});

it('does not read the home on a phone when the sign-up lab handed her account over', () => {
  const path = file('handed.txt', `${ACCOUNT}\n`);
  expect(handedAccount(path)).toBe(ACCOUNT);
  expect(source(path).readsOn('android')).toBe(false);
});

it('declares the handed account to product-lab in the form it takes, and nothing when none was handed', () => {
  expect(machineInputs({ PRODUCT_LAB_LIVE_ACCOUNTS: `Pat=${ACCOUNT}` }, ['Pat']).liveAccounts).toEqual({ Pat: ACCOUNT });
  expect(machineInputs({ PRODUCT_LAB_LIVE_ACCOUNTS: '' }, ['Pat']).liveAccounts).toBeUndefined();
});

it('runs the notified play lab with the account handed over and declared from the same file', () => {
  const script = readFileSync(resolve(repositoryRoot, 'lab/previewnet-poc/ci/android-phone-bot.sh'), 'utf8').split('\n');
  const at = script.findIndex(line => line.includes('phone-notified-play.feature') && line.includes('run_lab'));
  expect(at).toBeGreaterThan(0);
  expect(script[at]).toContain('PREVIEWNET_POC_ACCOUNT_IN="$account_file"');
  expect(script[at]).toContain('PRODUCT_LAB_LIVE_ACCOUNTS="${handed:+Pat=$handed}"');
  expect(script.slice(Math.max(0, at - 3), at).join('\n')).toMatch(/handed=\$\(tr -d '\[:space:\]' < "\$account_file"\)/);
});
