#!/usr/bin/env bash
# Copyright 2026 Parity Technologies (UK) Ltd.
# SPDX-License-Identifier: GPL-3.0-or-later

# The `testnet` label gives one pull request the release name on previewnet.
# Reads REPO, PR_NUMBER and GH_TOKEN.
#
#   take   removes the label from every other pull request, closed ones too,
#          since a reopened one would bring it back.
#   check  prints held=1 when the pull request has the label now. A run can wait
#          behind another publish while the label moves, so the labels in its
#          event may be out of date.
set -euo pipefail

case "${1:-}" in
  take)
    OTHERS=$(gh api --paginate "repos/${REPO}/issues?labels=testnet&state=all&per_page=100" \
      --jq ".[] | select(.pull_request and .number != ${PR_NUMBER}) | .number")
    for other in $OTHERS; do
      gh api -X DELETE "repos/${REPO}/issues/${other}/labels/testnet" --silent
      echo "Removed the testnet label from pull request ${other}."
    done
    ;;
  check)
    HELD=$(gh api "repos/${REPO}/pulls/${PR_NUMBER}" --jq 'if any(.labels[]; .name == "testnet") then "1" else "" end')
    echo "held=${HELD}"
    ;;
  *)
    echo "usage: testnet-label.sh take|check" >&2
    exit 2
    ;;
esac
