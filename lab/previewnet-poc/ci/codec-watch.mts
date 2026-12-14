// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

// The codecs each of Jollity's WebRTC links agreed on, read from the page during the game ("log codecs", 14 December
// 2026), so that a play step that failed because the emulator could not send video (Paseo game 428) shows which
// codecs the other side offered or answered, instead of leaving it to be inferred from Chrome's lines.
//
//   node --import tsx lab/previewnet-poc/ci/codec-watch.mts <serial> <package> <product> <play time> <out.jsonl>
//   node --import tsx lab/previewnet-poc/ci/codec-watch.mts --devtools <port> <product> <play time> <out.jsonl>
//
// It reads each page of <product> the app has, over the WebView's DevTools, from 90 s before <play time> (Unix seconds)
// to four minutes after it, every 20 s. Runtime.queryObjects finds the page's RTCPeerConnections: the app keeps them to
// itself and is not changed for this. A heap walk is not free, so it reads only around the game, and not in the
// seconds when Jollity times its frames to choose low power mode (the device probe, 20 s before the game). Each read
// is one line of <out.jsonl> (codec-rules.ts, READ_LINKS: codec names, states and counts, no description, no address,
// no player). It ends by itself; killed earlier, what it wrote stays. `--devtools <port>` reads a DevTools port that is
// open already (a desktop Chromium), for trying it without a phone. Exit 0, or 2 when it could not run.
import { execFile } from 'node:child_process';
import { appendFileSync, readFileSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import { codecWatch, describeWatch, READ_LINKS, type CodecSample } from './codec-rules.ts';

const args = process.argv.slice(2);
const direct = args[0] === '--devtools';
// Both forms take two words before the product: the phone (serial, package) or the port.
const [serial, pkg] = direct ? [undefined, undefined] : [args[0], args[1]];
const [product, playText, outFile] = [args[2], args[3], args[4]];
const directPort = direct ? Number(args[1]) : undefined;
if ((!direct && (!serial || !pkg)) || (direct && !Number.isInteger(directPort)) || !product || !/^\d{9,11}$/.test(playText ?? '') || !outFile) {
  console.error('usage: codec-watch.mts <serial> <package> <product> <play time> <out.jsonl>\n       codec-watch.mts --devtools <port> <product> <play time> <out.jsonl>');
  process.exit(2);
}
const playMs = Number(playText) * 1000;
const FROM_MS = playMs - 90_000, UNTIL_MS = playMs + 240_000, EVERY_MS = 20_000;
/** Jollity's device probe times frames for 2.5 s from 20 s before the game (lib/device-probe.ts): no heap walk then. */
const PROBE_FROM_MS = playMs - 26_000, PROBE_UNTIL_MS = playMs - 14_000;

const say = (what: string) => console.log(`[codec-watch ${new Date().toISOString().slice(11, 19)}Z] ${what}`);

function adb(command: string[], timeoutMs = 20_000): Promise<string> {
  return new Promise((resolve, reject) => execFile('adb', ['-s', serial!, ...command], { timeout: timeoutMs, maxBuffer: 16 * 1024 * 1024 },
    (error, stdout) => error ? reject(error) : resolve(stdout)));
}

/** The DevTools port of the app's WebView, forwarded afresh on each read: the app's process changes when it reopens. */
let forwarded: number | undefined;
async function devtoolsPort(): Promise<number | undefined> {
  if (direct) return directPort;
  const pid = (await adb(['shell', `pidof ${pkg}`]).catch(() => '')).trim().split(/\s+/)[0];
  if (!pid) return undefined;
  const sockets = await adb(['shell', 'cat /proc/net/unix']).catch(() => '');
  if (!sockets.includes(`webview_devtools_remote_${pid}`)) return undefined;
  if (forwarded !== undefined) await adb(['forward', '--remove', `tcp:${forwarded}`]).catch(() => undefined);
  forwarded = Number((await adb(['forward', 'tcp:0', `localabstract:webview_devtools_remote_${pid}`])).trim());
  return Number.isInteger(forwarded) && forwarded > 0 ? forwarded : undefined;
}

/** A DevTools session on one page: commands answered in order of their ids. */
function session(socketUrl: string) {
  const socket = new WebSocket(socketUrl);
  const waiting = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void }>();
  let next = 0;
  const opened = new Promise<void>((resolve, reject) => {
    socket.addEventListener('open', () => resolve());
    socket.addEventListener('error', () => reject(Error('the page socket failed')));
  });
  socket.addEventListener('message', event => {
    const message = JSON.parse(String(event.data)) as { id?: number; result?: unknown; error?: { message?: string } };
    const call = message.id === undefined ? undefined : waiting.get(message.id);
    if (!call) return;
    waiting.delete(message.id!);
    if (message.error) call.reject(Error(message.error.message ?? JSON.stringify(message.error))); else call.resolve(message.result);
  });
  socket.addEventListener('close', () => { for (const call of waiting.values()) call.reject(Error('the page socket closed')); waiting.clear(); });
  return {
    async send<T>(method: string, params: Record<string, unknown> = {}, timeoutMs = 10_000): Promise<T> {
      await opened;
      const id = ++next;
      return new Promise<T>((resolve, reject) => {
        const timer = setTimeout(() => { waiting.delete(id); reject(Error(`${method}: no answer in ${timeoutMs / 1000} s`)); }, timeoutMs);
        waiting.set(id, { resolve: value => { clearTimeout(timer); resolve(value as T); }, reject: error => { clearTimeout(timer); reject(error); } });
        socket.send(JSON.stringify({ id, method, params }));
      });
    },
    close() { socket.close(); },
  };
}

type RemoteObject = { objectId?: string; value?: unknown };
const GROUP = 'codec-watch';

/** One read of one page: its links' codecs, and how long the heap walk took. */
async function readPage(socketUrl: string): Promise<Omit<CodecSample, 'at' | 'path'>> {
  const page = session(socketUrl);
  try {
    const prototype = await page.send<{ result: RemoteObject; exceptionDetails?: unknown }>('Runtime.evaluate', { expression: 'RTCPeerConnection.prototype', objectGroup: GROUP });
    if (!prototype.result.objectId) return { error: 'the page has no RTCPeerConnection' };
    const started = performance.now();
    const found = await page.send<{ objects: RemoteObject }>('Runtime.queryObjects', { prototypeObjectId: prototype.result.objectId, objectGroup: GROUP }, 20_000);
    const queryMs = Math.round(performance.now() - started);
    const read = await page.send<{ result: RemoteObject; exceptionDetails?: { text?: string; exception?: { description?: string } } }>('Runtime.callFunctionOn',
      { objectId: found.objects.objectId, functionDeclaration: READ_LINKS, awaitPromise: true, returnByValue: true, objectGroup: GROUP }, 20_000);
    if (read.exceptionDetails) return { queryMs, error: `the read threw: ${(read.exceptionDetails.exception?.description ?? read.exceptionDetails.text ?? '').slice(0, 200)}` };
    return { queryMs, ...(read.result.value as object) };
  } finally {
    await page.send('Runtime.releaseObjectGroup', { objectGroup: GROUP }, 5_000).catch(() => undefined);
    page.close();
  }
}

/** Every page of the product the app has now, each read once. */
async function readAll() {
  const at = new Date().toISOString();
  const port = await devtoolsPort();
  if (port === undefined) { appendFileSync(outFile!, `${JSON.stringify({ at, error: 'no DevTools socket for the app' })}\n`); return; }
  const targets = await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(5_000) })
    .then(answer => answer.json() as Promise<{ type: string; url: string; webSocketDebuggerUrl?: string }[]>, () => []);
  const pages = targets.filter(target => target.type === 'page' && target.webSocketDebuggerUrl && URL.canParse(target.url) && new URL(target.url).hostname === product);
  if (!pages.length) { appendFileSync(outFile!, `${JSON.stringify({ at, error: `no page of ${product}` })}\n`); return; }
  for (const target of pages) {
    const sample: CodecSample = { at, path: new URL(target.url).pathname,
      ...await readPage(target.webSocketDebuggerUrl!).catch(error => ({ error: String((error as Error)?.message ?? error).slice(0, 200) })) };
    appendFileSync(outFile!, `${JSON.stringify(sample)}\n`);
  }
}

let ended = false;
function end(why: string) {
  if (ended) return;
  ended = true;
  let text = ''; try { text = readFileSync(outFile!, 'utf8'); } catch { text = ''; }
  say(`${why}; ${describeWatch(codecWatch(text))}`);
  if (forwarded !== undefined) void adb(['forward', '--remove', `tcp:${forwarded}`]).catch(() => undefined);
}
process.on('SIGTERM', () => { end('stopped'); process.exit(0); });
process.on('SIGINT', () => { end('stopped'); process.exit(0); });

try {
  if (Date.now() < FROM_MS) { say(`reading the page's codecs from ${new Date(FROM_MS).toISOString().slice(11, 19)}Z to ${new Date(UNTIL_MS).toISOString().slice(11, 19)}Z`); await delay(FROM_MS - Date.now()); }
  while (Date.now() < UNTIL_MS) {
    const started = Date.now();
    if (started >= PROBE_FROM_MS && started < PROBE_UNTIL_MS) { await delay(PROBE_UNTIL_MS - started); continue; }
    await readAll().catch(error => appendFileSync(outFile!, `${JSON.stringify({ at: new Date().toISOString(), error: String(error).slice(0, 200) })}\n`));
    const rest = EVERY_MS - (Date.now() - started);
    if (Date.now() + Math.max(rest, 0) >= UNTIL_MS) break;
    if (rest > 0) await delay(rest);
  }
  end('done');
} catch (error) {
  end(`could not go on: ${String(error).slice(0, 200)}`);
  process.exit(2);
}
