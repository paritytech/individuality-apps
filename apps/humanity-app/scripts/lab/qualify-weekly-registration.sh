#!/usr/bin/env bash
# Copyright 2026 Parity Technologies (UK) Ltd.
# SPDX-License-Identifier: GPL-3.0-or-later
# Run the owned-fork feature while the repository's Product Lab support is on a separate branch.
set -euo pipefail
umask 077
: "${LAB_REPO:?absolute path to the test branch, with npm ci already run}"
: "${PRODUCT_LAB_CACHE_DIR:?absolute path to a prepared Engine cache with a verified Paseo bundle}"
: "${LAB_RUN_DIR:?new private directory for this qualification}"
[[ "$LAB_REPO" = /* && "$LAB_RUN_DIR" = /* && "$PRODUCT_LAB_CACHE_DIR" = /* ]]
[[ "$(node -p 'process.versions.node.split(".")[0]')" = 24 ]]
lane=${1:-first-game}
case "$lane" in
  first-game) config=lab.weekly-registration.config.ts; setup=fast ;;
  two-games)
    : "${LAB_JOLLITY_BUILD:?absolute path to the candidate Jollity static build}"
    [[ "$LAB_JOLLITY_BUILD" = /* && -f "$LAB_JOLLITY_BUILD/index.html" ]]
    config=lab.two-game-registration.config.ts; setup=full ;;
  *) echo "Unknown qualification: $lane" >&2; exit 2 ;;
esac
mkdir "$LAB_RUN_DIR"
cd "$LAB_RUN_DIR"
support=b2cb02ed9fdf9af14997a35e8d8ccbd6ca2dd157
support_repo=${LAB_SUPPORT_REPO:-$LAB_REPO}
if ! git -C "$support_repo" cat-file -e "$support^{commit}" 2>/dev/null; then
  git -C "$support_repo" fetch --no-tags origin "$support"
fi
git -C "$support_repo" archive "$support" lab apps/humanity-app/lab apps/humanity-app/scripts/lab | tar -xf -
if [[ "$lane" = two-games ]]; then
  # One host data directory per player, its apps opened in turn: Jollity reads the key Humanity kept.
  git apply "$LAB_REPO/apps/humanity-app/scripts/lab/one-host-state-per-player.patch"
  export LAB_ONE_HOST_STATE_PER_PLAYER=1
  # Humanity's deployed grant to Jollity (HUMANITY_TRUSTED_PRODUCTS); the forked snapshot predates it.
  export LAB_PRODUCT_CONFIGS="$LAB_REPO/apps/humanity-app/scripts/lab/peopl.paseo.product-config.json"
fi
echo '{"private":true,"type":"module","dependencies":{"@parity/product-lab":"0.7.0"}}' > package.json
npm install --no-audit --no-fund --ignore-scripts
python3 - <<'PY'
from pathlib import Path
import json, os
root = Path.cwd()
repo = Path(os.environ['LAB_REPO'])
for name in ('packages', 'scripts'):
    (root / name).symlink_to(repo / name)
for name in ('src', 'assets', 'index.html', 'vite.config.ts', 'package.json', 'tsconfig.json'):
    (root / 'apps/humanity-app' / name).symlink_to(repo / 'apps/humanity-app' / name)
# Resolve the support tree's imports from the checkout's locked packages.
(root / 'lab/node_modules').symlink_to(repo / 'node_modules')
for entry in (repo / 'node_modules').iterdir():
    if entry.name.startswith('@') or entry.name == '.bin':
        target = root / 'node_modules' / entry.name
        target.mkdir(exist_ok=True)
        pairs = [(dep, target / dep.name) for dep in entry.iterdir()]
    elif entry.name.startswith('.'):
        continue
    else:
        pairs = [(entry, root / 'node_modules' / entry.name)]
    for dep, dest in pairs:
        if not dest.exists() and not dest.is_symlink():
            dest.symlink_to(dep)
# Serve the actual branch with its own React and Vite dependency tree.
app = root / 'lab/shared/scenario-app.ts'
source = app.read_text()
before = "args: ['run', 'dev'"
assert source.count(before) == 1
app.write_text(source.replace(before, "args: ['--prefix', " + json.dumps(str(repo)) + ", 'run', 'dev'"))
PY
cp "$LAB_REPO/apps/humanity-app/$config" apps/humanity-app/
if [[ "$lane" = two-games ]]; then
  mkdir -p apps/jollity-app
  ln -s "$LAB_JOLLITY_BUILD" apps/jollity-app/out
  cp "$LAB_REPO"/apps/humanity-app/lab/scenarios/two-game* apps/humanity-app/lab/scenarios/
else
  cp "$LAB_REPO"/apps/humanity-app/lab/scenarios/first-game-tabs.* apps/humanity-app/lab/scenarios/
fi
PRODUCT_LAB_FORK_BUNDLE=keep HUMANITY_SCENARIOS_SETUP="$setup" node_modules/.bin/product-lab test \
  --own-lab --config "apps/humanity-app/$config" --report-dir "$LAB_RUN_DIR/results"
