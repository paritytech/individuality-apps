// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

// A product-lab report as text a person can read and grep. product-lab-test.json is Cucumber's JSON report, which
// keeps every attachment a step made (lab.attach) as base64; product-lab decodes them only into report.html, which
// the bot scripts delete because it embeds pictures. So the uploaded report could not be searched for a word a step
// attached (7 Dec 2026: an app log line taken for "not captured" was in the JSON all along, base64).

type Embedding = { data?: string; mime_type?: string; mimeType?: string };
type Step = { keyword?: string; name?: string; result?: { status?: string; duration?: number; error_message?: string }; embeddings?: Embedding[] };
type Scenario = { name?: string; before?: Step[]; steps?: Step[]; after?: Step[] };
type Feature = { name?: string; elements?: Scenario[] };

/** A value pretty-printed: an object a key per line, an array of strings an item per line. */
function pretty(value: unknown, pad: string): string {
  if (Array.isArray(value) && value.every(item => typeof item === 'string'))
    return value.length ? `[\n${value.map(item => `${pad}  ${item}`).join('\n')}\n${pad}]` : '[]';
  if (Array.isArray(value)) return value.length ? `[\n${value.map(item => `${pad}  ${pretty(item, `${pad}  `)}`).join(',\n')}\n${pad}]` : '[]';
  if (value && typeof value === 'object') {
    const keys = Object.keys(value);
    return keys.length ? `{\n${keys.map(key => `${pad}  ${key}: ${pretty((value as Record<string, unknown>)[key], `${pad}  `)}`).join('\n')}\n${pad}}` : '{}';
  }
  return JSON.stringify(value) ?? String(value);
}

/** Each feature, scenario and step with its status, duration and error, then each attachment decoded: JSON
 *  pretty-printed, text as text, a picture or film named only. Nothing is cut. */
export function evidenceText(report: unknown): string {
  if (!Array.isArray(report)) return 'not a Cucumber JSON report (no feature list)\n';
  const lines: string[] = [];
  for (const feature of report as Feature[]) {
    lines.push(`# FEATURE ${feature.name ?? ''}`);
    for (const scenario of feature.elements ?? []) {
      lines.push(`## SCENARIO ${scenario.name ?? ''}`);
      for (const step of [...(scenario.before ?? []), ...(scenario.steps ?? []), ...(scenario.after ?? [])]) {
        const result = step.result ?? {};
        const took = typeof result.duration === 'number' ? `, ${Math.round(result.duration / 1e9)} s` : '';
        lines.push(`### STEP ${`${(step.keyword ?? '').trim()} ${step.name ?? '(hook)'}`.trim()} [${result.status ?? '?'}${took}]`);
        if (result.error_message) lines.push(`  ERROR: ${result.error_message.split('\n').join('\n  ')}`);
        for (const embedding of step.embeddings ?? []) {
          const mime = embedding.mime_type ?? embedding.mimeType ?? '?', data = embedding.data ?? '';
          if (/^(image|video)\//.test(mime)) { lines.push(`  -- ${mime}, ${Math.round(data.length * 3 / 4 / 1024)} KB, not shown`); continue; }
          const text = Buffer.from(data, 'base64').toString('utf8');
          lines.push(`  -- attachment ${mime}`);
          if (mime.includes('json')) {
            try { lines.push(`    ${pretty(JSON.parse(text), '    ')}`); continue; } catch { /* not JSON after all: as text */ }
          }
          lines.push(`    ${text.split('\n').join('\n    ')}`);
        }
      }
    }
  }
  return `${lines.join('\n')}\n`;
}
