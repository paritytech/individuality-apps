#!/usr/bin/env bash
# Copyright 2026 Parity Technologies (UK) Ltd.
# SPDX-License-Identifier: GPL-3.0-or-later

# One iOS bot on a CI runner's simulator, for .github/workflows/jollity-bot.yml: creates a simulator, installs the
# Polkadot app's simulator build, starts Appium, onboards a new person in the app, and runs the phone lab as her on
# live Paseo Next V2. The Android twin is android-phone-bot.sh; the lab part is the same.
#
#   ios-phone-bot.sh rehearsal <the .app>               Jollity's permissions and a read of its page; any time of day
#   ios-phone-bot.sh game <the .app> <play time>        the same person signs up for the game that plays at that time
#                                                       (Unix seconds, from ci/plan-game.mts) and plays it
#
# Run from the repository root, on a Mac with Xcode, and with `appium` and its XCUITest driver installed. A game run
# starts its lab 25 minutes before game time: the sign-up needs its minutes of an open registration, and the play step
# waits at most 22 minutes for the game to begin.
#
# No picture is taken and no video recorded: a game's screen shows the faces of the real people in her group, and
# this runs on a machine that is not ours. What it keeps is text only, under $OUT (default artifacts/phone-bot), and
# its logs whole but for chat text and network addresses (8 Dec 2026; usernames may stay): Appium's log as appium.log
# (the lab's commands and the driver's errors; it logs no answer's body), and of the simulator's own log of the app
# only how many lines each process wrote (device-log-counts.txt), until its chat lines have been seen.
#
# Written for the bash a Mac has (3.2).
set -euo pipefail
export PREVIEWNET_POC_PICTURES=off PRODUCT_LAB_RECORDINGS=off
# A pinned game opens when the game before it is done with: product-lab gives a sentence ten minutes unless told otherwise.
export PRODUCT_LAB_STEP_TIMEOUT_MINUTES=45
unset PRODUCT_LAB_RECORDINGS_VIDEO

mode="${1:?rehearsal or game}"; app="${2:?path of the .app}"; play_time="${3:-}"
out="${OUT:-artifacts/phone-bot}"; mkdir -p "$out"
# Pictures are counted from here on and deleted in $out only: on a machine that is not a throwaway runner the lab's
# folders hold other runs' evidence, which is not this script's to remove (24 November 2026: a local trial of the iOS
# script deleted 1343 older screenshots from a shared checkout).
started="$out/.started"; : > "$started"
work="${RUNNER_TEMP:-${TMPDIR:-/tmp}}"
config=lab/previewnet-poc/lab.paseo-ios.config.ts
port="${APPIUM_PORT:-4723}"; export APPIUM_URL="http://127.0.0.1:$port"
say() { echo "[phone-bot $(date -u +%H:%M:%S)Z] $*"; }
seconds_to() { echo $(( $1 - $(date -u +%s) )); }
at() { date -u -r "$1" +%H:%M; }

case "$mode" in
  rehearsal) ;;
  game)
    [[ "$play_time" =~ ^[0-9]{9,11}$ ]] || { echo "A game run needs the game's play time in Unix seconds, got '$play_time'" >&2; exit 2; }
    # The lab takes this game and no other, as every other leg of the run does (next-game.ts).
    export PREVIEWNET_POC_GAME_TIME="$play_time"
    left=$(seconds_to "$play_time")
    (( left >= 720 )) || { echo "The $(at "$play_time") UTC game is $(( left / 60 )) minutes away: a game run has to start at least 12 minutes before it" >&2; exit 2; }
    say "the game is at $(at "$play_time") UTC, in $(( left / 60 )) minutes" ;;
  *) echo "Unknown mode '$mode'" >&2; exit 2 ;;
esac
[[ -d "$app" ]] || { echo "No app at '$app'" >&2; exit 2; }
bundle=$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$app/Info.plist")

# A simulator of this run's own, on the newest runtime the machine has.
device="${IOS_DEVICE:-}"
if [[ -z "$device" ]]; then
  types=$(xcrun simctl list devicetypes)
  for wanted in "iPhone 17" "iPhone 16" "iPhone 15"; do
    if echo "$types" | grep -q "^$wanted ("; then device="$wanted"; break; fi
  done
fi
[[ -n "$device" ]] || { echo "This machine has no iPhone 15, 16 or 17 simulator type" >&2; exit 1; }
udid=$(xcrun simctl create "jollity-bot-$$" "$device")
say "simulator $device ($udid)"
appium_pid=""; log_pid=""; device_log="$work/simulator-$$.log"
bundle_exe=$(/usr/libexec/PlistBuddy -c 'Print :CFBundleExecutable' "$app/Info.plist" 2>/dev/null || echo "")
# The run's logs, on every way out, before the simulator goes: Appium's whole, without chat lines (the redaction step
# masks network addresses in every file it uploads); the simulator's as counts only (see the top).
keep_logs() {
  node --import tsx lab/previewnet-poc/ci/keep-log.mts "$work/appium.log" "$out/appium.log" "Appium's log" 200000 || true
  node --import tsx lab/previewnet-poc/ci/keep-log.mts --counts "$device_log" "$out/device-log-counts.txt" "the simulator's log of ${bundle_exe:-the app} and its web views" || true
}
finish() {
  [[ -n "$appium_pid" ]] && kill "$appium_pid" 2>/dev/null || true
  [[ -n "$log_pid" ]] && kill "$log_pid" 2>/dev/null || true
  keep_logs || true
  xcrun simctl shutdown "$udid" 2>/dev/null || true
  xcrun simctl delete "$udid" 2>/dev/null || true
}
trap finish EXIT
# Booted with the Simulator app's window, not headless: Appium's driver restarts a simulator whose window it cannot
# see, and on a runner that restart outlasted its two minutes (GitHub's macos-15, 24 November 2026: "did not finish
# booting within 120000ms").
open -Fgn "$(xcode-select -p)/Applications/Simulator.app" --args -CurrentDeviceUDID "$udid"
xcrun simctl bootstatus "$udid" -b > /dev/null
# The simulator's log of the app and of the web views it draws Jollity in, from here to the end of the run.
xcrun simctl spawn "$udid" log stream --style compact --level info \
  --predicate "process == \"${bundle_exe:-none}\" OR process BEGINSWITH \"com.apple.WebKit\" OR process == \"ReportCrash\"" > "$device_log" 2>&1 &
log_pid=$!
say "installing $(basename "$app") ($bundle)"
xcrun simctl install "$udid" "$app"

say "starting Appium on port $port"
appium --port "$port" --use-drivers xcuitest > "$work/appium.log" 2>&1 &
appium_pid=$!
for _ in $(seq 1 60); do curl -s -m 2 "$APPIUM_URL/status" > /dev/null && break; sleep 1; done
# Appium's last lines on the job's page, which is as public as its upload: without network addresses and chat lines.
appium_tail() { tail -"$1" "$work/appium.log" | grep -viE 'rendererId=|content=|MessageSaved|chat\s*message|message\s*text' | sed -E 's/([0-9]{1,3}\.){3}[0-9]{1,3}/ip-…/g' | cut -c1-300 >&2 || true; }
curl -s -m 5 "$APPIUM_URL/status" > /dev/null || { echo "Appium did not come up:" >&2; appium_tail 20; exit 1; }

# The first session builds WebDriverAgent, which takes minutes on a runner. The product is opened once at the end,
# so that the lab's own opening does not meet a first fetch.
say "onboarding a new person"
status=0
IOS_BUNDLE_ID="$bundle" OPEN_PRODUCT=dim2.paseo node --import tsx lab/previewnet-poc/onboard-ios.mts "$udid" 2>&1 | tee "$out/onboard.log" || status=$?
if (( status != 0 )); then echo "The onboarding failed; Appium's last lines (all of them in appium.log):" >&2; appium_tail 25; exit 1; fi
username=$(tail -1 "$out/onboard.log")
[[ "$username" =~ ^[a-z]{6,}\.[0-9]+$ ]] || { echo "The onboarding gave no username" >&2; exit 1; }

run_lab() {
  local name="$1"; shift
  say "lab: $*"
  local result=0
  # The game lab writes what the collectables book held to pieces.json; the Scarcity lab reads it.
  PREVIEWNET_POC_PIECES_OUT="$out/pieces.json" PREVIEWNET_POC_PIECES_IN="$out/pieces.json" PREVIEWNET_POC_PHONE_HOST="${PREVIEWNET_POC_PHONE_HOST:-ios}" PREVIEWNET_POC_WARNINGS_OUT="$out/warnings.txt" \
    PRODUCT_LAB_PHONES="Pat=$udid/$username" node_modules/.bin/product-lab test "$@" --config "${LAB_CONFIG:-$config}" \
    --environment live-next-v2 --own-lab --report-dir "$out/report-$name" > "$out/lab-$name.log" 2>&1 || result=$?
  grep -E "^Scenario|^ +[✔✖✓✗–-] |^Result|^ +(passed|failed|skipped)|^      |product-lab test " "$out/lab-$name.log" | cut -c1-300 | sed -E 's/(^|[^1-9A-HJ-NP-Za-km-z])5[1-9A-HJ-NP-Za-km-z]{9,47}/\1player-…/g' || true
  return "$result"
}

# The Scarcity lab, up to eight times, two minutes apart, when its environment did not start. In Paseo games 443 and
# 445-447 the lab's first calls to Asset Hub Next failed after the game ("fetch failed: Request body length does not
# match content-length header", reason environment-unreachable), on the macOS and the Linux runner alike, from 7 to 18
# minutes after the start. The Asset Hub Next nodes were saturated then while the load bots played (10:56-11:15 in
# 445, 13:59-14:15 in 446), and in 447 this runner's own fetch failed the same way (probe-rpc.mts), so it is the
# endpoint and not the lab; three tries over three minutes all fell inside it. Before each retry the same calls are
# made once more with this runner's fetch (probe-rpc.txt). Each attempt's log and report are kept
# (lab-scarcity-try<n>.log, report-scarcity-try<n>).
run_scarcity() {
  local result=0 try=1 endpoint
  while :; do
    result=0
    PREVIEWNET_POC_PHONE_HOST=ios LAB_CONFIG=lab/previewnet-poc/lab.paseo-stash.config.ts run_lab scarcity lab/previewnet-poc/phone-scarcity.feature || result=$?
    (( result != 0 && try < 8 )) && grep -q "reason environment-unreachable" "$out/lab-scarcity.log" 2>/dev/null || break
    endpoint=$(grep -aoE "endpoint wss?://[^ ]+ did not answer" "$out/lab-scarcity.log" | head -1 | cut -d' ' -f2)
    [[ -n "$endpoint" ]] && { node --import tsx lab/previewnet-poc/ci/probe-rpc.mts "$endpoint" 2>&1 | tee -a "$out/probe-rpc.txt" || true; }
    say "the Scarcity lab's environment did not start (${endpoint:-a chain endpoint} did not answer, attempt $try of 8): once more in 2 minutes"
    mv "$out/lab-scarcity.log" "$out/lab-scarcity-try$try.log"
    rm -rf "$out/report-scarcity-try$try"; [[ -d "$out/report-scarcity" ]] && mv "$out/report-scarcity" "$out/report-scarcity-try$try"
    sleep 120
    try=$(( try + 1 ))
  done
  return "$result"
}

status=0
# The page is read once before any wait, so that a phone that cannot be read fails now and not at game time.
run_lab rehearsal lab/previewnet-poc/phone-permissions.feature lab/previewnet-poc/phone-rehearsal.feature || status=$?
if [[ "$mode" == game ]]; then
  if (( status != 0 )); then say "the rehearsal failed: no game run"
  else
    left=$(seconds_to "$play_time"); wait=$(( left - 1500 ))
    if (( left < 480 )); then say "only $(( left / 60 )) minutes to the game after the setup: too late to sign up"; status=1
    else
      if (( wait > 0 )); then say "waiting $(( wait / 60 )) minutes, to 25 minutes before the game"; sleep "$wait"; fi
      run_lab game lab/previewnet-poc/phone-flow.feature || status=$?
      # The second half of the whole flow: the same person on the same phone opens Scarcity, which lists the
      # items her book held after the game (scarcity-steps.ts). Only when the game lab wrote what the book held.
      if [[ -s "$out/pieces.json" ]]; then
        run_scarcity || status=$?
      else say "the game lab wrote no book: no Scarcity lab"; fi
    fi
  fi
fi

# Text only leaves the runner: no screenshot, no video, and the reports without their pictures.
taken=$(find "$out" .product-lab lab/previewnet-poc/.product-lab -type f -newer "$started" \( -name '*.png' -o -name '*.jpg' -o -name '*.jpeg' -o -name '*.mp4' -o -name '*.webm' -o -name '*.mov' \) 2>/dev/null | wc -l | tr -d ' ')
say "pictures or videos the run wrote: $taken (expected 0)"
find "$out" -type f \( -name '*.png' -o -name '*.jpg' -o -name '*.jpeg' -o -name '*.mp4' -o -name '*.webm' -o -name '*.mov' -o -name 'report.html' \) -delete 2>/dev/null || true
for report in "$out"/report-*/*.json; do
  [[ -f "$report" ]] || continue
  node -e '
    const fs = require("node:fs"), file = process.argv[1];
    let report; try { report = JSON.parse(fs.readFileSync(file, "utf8")); } catch { process.exit(0); }
    let dropped = 0;
    const clean = (value) => {
      if (Array.isArray(value)) {
        for (let index = value.length - 1; index >= 0; index--) {
          const one = value[index];
          if (one && typeof one === "object" && /^(image|video)\//.test(String(one.mime_type ?? one.mimeType ?? one.mediaType ?? ""))) { value.splice(index, 1); dropped++; } else clean(one);
        }
      } else if (value && typeof value === "object") for (const inner of Object.values(value)) clean(inner);
    };
    clean(report);
    if (dropped) fs.writeFileSync(file, JSON.stringify(report));
    console.log(`[phone-bot] ${file.split("/").slice(-2).join("/")}: ${dropped} picture(s) dropped`);
  ' "$report"
done
# Each report's steps and attachments as text (evidence.txt): the JSON keeps them base64, unreadable to a search.
node --import tsx lab/previewnet-poc/ci/write-evidence.mts "$out" || true
# What the labs found and did not fail for (a game in which nobody reached her) is raised on the run, also a green one.
bash lab/previewnet-poc/ci/raise-warnings.sh "$out/warnings.txt" || true
say "finished with status $status as $username"
exit "$status"
