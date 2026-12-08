// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import { describe, expect, it } from 'vitest';
import { keepingDebugLog } from '../previewnet-poc/debug-sheet.ts';

const page = { evaluate: async () => undefined } as never;

/** What happened, in order: the body's own page work, the sheet's read, and what was attached. */
function recorder(read: () => Promise<string[]> = async () => ['17:04:01 info [chest] waiting for the book']) {
  const events: string[] = [], attached: unknown[] = [];
  return {
    events, attached,
    attach: (evidence: unknown) => { events.push('attach'); attached.push(evidence); },
    read: async () => { events.push('read'); return read(); },
  };
}

describe('keepingDebugLog', () => {
  it("attaches Jollity's log after a passing step, and the step's value is the body's", async () => {
    const r = recorder();
    const value = await keepingDebugLog(r.attach, page, async () => { r.events.push('body'); return 'book shut'; }, r.read);
    expect(value).toBe('book shut');
    expect(r.events).toEqual(['body', 'read', 'attach']);
    expect(r.attached).toEqual([{ debugLog: { when: 'the end of the step', entries: 1, lines: ['17:04:01 info [chest] waiting for the book'] } }]);
  });

  it('attaches it after a failing step too, and the failure is still the step\'s', async () => {
    const r = recorder();
    const failing = keepingDebugLog(r.attach, page, async () => { r.events.push('body'); throw Error("Pat's collectables never came"); }, r.read);
    await expect(failing).rejects.toThrow("Pat's collectables never came");
    expect(r.events).toEqual(['body', 'read', 'attach']);
    expect(r.attached).toHaveLength(1);
  });

  it('never puts an unreadable log in place of the step\'s own error', async () => {
    const r = recorder(async () => { throw Error('the sheet threw'); });
    await expect(keepingDebugLog(r.attach, page, async () => { throw Error('the hold did nothing'); }, r.read)).rejects.toThrow('the hold did nothing');
    expect(r.attached).toHaveLength(0);
  });

  it('lets a passing step pass when the attachment itself fails', async () => {
    const r = recorder();
    const attach = () => { throw Error('the report is closed'); };
    await expect(keepingDebugLog(attach, page, async () => 'passed', r.read)).resolves.toBe('passed');
  });

  it('control: without the helper, a failing body attaches nothing', async () => {
    const r = recorder();
    await expect((async () => { r.events.push('body'); throw Error('x'); })()).rejects.toThrow('x');
    expect(r.events).toEqual(['body']);
    expect(r.attached).toHaveLength(0);
  });
});
