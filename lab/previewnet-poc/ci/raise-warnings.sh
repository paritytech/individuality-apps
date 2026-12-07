#!/usr/bin/env bash
# Copyright 2026 Parity Technologies (UK) Ltd.
# SPDX-License-Identifier: GPL-3.0-or-later

# The lab's warnings, raised on the run: what a step found and does not fail for, written one per line to
# PREVIEWNET_POC_WARNINGS_OUT (play-steps.ts: a game in which nobody reached her, amber since 7 December 2026). Each
# line becomes a warning annotation on the run and a line of its summary, so that a green run still says it. The run's
# page is public: other players' accounts are taken out as in the lab's lines of the run's log.
#
#   raise-warnings.sh <warnings file>     nothing to do when the file is missing or empty
set -euo pipefail
file="${1:?warnings file}"
[[ -s "$file" ]] || exit 0
while IFS= read -r line || [[ -n "$line" ]]; do
  [[ -n "$line" ]] || continue
  line="$(printf '%s' "$line" | sed -E 's/(^|[^1-9A-HJ-NP-Za-km-z])5[1-9A-HJ-NP-Za-km-z]{9,47}/\1player-…/g' | cut -c1-700)"
  # A workflow command's message escapes %, CR and LF; one line has neither of the latter.
  printf '::warning title=Jollity bot warning::%s\n' "${line//%/%25}"
  if [[ -n "${GITHUB_STEP_SUMMARY:-}" ]]; then printf -- '- ⚠️ %s\n' "$line" >> "$GITHUB_STEP_SUMMARY"; fi
done < "$file"
