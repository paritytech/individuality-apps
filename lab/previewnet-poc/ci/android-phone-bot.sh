#!/usr/bin/env bash
# Copyright 2026 Parity Technologies (UK) Ltd.
# SPDX-License-Identifier: GPL-3.0-or-later

# One Android bot on a CI runner's emulator, for .github/workflows/jollity-phone-bot.yml: installs the Polkadot app,
# onboards a new person in it, and runs the phone lab as her on live Paseo Next V2.
#
#   android-phone-bot.sh rehearsal <apk>                 Jollity's permissions and a read of its page; any time of day
#   android-phone-bot.sh game <apk> <play time>          the same person signs up for the game that plays at that time
#                                                        (Unix seconds, from ci/plan-game.mts) and plays it
#   android-phone-bot.sh notified <apk> <play time>      as game, but after the sign-up she leaves Jollity, the phone
#                                                        sleeps on its home screen, and the game's reminder brings her
#                                                        back (ci/notified-join.mts): green when she is in the game 30 s
#                                                        before the start (Reinhard, 9 December 2026)
#
# (A game on a phone is over about three minutes after it begins: Paseo game 364.)
# The emulator is the one the workflow booted (ANDROID_SERIAL, default emulator-5554). Run from the repository root.
# A game run starts its lab 25 minutes before game time: the sign-up needs ten minutes of an open registration, and
# the play step waits at most 22 minutes for the game to begin.
#
# No picture is taken and no video recorded of the game: a game's screen shows the faces of the real people in her
# group, and this runs on a machine that is not ours. The lab's steps and product-lab's own recording are both told so
# below. What it keeps is text only, under $OUT (default artifacts/phone-bot); as a second guard, any picture found at
# the end is deleted and the reports are gone through for embedded ones.
# One exception, the sign-up: the screen is filmed from the game lab's start until 14 minutes before the game, when
# nobody else is on her screen yet, and the film is kept only when the sign-up failed (SIGNUP_VIDEO=off: no film).
# Then the native screen (uiautomator, text) is kept too: on the Android nightlies since 1 December 2026 the tap on
# "I'll be there" lands and no registration reaches the chain, and the lab sees only the page (games 392, 393, 397-399).
# The app's own device-log lines (host calls, console, crashes; never its socket log, a network address or a chat line)
# are kept on every run, pass or fail, rehearsal or game: device-log-early.txt and device-log-game.txt.
set -euo pipefail
export PREVIEWNET_POC_PICTURES=off PRODUCT_LAB_RECORDINGS=off
# A pinned game opens when the game before it is done with, which can be twenty minutes after the lab starts:
# product-lab gives a sentence ten minutes unless told otherwise.
export PRODUCT_LAB_STEP_TIMEOUT_MINUTES=45
unset PRODUCT_LAB_RECORDINGS_VIDEO

mode="${1:?rehearsal, game or notified}"; apk="${2:?path of the APK}"; play_time="${3:-}"
# The notified scenario is a game run whose lab is split around the phone's sleep (see the game below).
notified=0; if [[ "$mode" == notified ]]; then notified=1; mode=game; fi
serial="${ANDROID_SERIAL:-emulator-5554}"
out="${OUT:-artifacts/phone-bot}"; mkdir -p "$out"
# Pictures are counted from here on and deleted in $out only: on a machine that is not a throwaway runner the lab's
# folders hold other runs' evidence, which is not this script's to remove (24 November 2026: a local trial of the iOS
# script deleted 1343 older screenshots from a shared checkout).
started="$out/.started"; : > "$started"
config=lab/previewnet-poc/lab.paseo-phone.config.ts
say() { echo "[phone-bot $(date -u +%H:%M:%S)Z] $*"; }

case "$mode" in
  rehearsal) features=(lab/previewnet-poc/phone-permissions.feature lab/previewnet-poc/phone-rehearsal.feature) ;;
  game)
    [[ "$play_time" =~ ^[0-9]{9,11}$ ]] || { echo "A game run needs the game's play time in Unix seconds, got '$play_time'" >&2; exit 2; }
    # The lab takes this game and no other, as every other leg of the run does (next-game.ts).
    export PREVIEWNET_POC_GAME_TIME="$play_time"
    features=(lab/previewnet-poc/phone-flow.feature) ;;
  *) echo "Unknown mode '$mode'" >&2; exit 2 ;;
esac

seconds_to() { echo $(( $1 - $(date -u +%s) )); }
at() { date -u -d "@$1" +%H:%M 2>/dev/null || date -u -r "$1" +%H:%M; }
if [[ "$mode" == game ]]; then
  left=$(seconds_to "$play_time")
  # Setting the phone up takes some minutes; with less than 12 to the game the sign-up would run out of its window.
  (( left >= 720 )) || { echo "The $(at "$play_time") UTC game is $(( left / 60 )) minutes away: a game run has to start at least 12 minutes before it" >&2; exit 2; }
  say "the game is at $(at "$play_time") UTC, in $(( left / 60 )) minutes"
fi

# A just-booted emulator answers adb before its package manager does.
for _ in $(seq 1 60); do adb -s "$serial" shell pm path android 2>/dev/null | grep -q "^package:" && break; sleep 2; done
say "installing $(basename "$apk") on $serial"
adb -s "$serial" install -r "$apk" > "$out/install.log" 2>&1 || { tail -5 "$out/install.log"; exit 1; }

# After a failed onboarding: what is in front, how loaded the device and the runner are, and the device log's lines
# about an ANR, a crash, a kill or dropped frames (Paseo game 407: "Pixel Launcher isn't responding", then the app sat
# on "Creating new account", and the run kept nothing but its own words). No network address, no page console.
onboarding_state() {
  local ask=(adb -s "$serial"); command -v timeout > /dev/null && ask=(timeout 30 adb -s "$serial")
  { echo "after the failed onboarding, at $(date -u +%H:%M:%S)Z"
    echo "in front: $("${ask[@]}" shell dumpsys activity activities 2>/dev/null | grep -m1 -E 'topResumedActivity|mResumedActivity' | tr -d '\r' | cut -c1-200 || true)"
    echo "device load: $("${ask[@]}" shell cat /proc/loadavg 2>/dev/null | tr -d '\r' || true); runner load: $(cut -d' ' -f1-3 /proc/loadavg 2>/dev/null || true)"
    echo "device memory: $("${ask[@]}" shell cat /proc/meminfo 2>/dev/null | grep -E '^(MemTotal|MemAvailable)' | tr -d '\r' | tr -s ' ' | tr '\n' ' ' || true)"
    echo "runner memory: $(free -m 2>/dev/null | sed -n 2p | tr -s ' ' || true)"
    echo "the device log's lines about an ANR, a crash, a kill or dropped frames:"
    "${ask[@]}" logcat -d -v threadtime 2>/dev/null \
      | grep -E 'ANR in|am_anr|Not responding|isn.t responding|Input dispatching timed out|has died|am_kill|lowmemorykiller|Killing [0-9]+:|FATAL EXCEPTION|Fatal signal|OutOfMemory|Skipped [0-9]{3,} frames|Watchdog' \
      | grep -v 'INFO:CONSOLE' | grep -vE '([0-9]{1,3}\.){3}[0-9]{1,3}' | cut -c1-300 | tail -200 || true
  } > "$out/device-state-onboarding.txt" 2>&1
  say "device state after the failed onboarding: $(sed -n 2,3p "$out/device-state-onboarding.txt" | tr '\n' ';' | cut -c1-260)"
}

say "onboarding a new person"
node --import tsx lab/previewnet-poc/onboard-android.mts "$serial" 2>&1 | tee "$out/onboard.log" || { onboarding_state; exit 1; }
username=$(tail -1 "$out/onboard.log")
[[ "$username" =~ ^[a-z]{6,}\.[0-9]+$ ]] || { echo "The onboarding gave no username" >&2; exit 1; }
package=$(adb -s "$serial" shell pm list packages | tr -d '\r' | sed -n 's/^package:\(io\.parity\.polkadotapp.*\)$/\1/p' | head -1)

# The app session that onboarded her holds no username on the Android nightlies since early December 2026: a product's
# getUserId answers "No primary username for this session" however long after the backend assigned the name, so
# Jollity can never link it and never signs her up. A new app session has it (local emulator, 7 December 2026: nightly
# 17c39d0 failed 68 s after ASSIGNED and gave the name after a force-stop and relaunch; def7fdc gave it in the
# onboarding session). So the app starts afresh before Jollity first opens: a workaround for the app's bug, not a step
# a person takes. APP_RESTART=off leaves the onboarding session, to see the bug.
if [[ "${APP_RESTART:-on}" != off ]]; then
  say "restarting the app: its onboarding session holds no username on the nightlies"
  adb -s "$serial" shell am force-stop "$package"
  sleep 2
  adb -s "$serial" shell monkey -p "$package" -c android.intent.category.LAUNCHER 1 > /dev/null 2>&1 || true
  sleep 15
fi

# The app's first opening of a product after a cold start can outlast the lab's wait: open it once before the lab does.
# The device log from Jollity's first opening to the game lab: Jollity asks the app for her username when it opens, and
# on the Android nightlies since 1 Dec 2026 the answer is none (Jollity's debug sheet, game 401: "no username to link:
# the host gave none"), so a failed sign-up keeps this part's host-call and page lines too.
early_log="${RUNNER_TEMP:-$(mktemp -d)}/device-early.log"
adb -s "$serial" logcat -v threadtime > "$early_log" 2>/dev/null & early_logcat_pid=$!
say "opening Jollity once as $username"
adb -s "$serial" shell am start -W -a android.intent.action.VIEW -d 'polkadotapp://dim2.paseo' -p "$package" > /dev/null 2>&1 || true
sleep 20

run_lab() {
  local name="$1"; shift
  say "lab: $*"
  local status=0
  # The game lab writes what the collectables book held to pieces.json; the Scarcity lab reads it.
  PREVIEWNET_POC_PIECES_OUT="$out/pieces.json" PREVIEWNET_POC_PIECES_IN="$out/pieces.json" PREVIEWNET_POC_PHONE_HOST="${PREVIEWNET_POC_PHONE_HOST:-android}" PREVIEWNET_POC_WARNINGS_OUT="$out/warnings.txt" \
    PRODUCT_LAB_PHONES="Pat=$serial/$username" node_modules/.bin/product-lab test "$@" --config "${LAB_CONFIG:-$config}" \
    --environment live-next-v2 --own-lab --report-dir "$out/report-$name" > "$out/lab-$name.log" 2>&1 || status=$?
  # The steps and their results, for the job's log; the whole output is in the artifact.
  grep -E "^Scenario|^ +[✔✖–-] |^Result|^ +(passed|failed|skipped)|product-lab test " "$out/lab-$name.log" | cut -c1-300 | sed -E 's/(^|[^1-9A-HJ-NP-Za-km-z])5[1-9A-HJ-NP-Za-km-z]{9,47}/\1player-…/g' || true
  return "$status"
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
    PREVIEWNET_POC_PHONE_HOST=android LAB_CONFIG=lab/previewnet-poc/lab.paseo-stash.config.ts run_lab scarcity lab/previewnet-poc/phone-scarcity.feature || result=$?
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

# After a failed game: is the app still running, what is in front, how loaded is the device, and the device log's lines
# about a crash, a kill, a hang or the renderer. The page's own console lines are left out (they are in the lab's
# console file), and so are any line with a network address and the app's lines about a chat message (game 385's
# state carried one: "rendererId" has the word the filter looks for). Each question to the device has twenty seconds: this runs
# when the device may be the thing that hangs. An empty "app process" alone does not tell a crash from a closed app:
# read it with the "has died" lines.
ask_device() { if command -v timeout > /dev/null; then timeout 20 adb -s "$serial" "$@"; else adb -s "$serial" "$@"; fi; }
# After the app is opened again, its WebView takes a while to hold Jollity's page: 7 s in game 443, 14 s in game 444
# (19 Dec 2026). A play lab that starts before then finds no page of Jollity's yet (game 444: "the page is not a secure
# context", so no camera, and the play step failed at once). So the lab waits until the app's WebView lists a page on
# https://<product>/, up to <seconds>, and starts anyway after that. A listed page is not yet a loaded one, though: in
# game 445 (20 Dec 2026) the page was listed 1 s after the WebView started, Jollity's worker loaded 7 s later, and the
# lab still found a page that was not a secure context. So the play lab also runs once more on that failure (below),
# and the WebView's pages are kept at both moments (webview-targets-*.json) to tell next time what the lab attached to.
webview_targets() { # prints the app's WebView pages as /json/list gives them, or nothing
  local pid sockets port
  # Read whole, not piped into grep -q: under pipefail an early grep exit fails the pipe (SIGPIPE).
  pid=$(ask_device shell pidof "$package" 2>/dev/null | tr -d '\r' | awk '{print $1}' || true)
  sockets=$(ask_device shell cat /proc/net/unix 2>/dev/null || true)
  [[ -n "$pid" && "$sockets" == *"webview_devtools_remote_$pid"* ]] || return 0
  port=$(ask_device forward tcp:0 "localabstract:webview_devtools_remote_$pid" 2>/dev/null | tr -d '\r' || true)
  [[ -n "$port" ]] || return 0
  curl -s -m 5 "http://127.0.0.1:$port/json/list" || true
  ask_device forward --remove "tcp:$port" > /dev/null 2>&1 || true
}
keep_targets() { # <label> <listed>: each page's type, address without its query or fragment, and what it says of itself
  jq -c '[.[]? | {type, url: ((.url // "") | sub("[?#].*$"; "")), description}]' <<< "$2" > "$out/webview-targets-$1.json" 2>/dev/null \
    || echo "unreadable" > "$out/webview-targets-$1.json"
}
# Which video codecs the emulator's Chrome says it can send and receive, read from Jollity's page (codec-caps.mts), and
# whether the emulator's own decoders are on (qemu.hwcodec.*): in game 447 every link that started with H.264 stayed
# dark. Kept as codec-caps.json; reads only.
codec_caps() {
  local pid sockets port
  echo "decoders the emulator offers the guest: $(ask_device shell getprop 2>/dev/null | tr -d '\r' | grep -E 'hwcodec' | tr '\n' ' ' || true)"
  pid=$(ask_device shell pidof "$package" 2>/dev/null | tr -d '\r' | awk '{print $1}' || true)
  sockets=$(ask_device shell cat /proc/net/unix 2>/dev/null || true)
  [[ -n "$pid" && "$sockets" == *"webview_devtools_remote_$pid"* ]] || { echo "codec caps: unread (no WebView to ask)"; return 0; }
  port=$(ask_device forward tcp:0 "localabstract:webview_devtools_remote_$pid" 2>/dev/null | tr -d '\r' || true)
  [[ -n "$port" ]] || { echo "codec caps: unread (no port)"; return 0; }
  node --import tsx lab/previewnet-poc/ci/codec-caps.mts "http://127.0.0.1:$port" dim2.paseo "$out/codec-caps.json" 2>&1 || true
  ask_device forward --remove "tcp:$port" > /dev/null 2>&1 || true
}
wait_jollity_page() { # <product> <seconds>
  local deadline=$(( $(date -u +%s) + $2 )) listed
  while (( $(date -u +%s) < deadline )); do
    listed=$(webview_targets)
    if grep -qE "\"url\": *\"https://${1//./\\.}/" <<< "$listed"; then
      keep_targets reopen "$listed"; say "Jollity's page is up in the app again"; return 0
    fi
    sleep 2
  done
  say "Jollity's page was not up in the app $2 s after it was opened again; the play lab starts anyway"
}
device_state() {
  {
    echo "at $(date -u +%H:%M:%S)Z"
    # The emulator itself can be what is gone (Paseo game 385, 30 November 2026: every question below came back
    # empty, and the job's own end could not reach the emulator's console): is it still a device to adb, is its
    # process alive on the runner, did the runner's kernel kill it or see it crash, and when did the device last log.
    echo "adb devices: $(adb devices 2>/dev/null | sed 1d | tr '\t' ' ' | tr '\n' ';' || true)"
    echo "emulator processes on the runner: $(pgrep -f 'qemu-system|emulator.*-avd' 2>/dev/null | tr '\n' ' ' || true)"
    echo "runner memory: $(free -m 2>/dev/null | sed -n 2p | tr -s ' ' || true)"
    echo "runner kernel, about the emulator or memory:"
    { sudo -n dmesg -T 2>/dev/null || dmesg -T 2>/dev/null || true; } | grep -iE 'qemu|emulator|oom|out of memory|killed process|segfault|general protection|trap' | tail -20 | cut -c1-300 || true
    echo "the device log's last line: $(tail -1 "$device_log" 2>/dev/null | cut -c1-18 || true)"
    echo "the device log's last 40 lines that are not the app's own (no page console, no network address):"
    grep -v 'INFO:CONSOLE' "$device_log" 2>/dev/null | grep -vE '([0-9]{1,3}\.){3}[0-9]{1,3}' | grep -vE 'rendererId=|content=|MessageSaved' | { if [ -n "${app_pid:-}" ]; then grep -vE "^[0-9-]+ +[0-9:.]+ +${app_pid} " ; else cat; fi; } | tail -40 | cut -c1-240 || true
    echo "app process: $(ask_device shell pidof "$package" 2>/dev/null | tr -d '\r' || true)"
    echo "in front: $(ask_device shell dumpsys activity activities 2>/dev/null | grep -m1 -E 'topResumedActivity|mResumedActivity' | tr -d '\r' | cut -c1-200 || true)"
    echo "device load: $(ask_device shell cat /proc/loadavg 2>/dev/null | tr -d '\r' || true); runner load: $(cut -d' ' -f1-3 /proc/loadavg 2>/dev/null || true)"
    echo "memory: $(ask_device shell cat /proc/meminfo 2>/dev/null | grep -E '^(MemTotal|MemAvailable)' | tr -d '\r' | tr -s ' ' | tr '\n' ' ' || true)"
    echo "device log, $(wc -l < "$device_log" | tr -d ' ') lines kept on the runner; its lines about a crash, a kill, a hang or the renderer:"
    grep -E 'FATAL EXCEPTION|AndroidRuntime|ANR in|Not responding|has died|lowmemorykiller|Killing [0-9]+:|Fatal signal|DEBUG   :|OutOfMemory|Renderer|renderer|render process|GPU process|[Ww]eb[Vv]iew.*(crash|gone|kill|died)|Input dispatching timed out|Skipped [0-9]{3,} frames' "$device_log" \
      | grep -v 'INFO:CONSOLE' | grep -vE '([0-9]{1,3}\.){3}[0-9]{1,3}' | grep -vE 'rendererId=|content=|MessageSaved' | cut -c1-300 | tail -300 || true
  } > "$out/device-state.txt" 2>&1
  say "device state after the failed game: $(sed -n 2,3p "$out/device-state.txt" | tr '\n' ';' | cut -c1-260)"
}

# The sign-up on film, in segments of at most three minutes (screenrecord's limit), from the game lab's start until 14
# minutes before the game: the sign-up has nine minutes and is over by then, and no other person is on her screen
# before the game begins. The film stays on the device until the sign-up's outcome is known.
film_dir="${RUNNER_TEMP:-$(mktemp -d)}/signup-film"; recorder_pid=""
start_signup_film() {
  [[ "${SIGNUP_VIDEO:-on}" == on ]] || return 0
  local film_until=$(( play_time - 840 ))
  ( n=0
    while :; do
      rest=$(( film_until - $(date -u +%s) )); (( rest > 5 )) || break
      n=$(( n + 1 )); limit=$(( rest < 180 ? rest : 180 ))
      adb -s "$serial" shell screenrecord --time-limit "$limit" --size 540x1110 --bit-rate 1000000 "/sdcard/signup-$n.mp4" > /dev/null 2>&1 || break
    done ) & recorder_pid=$!
  say "filming the sign-up until $(at "$film_until") UTC (kept only if it fails)"
}
stop_signup_film() {
  [[ -n "$recorder_pid" ]] || return 0
  kill "$recorder_pid" 2>/dev/null || true
  # SIGINT lets screenrecord finish the file it is writing.
  ask_device shell pkill -INT screenrecord > /dev/null 2>&1 || true
  sleep 3; recorder_pid=""
}
drop_signup_film() { ask_device shell 'rm -f /sdcard/signup-*.mp4' > /dev/null 2>&1 || true; }
# The app's own device-log lines, kept on EVERY run, pass or fail (6 Dec 2026: a rehearsal that showed the username
# failure in Jollity's log kept none of the app's lines, because they were kept only after a failed sign-up). Its
# lines of host calls (truapi.*: auth, core, tracing), the pages' and the worker's console (ProductWebChromeClient,
# chromium), chain health, crashes, and its other lines by its process; never its raw socket log (WsConnectionLogger:
# chain and statement traffic, other players' keys in hex, which the account redaction does not catch), never a line
# with a network address (IPv4 or IPv6) or an ICE candidate, never a chat line. Up to the last 100000 lines (8 Dec
# 2026: the 6000 it kept before held only a game lab's last six minutes, 17:00 to 17:05 in game 408).
app_lines() { # <device log> <the app's process id, or empty>
  local pid="${2:-}"
  grep -E "truapi|ProductWebChromeClient|INFO:CONSOLE|chromium|ChainHealth|AndroidRuntime|FATAL|ANR in|[Ii]dentity|[Ll]ogin|[Uu]ser[Ii]d|[Uu]sername|[Cc]onsent|[Pp]ersonhood|RingVrf|[Pp]roof|peopl\.|[Jj]wt|[Ii]ntegrity${pid:+|^[0-9-]+ +[0-9:.]+ +${pid} }" "$1" 2>/dev/null \
    | grep -v WsConnectionLogger | grep -vE '([0-9]{1,3}\.){3}[0-9]{1,3}' \
    | grep -viE '([0-9a-f]{1,4}:){3,7}[0-9a-f]{0,4}|candidate|rendererId=|content=|MessageSaved' | cut -c1-400 | tail -100000 || true
}
# The log from Jollity's first opening until the game lab (a game run) or the end (a rehearsal): Jollity asks the app
# for her username and makes its TURN proof when it opens.
early_kept=0
stop_early_log() {
  (( early_kept == 0 )) || return 0
  early_kept=1
  kill "${early_logcat_pid:-}" 2>/dev/null || true
  { echo "from Jollity's first opening to $( [[ "$mode" == game ]] && echo "the game lab" || echo "the end of the rehearsal"): the app's own lines"
    app_lines "$early_log" "$(ask_device shell pidof "$package" 2>/dev/null | tr -d '\r' || true)"
  } > "$out/device-log-early.txt"
  say "kept the app's own device-log lines from Jollity's first opening: $(($(wc -l < "$out/device-log-early.txt") - 1))"
}
# The game lab's log, whatever its outcome.
keep_game_log() {
  { echo "the game lab: the app's own lines (its process at the lab's start: ${app_pid:-none}; at the end: $(ask_device shell pidof "$package" 2>/dev/null | tr -d '\r' || true))"
    app_lines "$device_log" "${app_pid:-}"
  } > "$out/device-log-game.txt"
  say "kept the app's own device-log lines of the game lab: $(($(wc -l < "$out/device-log-game.txt") - 1))"
}
# Whom she met, from the app's own log: a check on the lab's count (flow-rules.ts), which reads the waiting room's
# "Connected to N" and the debug sheet's last 250 entries. Under a load test the sheet overflows between reads and the
# waiting room can say "Blocked" until the start, so the lab counted 0 where this log had first decoded video
# (Jollity's round-link stage=first-video: getStats framesDecoded > 0) from 9 co-players (Paseo game 454). Reads only.
device_log_meeting() {
  local log="$out/device-log-game.txt" ice video rounds backlog line
  [[ -s "$log" ]] || return 0
  ice=$({ grep -oE '\[jollity-rtc\] ice [^ ]+ connected' "$log" || true; } | sort -u | wc -l | tr -d ' ')
  video=$({ grep -oE 'round-link stage=first-video round=[0-9]+ peer=[^ ]+' "$log" || true; } | { grep -oE 'peer=[^ ]+' || true; } | sort -u | wc -l | tr -d ' ')
  rounds=$({ grep -oE 'round-link stage=first-video round=[0-9]+ peer=[^ ]+' "$log" || true; } | sort -u \
    | awk '{ split($3, r, "="); n[r[2]]++ } END { for (k = 1; k <= 20; k++) if (k in n) printf "%sround %s: %s", (s++ ? ", " : ""), k, n[k] }')
  backlog=$(grep -c 'backed up in the decoder' "$log" || true)
  line="the app's own log: ICE connected to $ice co-players, first decoded video from $video${rounds:+ ($rounds)}, $backlog lines of frames backed up in the decoder"
  say "$line"
  [[ -z "${GITHUB_STEP_SUMMARY:-}" ]] || printf '### Whom she met, from the phone'"'"'s own log\n\n%s\n\n' "$line" >> "$GITHUB_STEP_SUMMARY"
}
# After a failed sign-up, before anything else changes the screen: what the phone shows outside the page (text), and
# the film of the minutes before the game (no other person on her screen yet).
signup_evidence() {
  say "the sign-up failed: keeping the native screen and the sign-up film"
  ask_device shell uiautomator dump /sdcard/signup-screen.xml > /dev/null 2>&1 || true
  ask_device exec-out cat /sdcard/signup-screen.xml > "$out/signup-screen.xml" 2>/dev/null || true
  [[ -s "$out/signup-screen.xml" ]] || echo "uiautomator gave no dump of the screen" > "$out/signup-screen.xml"
  mkdir -p "$film_dir"
  for file in $(ask_device shell 'ls /sdcard/signup-*.mp4' 2>/dev/null | tr -d '\r'); do
    ask_device pull "$file" "$film_dir/" > /dev/null 2>&1 || true
  done
  drop_signup_film
  say "sign-up film: $(find "$film_dir" -name '*.mp4' | wc -l | tr -d ' ') segment(s), $(du -sh "$film_dir" 2>/dev/null | cut -f1)"
}

codec_caps | tee "$out/codec-caps.txt"

status=0
if [[ "$mode" == game ]]; then
  # The page is read once before the wait, so that a phone that cannot be read fails now and not at game time.
  run_lab rehearsal lab/previewnet-poc/phone-permissions.feature lab/previewnet-poc/phone-rehearsal.feature || { say "the rehearsal failed: no game run"; status=1; }
  if (( status == 0 )); then
    left=$(seconds_to "$play_time"); wait=$(( left - 1500 ))
    (( left >= 480 )) || { say "only $(( left / 60 )) minutes to the game after the setup: too late to sign up"; status=1; }
    if (( status == 0 )); then
      if (( wait > 0 )); then say "waiting $(( wait / 60 )) minutes, to 25 minutes before the game"; sleep "$wait"; fi
      # The device's own log of the game stays on the runner. A page that stops answering (Paseo game 374,
      # 26 November 2026: quiet right after the game) leaves no word in the lab's reports of whether the app died,
      # was killed or hung; device_state below takes the lines that say so, and nothing else, into the artifact.
      device_log="${RUNNER_TEMP:-$(mktemp -d)}/device.log"
      stop_early_log
      adb -s "$serial" logcat -c 2>/dev/null || true
      app_pid="$(adb -s "$serial" shell pidof "$package" 2>/dev/null | tr -d '\r' || true)"
      adb -s "$serial" logcat -v threadtime > "$device_log" 2>/dev/null & logcat_pid=$!
      start_signup_film
      if (( notified )); then
        # Three parts, because the app may replace Jollity's page while the phone sleeps and product-lab's page follows
        # one page only: the sign-up lab; the phone asleep until the game's reminder, its tap and the verdict
        # (notified-join.mts, outside product-lab); then a lab that takes Jollity as the tap left it and plays. Her game
        # account goes from the first lab to the last in a file that stays on the runner.
        account_file="${RUNNER_TEMP:-$(mktemp -d)}/notified-account.txt"; rm -f "$account_file"
        PREVIEWNET_POC_ACCOUNT_OUT="$account_file" run_lab signup lab/previewnet-poc/phone-sign-up.feature || status=$?
        stop_signup_film
        if grep -qE '✗ .*registers for the game' "$out/lab-signup.log" 2>/dev/null; then signup_evidence; else drop_signup_film; fi
        if (( status == 0 )); then
          say "she leaves Jollity; the phone sleeps until the game calls her"
          node --import tsx lab/previewnet-poc/ci/notified-join.mts "$serial" "$package" dim2.paseo "$play_time" "$out/notified.json" 2>&1 | tee "$out/notified.log" || status=$?
          # A page that gave up on the host stays so (Previewnet, 9 December 2026; Paseo game 416): the play lab could do
          # nothing with it. notified-join.mts ends its watch at the line, 30 s before the start, on such a page, or when
          # the tap took her out of the app (game 426), and the verdict is taken; a person would now close the app and
          # open it again, so the game is still played. So whenever the watch did not see her in the game, whatever
          # kept her out, and when it could not run at all.
          if ! grep -q '"inGameMs"' "$out/notified.json" 2>/dev/null; then
            say "the tap did not take her into the game: closing the app and opening Jollity again for the play lab"
            adb -s "$serial" shell am force-stop "$package"; sleep 2
            adb -s "$serial" shell am start -W -a android.intent.action.VIEW -d 'polkadotapp://dim2.paseo' -p "$package" > /dev/null 2>&1 || true
            wait_jollity_page dim2.paseo 45
          fi
          # The play lab opens Jollity seconds before the game, when its page goes straight into the game's room and no
          # home shows her account (Paseo games 423 and 424): product-lab takes the account the sign-up lab handed over,
          # declared, and the phone lab's reader of the home stands down where one is handed over (phone-account.ts).
          handed=""; [[ -s "$account_file" ]] && handed=$(tr -d '[:space:]' < "$account_file")
          play=0
          PREVIEWNET_POC_ACCOUNT_IN="$account_file" PRODUCT_LAB_LIVE_ACCOUNTS="${handed:+Pat=$handed}" run_lab game lab/previewnet-poc/phone-notified-play.feature || play=$?
          # Games 444 and 445: after the reopen the lab took a page of Jollity's that was not a secure context, so the
          # page had no camera and the play step failed in its first second, while the game had not started or had
          # just started. Once more, then, on the page as it is by now, while there is still time to come into the
          # game (the play step gives four minutes after the start); the first attempt's log and report are kept.
          if (( play != 0 )) && grep -q "reading 'getUserMedia'" "$out/lab-game.log" 2>/dev/null && (( $(date -u +%s) < play_time + 90 )); then
            keep_targets after-first-play "$(webview_targets)"
            say "the play lab found Jollity's page without a camera (a page not yet loaded, as in games 444 and 445): once more"
            mv "$out/lab-game.log" "$out/lab-game-first.log"
            rm -rf "$out/report-game-first"; [[ -d "$out/report-game" ]] && mv "$out/report-game" "$out/report-game-first"
            play=0
            PREVIEWNET_POC_ACCOUNT_IN="$account_file" PRODUCT_LAB_LIVE_ACCOUNTS="${handed:+Pat=$handed}" run_lab game lab/previewnet-poc/phone-notified-play.feature || play=$?
          fi
          (( play == 0 )) || status=$play
        fi
      else
        run_lab game "${features[@]}" || status=$?
        stop_signup_film
        if grep -qE '✗ .*registers for the game' "$out/lab-game.log" 2>/dev/null; then signup_evidence; else drop_signup_film; fi
      fi
      (( status == 0 )) || device_state
      kill "$logcat_pid" 2>/dev/null || true
      keep_game_log
      device_log_meeting || true
      # A play step that failed because the emulator sent no video (Paseo game 428): its H264 encoder did not start and
      # the links agreed on H264 alone, so there was no codec to fall back to. The job names that case next to the
      # step's own error (codec-check.mts); the step's result stays.
      (( status == 0 )) || node --import tsx lab/previewnet-poc/ci/codec-check.mts "$out/device-log-game.txt" "$out/lab-game.log" || true
      # The second half of the whole flow: the same person on the same phone opens Scarcity, which lists the
      # items her book held after the game (scarcity-steps.ts). Only when the game lab wrote what the book held.
      if [[ -s "$out/pieces.json" ]]; then
        run_scarcity || status=$?
      else say "the game lab wrote no book: no Scarcity lab"; fi
    fi
  fi
else
  run_lab rehearsal "${features[@]}" || status=$?
fi

# Text only leaves the runner: no screenshot, no video, and the reports without their pictures.
taken=$(find "$out" .product-lab lab/previewnet-poc/.product-lab -type f -newer "$started" \( -name '*.png' -o -name '*.jpg' -o -name '*.jpeg' -o -name '*.mp4' -o -name '*.webm' \) 2>/dev/null | wc -l | tr -d ' ')
say "pictures or videos the run wrote: $taken (expected 0)"
find "$out" -type f \( -name '*.png' -o -name '*.jpg' -o -name '*.jpeg' -o -name '*.mp4' -o -name '*.webm' -o -name 'report.html' \) -delete 2>/dev/null || true
# The report is product-lab-test.json; any JSON a report folder holds is gone through, whatever it is called.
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
mkdir -p "$out/console"; cp .product-lab/previewnet-poc/run-*/console/*.log "$out/console/" 2>/dev/null || true
left=$(find "$out" -type f \( -name '*.png' -o -name '*.jpg' -o -name '*.jpeg' -o -name '*.mp4' -o -name '*.webm' \) 2>/dev/null | wc -l | tr -d ' ')
say "pictures or videos in what is uploaded: $left"
# The one film that may leave the runner, after the guard above: the failed sign-up's minutes before the game.
if compgen -G "$film_dir/*.mp4" > /dev/null; then
  mkdir -p "$out/signup-film"; cp "$film_dir"/*.mp4 "$out/signup-film/"
  say "the failed sign-up's film is uploaded too: $(ls "$out/signup-film" | tr '\n' ' ')"
fi
stop_early_log
# What the labs found and did not fail for (a game in which nobody reached her) is raised on the run, also a green one.
bash lab/previewnet-poc/ci/raise-warnings.sh "$out/warnings.txt" || true
say "finished with status $status as $username"
exit "$status"
