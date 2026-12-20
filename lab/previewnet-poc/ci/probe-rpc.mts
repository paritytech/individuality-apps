// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

// After a lab whose environment did not start because a chain endpoint did not answer: the same three JSON-RPC calls
// product-lab makes before it attaches (chain_getBlockHash, state_getRuntimeVersion, rpc_methods, at once, over
// HTTPS), made here with this runner's own fetch, each with its time, its HTTP status or its error and that error's
// cause. It tells the next reader whether the endpoint refused this runner or only the lab. Reads only, exits 0.
//
//   node --import tsx lab/previewnet-poc/ci/probe-rpc.mts <ws or http endpoint>

const endpoint = process.argv[2];
if (!endpoint) { console.error('usage: probe-rpc.mts <endpoint>'); process.exit(2); }
const url = endpoint.replace(/^ws(s?):/, 'http$1:');
const methods: [string, unknown[]][] = [['chain_getBlockHash', [0]], ['state_getRuntimeVersion', []], ['rpc_methods', []]];

let id = 1;
async function call(method: string, params: unknown[]): Promise<string> {
  const started = Date.now();
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      redirect: 'error',
      body: JSON.stringify({ jsonrpc: '2.0', id: id++, method, params }),
      signal: AbortSignal.timeout(10_000),
    });
    const text = await response.text();
    return `HTTP ${response.status} in ${Date.now() - started} ms, ${text.length} characters`;
  } catch (error) {
    const cause = (error as { cause?: { code?: string; message?: string } }).cause;
    const why = cause ? ` (cause: ${cause.code ?? ''} ${cause.message ?? ''})` : '';
    return `failed in ${Date.now() - started} ms: ${error instanceof Error ? error.message : String(error)}${why}`;
  }
}

console.log(`probe-rpc ${new Date().toISOString()} ${url}, node ${process.version}`);
const results = await Promise.all(methods.map(([method, params]) => call(method, params)));
methods.forEach(([method], index) => console.log(`  ${method}: ${results[index]}`));
