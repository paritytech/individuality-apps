// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import assert from 'node:assert/strict';
import { step } from '@parity/product-lab/steps';
import { scenario } from '../../../../lab/shared/session.ts';
import { decodeExtrinsics, registrationOf } from '../../../../scripts/game-chain-report.mts';

step('one Register tap keeps Ada registered in two tabs and after a reload', async ({ lab }) => {
  const state = scenario();
  const account = state.actor().game.address;
  const { access } = state.people;
  const first = state.network.localPage(state.apps.humanity);
  const firstUrl = first.url();
  const register = first.getByRole('button', { name: 'Register', exact: true });
  const confirmed = { name: 'Registered, open the game', exact: true };
  const before = await access.finalizedHead();
  const metadata = await access.client.getMetadata(before.hash);
  const runtime = (hash: string) => access.client._request<{ specVersion: number }>('state_getRuntimeVersion', [hash]);
  const version = (await runtime(before.hash)).specVersion;
  const index = state.chain.current?.index;
  assert.ok(index !== undefined, 'expected the scheduled game');
  let signRequests = 0;
  const observe = ({ text, url }: { text: string; url: string }) => {
    if (new URL(url).origin === new URL(firstUrl).origin && text.includes('signing weekly registration')) signRequests++;
  };
  state.network.consoleProbes.add(observe);
  const second = await first.context().newPage();
  try {
    await register.click({ timeout: 120_000 });
    await second.goto(firstUrl);
    await Promise.all([first, second].map(page => page.getByRole('button', confirmed).waitFor({ timeout: 120_000 })));
    await first.reload();
    await first.getByRole('button', confirmed).waitFor({ timeout: 120_000 });
    assert.equal(await first.evaluate(() => performance.getEntriesByType('navigation').map(entry => (entry as PerformanceNavigationTiming).type)[0]), 'reload');
    // The pinned copy can have a different Game layout from the app's generated descriptors.
    // Use the lab's finalized reader, which decodes using this fork's runtime metadata.
    const readGame = async () => {
      const { at, value } = await state.chain.read('Game', 'Game');
      if (value == null) return { at, game: null };
      assert.ok(typeof value === 'object' && 'index' in value && Number.isInteger(value.index));
      assert.ok('state' in value && value.state && typeof value.state === 'object' && 'type' in value.state);
      return { at, game: { index: value.index, phase: value.state.type } };
    };
    const { game } = await readGame();
    assert.equal(game?.index, index);
    assert.equal(game?.phase, 'Registration', 'reload must finish inside the registration window');
    // Keep both tabs open until closure so delayed duplicate attempts are counted.
    const end = await state.chain.until('registration window to close', async () => {
      const { at, game: row } = await readGame();
      return row?.index !== index || row.phase !== 'Registration' ? at : undefined;
    }, 600_000);
    assert.equal((await runtime(end.hash)).specVersion, version, 'runtime changed during the test');
    const calls = [];
    for (let height = before.number + 1; height <= end.number; height++) {
      const hash = await access.client._request<string>('chain_getBlockHash', [height]);
      const block = await access.client._request<{ block: { extrinsics: string[] } } | null>('chain_getBlock', [hash]);
      assert.ok(block, 'missing finalized block ' + height);
      // The SCALE decoder reads the whole backing buffer, including pooled Buffer offsets.
      const body = block.block.extrinsics.map(hex => Uint8Array.from(Buffer.from(hex.slice(2), 'hex')));
      const decoded = await decodeExtrinsics(body, metadata);
      for (const ext of decoded) {
        // This decoder predates unsigned v5 inherents. An unsigned bare call
        // cannot be a player signature. Every signed/general extrinsic must decode.
        if (!ext.call && ext.error === 'extrinsic version byte 0x5') continue;
        assert.ok(ext.call, 'could not decode extrinsic at ' + height + ':' + ext.index + ': ' + ext.error);
        if (registrationOf([ext], account)) calls.push({ height, index: ext.index });
      }
    }
    assert.equal(signRequests, 1, 'pre-sign log count across both tabs');
    assert.equal(calls.length, 1, 'finalized player sign-ups in the observed window');
    await lab.attach({ game: index, signRequests, calls, from: before.number + 1, through: end.number });
  } finally {
    state.network.consoleProbes.delete(observe);
    await second.close();
  }
}, { timeoutMs: 900_000 });
