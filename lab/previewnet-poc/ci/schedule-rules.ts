// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

// The scheduler's rules (schedule-games.mts): which bot runs to dispatch for the games a live network has scheduled.
// The bookkeeping is the Actions run list itself: every run of jollity-bot.yml carries its host, network, mode and the
// game's play time in its name (`run-name`), so a run that exists for a host and a game, whatever became of it, is that
// game's run for that host, and no second one is dispatched. Pure, so that it is tested apart.

/** A run of jollity-bot.yml as its name says it: `Jollity bot ios paseo-next-v2 game play_time=1796119200 scheduled`. */
export type BotRun = { host: string; network: string; mode: string; playTime: number | null; scheduled: boolean };

const TITLE = /^Jollity bot (\S+) (\S+) (\S+) play_time=(\d+|next)( scheduled)?$/;

/** The name jollity-bot.yml gives a run (its `run-name`), written the same way here so that the two agree. */
export function runTitle(run: BotRun): string {
  return `Jollity bot ${run.host} ${run.network} ${run.mode} play_time=${run.playTime ?? 'next'}${run.scheduled ? ' scheduled' : ''}`;
}

/** A run's name read back, or null for a run named otherwise (runs from before the names, or another workflow's). */
export function parseRunTitle(title: string): BotRun | null {
  const match = TITLE.exec(title.trim());
  if (!match) return null;
  const [, host = '', network = '', mode = '', time = 'next', scheduled] = match;
  return { host, network, mode, playTime: time === 'next' ? null : Number(time), scheduled: scheduled !== undefined };
}

/** When a game is far enough away to dispatch for, and near enough: seconds before its play time. */
export type Window = { fromSeconds: number; toSeconds: number };

/** One run to dispatch, or one left alone and why: what the scheduler says in its summary. */
export type Decision = { host: string; playTime: number; minutesAway: number; dispatch: boolean; why: string };

/**
 * For each game whose play time is inside the window and each host: dispatch unless a run of that host already names
 * that game. A run counts whatever its state (queued, running, failed, cancelled): one run per host and game, ever, since
 * every run claims a username on the live network. Games outside the window are left for a later pass.
 */
export function decide(playTimes: readonly number[], nowSeconds: number, window: Window, hosts: readonly string[], network: string, runs: readonly BotRun[]): Decision[] {
  const decisions: Decision[] = [];
  for (const playTime of [...new Set(playTimes)].sort((a, b) => a - b)) {
    const away = playTime - nowSeconds, minutesAway = Math.round(away / 60);
    if (away < window.fromSeconds || away > window.toSeconds) continue;
    for (const host of hosts) {
      const had = runs.find(run => run.host === host && run.network === network && run.mode === 'game' && run.playTime === playTime);
      decisions.push(had
        ? { host, playTime, minutesAway, dispatch: false, why: `a run for this game exists (${had.scheduled ? 'scheduled' : 'by hand'})` }
        : { host, playTime, minutesAway, dispatch: true, why: 'no run for this game yet' });
    }
  }
  return decisions;
}

/** The hosts a scheduler may dispatch, from a comma-separated list; anything else is refused by name. */
export function parseHosts(text: string): string[] {
  const hosts = text.split(',').map(host => host.trim()).filter(Boolean);
  const unknown = hosts.filter(host => !['android', 'ios', 'cli'].includes(host));
  if (unknown.length) throw Error(`Unknown host${unknown.length > 1 ? 's' : ''} ${unknown.join(', ')}: the hosts are android, ios and cli`);
  return [...new Set(hosts)];
}

/** `from-to` in seconds before the game, as the workflow passes it. */
export function parseWindow(text: string): Window {
  const match = /^(\d+)-(\d+)$/.exec(text.trim());
  if (!match) throw Error(`The window is "<from>-<to>" in seconds before the game, got "${text}"`);
  const window = { fromSeconds: Number(match[1]), toSeconds: Number(match[2]) };
  // A phone run has to start at least 12 minutes before its game (ci/*-phone-bot.sh refuse it later).
  if (window.fromSeconds < 720 || window.toSeconds <= window.fromSeconds) throw Error(`The window ${text} has to start 720 s or more before the game and end after it starts`);
  return window;
}
