// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import { describe, expect, it } from 'vitest';
import { evidenceText } from '../previewnet-poc/ci/evidence-rules.ts';

const b64 = (text: string) => Buffer.from(text, 'utf8').toString('base64');
// The shape of a bot's report: Cucumber's JSON formatter, as product-lab writes it (game 407's Scarcity lab).
const report = [{
  name: 'After her game, a person on a phone finds her book\'s pieces in Scarcity',
  elements: [{
    name: 'Pat opens Scarcity after her game',
    before: [{ keyword: 'Before', result: { status: 'passed', duration: 1e6 } }],
    steps: [
      { keyword: 'Then ', name: "Pat's Scarcity lists the pieces her book held", result: { status: 'failed', duration: 17e6, error_message: 'LabFailure: 1 of the 3 items\n    at fail (lab-failure.js:15:11)' },
        embeddings: [
          { mime_type: 'application/json', data: b64(JSON.stringify({ scarcity: { book: ['Plumber', 'Scientist'], listed: 3 } })) },
          { mime_type: 'text/plain', data: b64('14:02:37.404 [chest] Scarcity picks refused\nsecond line') },
          { mime_type: 'image/png', data: b64('x'.repeat(3000)) },
        ] },
    ],
  }],
}];

describe("a bot report's evidence as text", () => {
  const text = evidenceText(report);

  it('decodes a JSON attachment so a grep finds what the step attached', () => {
    expect(text).toContain('Scientist');
    expect(text).toContain('listed: 3');
    // control: the base64 form, which a grep of product-lab-test.json sees, holds no such word
    expect(JSON.stringify(report)).not.toContain('Scientist');
  });

  it('keeps a text attachment whole, every line', () => {
    expect(text).toContain('[chest] Scarcity picks refused');
    expect(text).toContain('second line');
  });

  it('names a picture and never decodes it', () => {
    expect(text).toMatch(/-- image\/png, \d+ KB, not shown/);
    expect(text).not.toContain('x'.repeat(50));
  });

  it('gives each step its status, duration and error, hooks included', () => {
    expect(text).toContain("### STEP Then Pat's Scarcity lists the pieces her book held [failed, 0 s]");
    expect(text).toContain('### STEP Before (hook) [passed, 0 s]');
    expect(text).toContain('ERROR: LabFailure: 1 of the 3 items\n      at fail');
  });

  it('says so for a file that is not a Cucumber report, and does not throw', () => {
    expect(evidenceText({ not: 'a report' })).toMatch(/not a Cucumber JSON report/);
  });
});
