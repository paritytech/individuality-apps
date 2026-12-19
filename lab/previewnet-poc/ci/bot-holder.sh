#!/usr/bin/env bash
# Copyright 2026 Parity Technologies (UK) Ltd.
# SPDX-License-Identifier: GPL-3.0-or-later
#
# The steps of jollity-bot-holder.yml, which holds a day's bot dispatches on GitHub: jollity-bot.yml waits at most
# 330 minutes for its game and a hosted job at most six hours, so the bots for tomorrow's games cannot be dispatched
# the evening before, and a timer on a Mac does not outlive the Mac's restart.
#
#   bot-holder.sh check      the inputs, the bots' branch, and this run's right to dispatch jollity-bot.yml
#   bot-holder.sh hold       wait towards the first game's dispatch time, at most HOLD_MINUTES
#   bot-holder.sh game <n>   wait for game n's dispatch time, then dispatch jollity-bot.yml once per bot
#
# Environment: GH_TOKEN, REPO, PLAY_TIMES (one to three Unix times, comma-separated, rising), BOTS (host:mode pairs,
# comma-separated), NETWORK, BOT_REF (the branch whose jollity-bot.yml runs), BOT_HEAD (the commit that branch has
# to be at, or build on, when the bots are dispatched).
set -euo pipefail

# A bot run takes its phone runner DUE_SECONDS before its game (jollity-bot.yml's default). It is dispatched
# SPARE_SECONDS before that, time enough for its plan job to start and for a failed dispatch to be tried again.
DUE_SECONDS=2100
SPARE_SECONDS=1200
# The waits of one job: a hosted job ends at six hours, and its timeout in the workflow is a few minutes over these.
HOLD_MINUTES=340
GAME_WAIT_MINUTES=345
# jollity-bot.yml refuses a game less than 20 minutes away; the bot dispatched here gets five more.
CLOSEST_SECONDS=1500

say() { echo "$(date -u +%H:%M:%S) $*"; }
fail() { echo "::error title=Jollity bot holder::$*"; exit 1; }
utc() { date -u -d "@$1" +'%a %d %b %H:%M'; }
dispatch_at() { echo $(( $1 - DUE_SECONDS - SPARE_SECONDS )); }

IFS=, read -r -a plays <<< "${PLAY_TIMES:-}"
IFS=, read -r -a bots <<< "${BOTS:-}"

# The bots' branch is at BOT_HEAD, or at a commit that builds on it (a fix pushed since: the bots take it).
bot_head() {
  local head status
  head=$(gh api "repos/$REPO/branches/$BOT_REF" --jq .commit.sha) || fail "The head of $BOT_REF could not be read."
  if [[ "$head" == "$BOT_HEAD" ]]; then say "$BOT_REF is at $BOT_HEAD"; return 0; fi
  status=$(gh api "repos/$REPO/compare/$BOT_HEAD...$head" --jq .status) || fail "$BOT_HEAD and $BOT_REF's head $head could not be compared."
  [[ "$status" == ahead ]] || fail "$BOT_REF is at $head, which does not build on $BOT_HEAD ($status), so no bot is dispatched."
  echo "::notice title=The bots' branch moved on::$BOT_REF went from $BOT_HEAD to $head, which builds on it: the bots run $head."
}

# The titles of jollity-bot.yml's runs. A run's title names its host, network, mode and game (jollity-bot.yml's
# run-name), so a bot that has a run for a game gets no second one, whatever became of the first.
run_titles() { gh run list -R "$REPO" -w jollity-bot.yml -L 300 --json displayTitle --jq '.[].displayTitle'; }
has_run() { grep -qxF -e "$1" -e "$1 scheduled" <<< "$2"; }

check() {
  [[ "${PLAY_TIMES:-}" =~ ^[0-9]{10}(,[0-9]{10}){0,2}$ ]] || fail "play_times is one to three Unix times, comma-separated, got '${PLAY_TIMES:-}'."
  [[ "${BOTS:-}" =~ ^(android|ios|cli):(game|notified)(,(android|ios|cli):(game|notified))*$ ]] \
    || fail "bots is host:mode pairs, comma-separated, such as ios:game,android:notified, got '${BOTS:-}'."
  [[ "${BOT_HEAD:-}" =~ ^[0-9a-f]{40}$ ]] || fail "bot_head is a full commit hash, got '${BOT_HEAD:-}'."
  local now prev=0 p bot
  now=$(date +%s)
  for p in "${plays[@]}"; do
    (( p > prev )) || fail "play_times has to rise: $p comes after $prev."
    (( $(dispatch_at "$p") > now )) \
      || fail "The game at $(utc "$p") UTC is too close: a holder dispatches its bots $(( (DUE_SECONDS + SPARE_SECONDS) / 60 )) minutes before it. Dispatch jollity-bot.yml for it by hand."
    (( prev == 0 || $(dispatch_at "$p") - $(dispatch_at "$prev") <= GAME_WAIT_MINUTES * 60 )) \
      || fail "The game at $(utc "$p") UTC is more than $GAME_WAIT_MINUTES minutes after the one before: hold it in a holder of its own."
    prev=$p
  done
  (( $(dispatch_at "${plays[0]}") - now <= (2 * HOLD_MINUTES + GAME_WAIT_MINUTES) * 60 )) \
    || fail "The first game, at $(utc "${plays[0]}") UTC, is further away than this holder can wait; dispatch it later."
  bot_head
  for p in "${plays[@]}"; do
    for bot in "${bots[@]}"; do say "game at $(utc "$p") UTC: ${bot%%:*} ${bot#*:}, dispatched at $(utc "$(dispatch_at "$p")") UTC"; done
  done
  # The one thing a holder cannot check from the outside: that this run's token may dispatch a workflow. The probe
  # asks for an Android bot on Previewnet, which jollity-bot.yml's plan job refuses at once, before any runner or
  # username is taken.
  gh workflow run jollity-bot.yml -R "$REPO" --ref "$BOT_REF" -f host=android -f network=previewnet -f mode=rehearsal \
    || fail "This run's token could not dispatch jollity-bot.yml, so the bots could not be dispatched either."
  say "The token can dispatch: a probe run of jollity-bot.yml (Android on Previewnet, refused at once by its plan job) is dispatched."
}

hold() {
  local wait
  wait=$(( $(dispatch_at "${plays[0]}") - $(date +%s) ))
  (( wait <= HOLD_MINUTES * 60 )) || wait=$(( HOLD_MINUTES * 60 ))
  if (( wait > 0 )); then say "holding $(( wait / 60 )) minutes"; sleep "$wait"; else say "nothing to hold"; fi
}

# One bot for one game, tried three times a minute apart. A dispatch that answered with an error may have made its
# run all the same, so the run list is read again before each new try.
dispatch() { # <host> <mode> <play time> <title>
  local try
  for try in 1 2 3; do
    if (( try > 1 )); then
      sleep 60
      if has_run "$4" "$(run_titles)"; then say "$4: its run showed up after all"; return 0; fi
    fi
    gh workflow run jollity-bot.yml -R "$REPO" --ref "$BOT_REF" -f host="$1" -f network="$NETWORK" -f mode="$2" -f play_time="$3" \
      && return 0
  done
  return 1
}

game() {
  local i=$(( $1 - 1 )) p wait titles bot host mode title failed=0
  if (( i >= ${#plays[@]} )); then say "There is no game $1."; return 0; fi
  p=${plays[$i]}
  wait=$(( $(dispatch_at "$p") - $(date +%s) ))
  (( wait <= GAME_WAIT_MINUTES * 60 )) || fail "The game at $(utc "$p") UTC is $(( wait / 60 )) minutes from its dispatch time, more than this job may wait."
  if (( wait > 0 )); then say "game at $(utc "$p") UTC: its bots are dispatched in $(( wait / 60 )) minutes"; sleep "$wait"; fi
  (( p - $(date +%s) >= CLOSEST_SECONDS )) || fail "The game at $(utc "$p") UTC is too close for a bot now."
  bot_head
  titles=$(run_titles)
  for bot in "${bots[@]}"; do
    host=${bot%%:*}; mode=${bot#*:}
    title="Jollity bot $host $NETWORK $mode play_time=$p"
    if has_run "$title" "$titles"; then say "$title: it has a run already, so none is dispatched"; continue; fi
    if dispatch "$host" "$mode" "$p" "$title"; then say "$title: dispatched"; else echo "::error title=Not dispatched::$title"; failed=1; fi
  done
  sleep 15
  {
    echo "### The bots for the game at $(utc "$p") UTC"
    gh run list -R "$REPO" -w jollity-bot.yml -L 50 --json displayTitle,url \
      --jq ".[] | select(.displayTitle | endswith(\"play_time=$p\") or endswith(\"play_time=$p scheduled\")) | \"- [\(.displayTitle)](\(.url))\""
  } | tee -a "${GITHUB_STEP_SUMMARY:-/dev/null}"
  return "$failed"
}

case "${1:-}" in
  check) check ;;
  hold) hold ;;
  game) [[ "${2:-}" =~ ^[1-3]$ ]] || fail "game takes 1, 2 or 3."; game "$2" ;;
  *) fail "usage: bot-holder.sh check | hold | game <1-3>" ;;
esac
