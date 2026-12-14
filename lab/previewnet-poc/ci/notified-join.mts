// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

// The notified scenario's middle (android-phone-bot.sh notified): a person who signed up puts her phone away and
// comes back when it calls her. On the home screen, the phone asleep (unplugged, screen off, deep Doze), until the
// game's reminder shows; a person's three seconds later she wakes the phone and taps it; then Jollity's own page says
// when she is in the game. Green: in the game 30 s before the start or earlier (notified-rules.ts, Reinhard's line).
//
//   node --import tsx lab/previewnet-poc/ci/notified-join.mts <serial> <package> <product> <play time> <out.json>
//
// <product> is the published name Jollity's page has (dim2.paseo), <play time> Unix seconds. Exit 0 green, 1 red,
// 2 when it could not run. NOTIFIED_DOZE=off leaves the phone awake (the plain home screen). It reads nothing of the
// person's but what Jollity's page says about its own state: no account, no other player, no picture.
//
// Outside product-lab on purpose: the app may replace Jollity's page while the phone sleeps (Previewnet, 9 December
// 2026: a page started at 15:52 while the phone was in Doze), and product-lab's page follows one page only.
import { execFile } from 'node:child_process';
import { appendFileSync, writeFileSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import { gameCall, gameReminder, heldAlarms, inTheGame, judgeJoin, shadeLine, shownNotices, watchEnds, type JoinFacts, type PageState, type ShownNotice } from './notified-rules.ts';

const [serial, pkg, product, playText, outFile] = process.argv.slice(2);
if (!serial || !pkg || !product || !/^\d{9,11}$/.test(playText ?? '') || !outFile) {
  console.error('usage: notified-join.mts <serial> <package> <product> <play time> <out.json>');
  process.exit(2);
}
const playMs = Number(playText) * 1000;
/** A person's pause between the phone lighting up and her tap. */
const TAP_AFTER_MS = 3_000;
/** How long a call to the game may take to show. How long the page may take to bring her in is watchEnds's. */
const NOTICE_UNTIL_MS = playMs + 60_000;
const doze = process.env.NOTIFIED_DOZE !== 'off';

const timeline: { at: string; what: string }[] = [];
const say = (what: string) => { const at = new Date().toISOString(); timeline.push({ at, what }); console.log(`[notified ${at.slice(11, 19)}Z] ${what}`); };

function adb(args: string[], timeoutMs = 30_000): Promise<string> {
  return new Promise((resolve, reject) => execFile('adb', ['-s', serial!, ...args], { timeout: timeoutMs, maxBuffer: 64 * 1024 * 1024 },
    (error, stdout) => error ? reject(error) : resolve(stdout)));
}
const shell = (command: string, timeoutMs?: number) => adb(['shell', command], timeoutMs);

// ── the page, over the WebView's DevTools ────────────────────────────────────────────────────────────────────────────

/** What Jollity's page says about itself: its route, its home's test hooks, its game stage, the no-host gate. */
const PAGE_STATE = `JSON.stringify((() => {
  const home = document.querySelector('[data-testid=home]');
  return {
    path: location.pathname,
    home: home ? { state: home.getAttribute('data-state'), registered: home.getAttribute('data-registered'), source: home.getAttribute('data-source') } : null,
    stage: document.querySelector('[data-stage]')?.getAttribute('data-stage') ?? null,
    hostOnly: Array.from(document.querySelectorAll('h1')).some(h => /Open Jollity in the Polkadot app/.test(h.textContent || '')),
    visible: document.visibilityState === 'visible',
    openedWith: (performance.getEntriesByType('navigation')[0] || {}).name || null,
    loadedAt: new Date(performance.timeOrigin).toISOString(),
  };
})())`;
type SeenPage = PageState & { visible: boolean; openedWith: string | null; loadedAt: string };

let port: number | undefined;
async function devtoolsPort(): Promise<number | undefined> {
  const pid = (await shell(`pidof ${pkg}`).catch(() => '')).trim().split(/\s+/)[0];
  if (!pid) return undefined;
  const sockets = await shell('cat /proc/net/unix').catch(() => '');
  if (!sockets.includes(`webview_devtools_remote_${pid}`)) return undefined;
  if (port !== undefined) await adb(['forward', '--remove', `tcp:${port}`]).catch(() => undefined);
  port = Number((await adb(['forward', 'tcp:0', `localabstract:webview_devtools_remote_${pid}`])).trim());
  return Number.isInteger(port) && port > 0 ? port : undefined;
}

function evaluate(socketUrl: string, expression: string): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(socketUrl), timer = setTimeout(() => { socket.close(); reject(Error('no answer in 5 s')); }, 5_000);
    socket.addEventListener('open', () => socket.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression, returnByValue: true } })));
    socket.addEventListener('message', event => {
      const message = JSON.parse(String(event.data)) as { id?: number; result?: { result?: { value?: unknown } }; error?: unknown };
      if (message.id !== 1) return;
      clearTimeout(timer); socket.close();
      if (message.error) reject(Error(JSON.stringify(message.error))); else resolve(message.result?.result?.value);
    });
    socket.addEventListener('error', () => { clearTimeout(timer); reject(Error('the page socket failed')); });
  });
}

/** Jollity's pages the app has now, the one in front first. */
async function jollityPages(): Promise<SeenPage[]> {
  const at = await devtoolsPort();
  if (at === undefined) return [];
  const targets = await fetch(`http://127.0.0.1:${at}/json/list`, { signal: AbortSignal.timeout(5_000) }).then(answer => answer.json() as Promise<{ type: string; url: string; webSocketDebuggerUrl?: string }[]>, () => []);
  const pages: SeenPage[] = [];
  for (const target of targets) {
    if (target.type !== 'page' || !target.webSocketDebuggerUrl || !URL.canParse(target.url) || new URL(target.url).hostname !== product) continue;
    const value = await evaluate(target.webSocketDebuggerUrl, PAGE_STATE).catch(() => undefined);
    if (typeof value === 'string') pages.push(JSON.parse(value) as SeenPage);
  }
  return pages.sort((a, b) => Number(b.visible) - Number(a.visible));
}

// ── the screen, with uiautomator ─────────────────────────────────────────────────────────────────────────────────────

type ScreenNode = { text: string; desc: string; x: number; y: number; clickable: boolean };
async function screen(): Promise<ScreenNode[]> {
  await shell('uiautomator dump /sdcard/notified-ui.xml', 30_000).catch(() => undefined);
  const xml = await shell('cat /sdcard/notified-ui.xml').catch(() => '');
  return (xml.match(/<node [^>]*>/g) ?? []).flatMap(node => {
    const bounds = /bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/.exec(node);
    if (!bounds) return [];
    const unescape = (text: string) => text.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>');
    return [{ text: unescape(/ text="([^"]*)"/.exec(node)?.[1] ?? ''), desc: unescape(/content-desc="([^"]*)"/.exec(node)?.[1] ?? ''),
      x: Math.round((Number(bounds[1]) + Number(bounds[3])) / 2), y: Math.round((Number(bounds[2]) + Number(bounds[4])) / 2), clickable: / clickable="true"/.test(node) }];
  });
}
const tap = (node: ScreenNode) => shell(`input tap ${node.x} ${node.y}`);
const front = async () => /topResumedActivity=\S+ \S+ (\S+?)\//.exec(await shell('dumpsys activity activities').catch(() => ''))?.[1] ?? 'unknown';

// ── the run ──────────────────────────────────────────────────────────────────────────────────────────────────────────

const facts: JoinFacts = { playMs };
const seen: { firstPage?: SeenPage; inGamePage?: SeenPage; landing?: string; chatJoin?: string; doze?: string; notices: ShownNotice[] } = { notices: [] };
let exitCode = 2;
async function wake() {
  if (!doze) return;
  await shell('dumpsys deviceidle unforce').catch(() => undefined);
  await shell('dumpsys battery reset').catch(() => undefined);
}
try {
  facts.reminder = gameReminder(heldAlarms(await shell('dumpsys alarm', 60_000), pkg), playMs);
  say(facts.reminder
    ? `the app holds the game's alarm for ${new Date(facts.reminder.dueMs).toISOString().slice(11, 19)}Z, ${facts.reminder.windowMs === 0 ? `exact (${facts.reminder.exactReason ?? 'no reason given'})` : `inexact: up to ${Math.round(facts.reminder.windowMs / 1000)} s late`}`
    : 'the app holds no game alarm for this game');
  await shell('input keyevent KEYCODE_HOME');
  if (doze) {
    await shell('dumpsys battery unplug');
    await shell('input keyevent KEYCODE_SLEEP');
    await delay(2_000);
    await shell('dumpsys deviceidle force-idle');
    seen.doze = `deep ${(await shell('dumpsys deviceidle get deep').catch(() => '?')).trim()}, light ${(await shell('dumpsys deviceidle get light').catch(() => '?')).trim()}`;
    say(`on the home screen, the phone asleep: ${seen.doze}`);
  } else say('on the home screen, the phone awake');

  let call: ShownNotice | undefined;
  while (!call && Date.now() < NOTICE_UNTIL_MS) {
    const shown = shownNotices(await shell('dumpsys notification --noredact', 30_000).catch(() => ''), pkg);
    for (const notice of shown) if (!seen.notices.some(known => known.title === notice.title && known.whenMs === notice.whenMs)) {
      seen.notices.push(notice);
      say(`notice: ${notice.channel} "${notice.title}"${notice.whenMs ? `, posted ${new Date(notice.whenMs).toISOString().slice(11, 19)}Z` : ''}`);
    }
    call = gameCall(shown);
    if (!call) await delay(1_000);
  }
  if (call) {
    facts.shownMs = Date.now(); facts.notice = call;
    if (doze) say(`still asleep when it showed: deep ${(await shell('dumpsys deviceidle get deep').catch(() => '?')).trim()}`);
    await delay(TAP_AFTER_MS);
    await shell('input keyevent KEYCODE_WAKEUP');
    await shell('wm dismiss-keyguard').catch(() => undefined);
    await delay(800);
    await shell('cmd statusbar expand-notifications');
    await delay(1_200);
    const nodes = await screen();
    const target = shadeLine(nodes, call);
    if (target) { await tap(target); facts.tappedMs = Date.now(); say(`tapped "${call.title}"`); } else say(`"${call.title}" was not on the opened shade: no tap`);
    await wake();

    while (facts.tappedMs !== undefined) {
      const inFront = await front();
      seen.landing ??= inFront;
      if (inFront === pkg) delete facts.awayMs; else facts.awayMs ??= Date.now();
      const pages = inFront === pkg ? await jollityPages() : [];
      const page = pages[0];
      if (page) {
        if (!seen.firstPage) { seen.firstPage = page; say(`Jollity's page: ${page.path}, opened with ${page.openedWith?.replace(/^https?:\/\/[^/]+/, '') ?? '?'} at ${page.loadedAt.slice(11, 19)}Z`); }
        if (page.hostOnly && facts.hostOnlyMs === undefined) { facts.hostOnlyMs = Date.now(); say('the page says "Open Jollity in the Polkadot app"'); }
        if (inTheGame(page)) { facts.inGameMs = Date.now(); seen.inGamePage = page; say(`in the game: ${page.path}${page.home ? `, home ${page.home.state}` : ''}${page.stage ? `, stage ${page.stage}` : ''}`); }
      } else if (inFront === pkg && !seen.chatJoin) {
        // Not on Jollity's page: the app's own screen (the chat). A person presses its Join there.
        const join = (await screen()).find(node => /^join( game| now)?$/i.test(node.text || node.desc));
        if (join) { await tap(join); seen.chatJoin = new Date().toISOString(); say(`pressed "${join.text || join.desc}" on the app's own screen`); }
      }
      const end = watchEnds(facts, page, Date.now());
      if (end === 'no host at the line') { facts.stoppedAtLineMs = Date.now(); say('the page still says "Open Jollity in the Polkadot app" at the line: the watch ends, so that the game can still be played'); }
      if (end === 'away at the line') { facts.stoppedAtLineMs = Date.now(); say(`${inFront} is still in front at the line, not the Polkadot app: the watch ends, so that the game can still be played`); }
      if (end) break;
      await delay(1_000);
    }
  } else say('no call to the game came');
  const verdict = judgeJoin(facts);
  exitCode = verdict.green ? 0 : 1;
  writeFileSync(outFile, JSON.stringify({ verdict, facts, seen, doze, timeline }, null, 2));
  const head = verdict.green
    ? `In the game ${verdict.leadSeconds} s before the start (the line is 30 s)`
    : `Not in the game 30 s before the start: ${verdict.reasons.join('; ')}`;
  const line = `${head}${verdict.notes.length ? `. ${verdict.notes.join('; ')}` : ''}.`;
  console.log(verdict.green ? `::notice title=Notified: joined in time::${line}` : `::error title=Notified: joined too late::${line}`);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `### Notified join: ${verdict.green ? 'green' : 'red'}\n\n${line}\n\n${timeline.map(entry => `- ${entry.at.slice(11, 19)}Z ${entry.what}`).join('\n')}\n`);
} catch (error) {
  say(`could not run: ${String(error).slice(0, 300)}`);
  writeFileSync(outFile, JSON.stringify({ error: String(error).slice(0, 500), facts, seen, timeline }, null, 2));
  console.log(`::error title=Notified: could not run::${String(error).slice(0, 300)}`);
} finally {
  await wake();
  if (port !== undefined) await adb(['forward', '--remove', `tcp:${port}`]).catch(() => undefined);
}
process.exit(exitCode);
