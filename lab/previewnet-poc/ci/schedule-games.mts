// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

// Dispatches jollity-bot.yml for the games a live network has scheduled (.github/workflows/jollity-bot-schedule.yml):
// it reads the coming games from the People chain (the game in registration, then Game.GameSchedules), lists the runs
// jollity-bot.yml already has, and dispatches one game run per host for each game in the window that has none
// (schedule-rules.ts). The run list is the bookkeeping: nothing else is written. Reads the chain only.
//
//   node --import tsx lab/previewnet-poc/ci/schedule-games.mts [--dry-run]
//
//   GH_TOKEN or GITHUB_TOKEN   lists the runs and dispatches (actions: write); a dry run only lists
//   REPO                       owner/name (GITHUB_REPOSITORY in a job)
//   BOT_REF                    the branch whose jollity-bot.yml is dispatched (default ci/jollity-phone-bot-trial)
//   NETWORK                    paseo-next-v2 (default) or previewnet
//   HOSTS                      comma-separated: ios (default), android, cli
//   WINDOW                     seconds before the game, "<from>-<to>" (default 2400-9000: 40 to 150 minutes)
//   DRY_RUN                    "true" says what it would dispatch and dispatches nothing
import { appendFileSync } from 'node:fs';
import { PapiChainAccess } from '@parity/product-lab/chain-papi';
import { decide, parseHosts, parseRunTitle, parseWindow, runTitle, type BotRun } from './schedule-rules.ts';

const PEOPLE: Readonly<Record<string, string>> = {
  'paseo-next-v2': 'wss://paseo-people-next-system-rpc.polkadot.io',
  previewnet: 'wss://previewnet.substrate.dev/people',
};
const WORKFLOW = 'jollity-bot.yml';
const env = process.env;
const network = env.NETWORK || 'paseo-next-v2', repo = env.REPO || env.GITHUB_REPOSITORY || 'paritytech/individuality-apps';
const ref = env.BOT_REF || 'ci/jollity-phone-bot-trial', token = env.GH_TOKEN || env.GITHUB_TOKEN || '';
const dryRun = env.DRY_RUN === 'true' || process.argv.includes('--dry-run');
const hosts = parseHosts(env.HOSTS || 'ios'), window = parseWindow(env.WINDOW || '2400-9000');
if (!PEOPLE[network]) throw Error(`Unknown network ${network}: paseo-next-v2 or previewnet`);
if (!token) throw Error('GH_TOKEN or GITHUB_TOKEN is needed to read the runs of jollity-bot.yml');

const say = (line: string) => { console.log(line); if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, `${line}\n`); };
const iso = (seconds: number) => new Date(seconds * 1000).toISOString().replace('.000Z', 'Z');

async function github(path: string, init: RequestInit = {}) {
  const answer = await fetch(`https://api.github.com/repos/${repo}${path}`, { ...init, headers: { accept: 'application/vnd.github+json', authorization: `Bearer ${token}`, 'x-github-api-version': '2022-11-28', ...init.headers } });
  if (!answer.ok) throw Error(`GitHub ${init.method ?? 'GET'} ${path}: ${answer.status} ${(await answer.text()).slice(0, 300)}`);
  return answer.status === 204 ? null : await answer.json() as unknown;
}

/** The coming games' play times and the chain's clock, read in one finalized block. */
async function comingGames(): Promise<{ now: number; times: number[]; said: string }> {
  const people = PapiChainAccess.connect(PEOPLE[network]!, { publicEndpoint: { reason: 'Reads the scheduled games before dispatching bots' } }) as PapiChainAccess;
  try {
    const head = await people.finalizedHead();
    const read = (pallet: string, item: string) => people.historicalStorage(pallet, item, [], head.hash, { orDefault: true });
    const [game, now, schedules] = await Promise.all([read('Game', 'Game'), read('Timestamp', 'Now'), read('Game', 'GameSchedules')]) as
      [{ index: number; game_date: number; state: { type: string } } | undefined, bigint, { game_play_time: number }[] | undefined];
    // The game on the chain counts while it takes sign-ups; after that the schedule has the coming ones.
    const times = [...(game?.state.type === 'Registration' ? [game.game_date] : []), ...(schedules ?? []).map(entry => entry.game_play_time)];
    return { now: Number(now / 1000n), times, said: `People #${head.number}; game ${game ? `${game.index} ${game.state.type}, plays ${iso(game.game_date)}` : 'none'}; ${(schedules ?? []).length} scheduled` };
  } finally { await people.close(); }
}

/** The runs jollity-bot.yml has had lately, by what their names say. */
async function botRuns(): Promise<BotRun[]> {
  const page = await github(`/actions/workflows/${WORKFLOW}/runs?per_page=100`) as { workflow_runs: { display_title: string }[] };
  return page.workflow_runs.map(run => parseRunTitle(run.display_title)).filter((run): run is BotRun => run !== null);
}

const [{ now, times, said }, runs] = await Promise.all([comingGames(), botRuns()]);
say(`### Jollity bots for ${network}${dryRun ? ' (dry run: nothing is dispatched)' : ''}`);
say(`${said}. Chain time ${iso(now)}. Window: ${window.fromSeconds / 60} to ${window.toSeconds / 60} minutes before a game. Hosts: ${hosts.join(', ')}. Runs named for a game: ${runs.filter(run => run.playTime !== null).length}.`);
const decisions = decide(times, now, window, hosts, network, runs);
if (!decisions.length) say(`No game plays ${window.fromSeconds / 60} to ${window.toSeconds / 60} minutes from now: nothing to do. Coming: ${[...new Set(times)].sort((a, b) => a - b).map(iso).join(', ') || 'none'}.`);
let failed = 0;
for (const decision of decisions) {
  const name = runTitle({ host: decision.host, network, mode: 'game', playTime: decision.playTime, scheduled: true });
  if (!decision.dispatch) { say(`- ${decision.host}, game at ${iso(decision.playTime)} (in ${decision.minutesAway} min): left alone, ${decision.why}.`); continue; }
  if (dryRun) { say(`- ${decision.host}, game at ${iso(decision.playTime)} (in ${decision.minutesAway} min): would dispatch "${name}" on ${ref}.`); continue; }
  try {
    await github(`/actions/workflows/${WORKFLOW}/dispatches`, { method: 'POST', body: JSON.stringify({ ref, inputs: { host: decision.host, network, mode: 'game', play_time: String(decision.playTime), scheduled: 'true' } }) });
    say(`- ${decision.host}, game at ${iso(decision.playTime)} (in ${decision.minutesAway} min): dispatched "${name}" on ${ref}.`);
  } catch (error) {
    failed++;
    say(`- ${decision.host}, game at ${iso(decision.playTime)}: the dispatch failed: ${String((error as Error).message ?? error).slice(0, 300)}`);
  }
}
if (failed) process.exitCode = 1;
