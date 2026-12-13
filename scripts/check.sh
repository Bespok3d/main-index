#!/usr/bin/env bash
# SPDX-FileCopyrightText: Copyright (C) 2026 unlucio and the Bespok3d contributors
# SPDX-License-Identifier: AGPL-3.0-or-later
# The published index's own gate. main-index carries no application code: it is the assembled index
# plus the scripts that assemble, sign and verify it, so its gate is those scripts' tests plus the
# workspace-wide detectors. Exits non-zero on any failure.
set -uo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
# The shared gate helpers and the detectors that enforce a workspace-wide rule come from the
# @bespok3d/tooling dev dependency pinned in package.json. This is the only line that knows where they are.
B3D_TOOLING="${B3D_TOOLING:-$(cd "$REPO_ROOT" && npx --no-install b3d-tooling-path 2> /dev/null)}"
if [ ! -f "$B3D_TOOLING/gate-lib.sh" ]; then
    echo "The shared gate helpers are missing: @bespok3d/tooling is not installed." >&2
    echo "Run this once from the repo root, then try again:" >&2
    echo "  npm ci --ignore-scripts" >&2
    exit 1
fi
# shellcheck source=/dev/null
. "$B3D_TOOLING/gate-lib.sh"

cd "$REPO_ROOT" || exit 1

echo ""
echo "main-index gate"

run_check "list ref urls"   node --test scripts/list-ref-url.test.mjs
run_check "assemble"        node --test scripts/assemble.test.mjs
run_check "assemble signing" node --test scripts/assemble-sign.test.mjs
run_check "verify index"    node --test scripts/verify-index.test.mjs
run_check "verify lists"    node --test scripts/verify-lists.test.mjs
run_check "verify adapter"  node --test scripts/verify-adapter.test.mjs
run_check "assemble workflow" node --test scripts/assemble-workflow.test.mjs
run_check "resign workflow" node --test scripts/resign-workflow.test.mjs
run_check "publish index workflow" node --test scripts/publish-index-workflow.test.mjs
run_check "release rehearsal" node --test scripts/release-rehearsal.test.mjs
run_check "release kind" node --test scripts/release-kind.test.mjs
run_check "register action" node --test scripts/register-atoms-action.test.mjs
run_check "register atoms"  node --test scripts/register-atoms.test.mjs
run_check "list signer"    node --test scripts/list-signer.test.mjs
run_check "submission check"    node --test scripts/verify-submission.test.mjs
run_check "org release check"   node --test scripts/submission-org.test.mjs
run_check "submission workflow" node --test scripts/submission-workflow.test.mjs
run_check "submission version"  node --test scripts/submission-version.test.mjs
run_check "submission package"  node --test scripts/submission-package.test.mjs
run_check "github api fetch"   node --test scripts/github-api-fetch.test.mjs

workflow_pinning_check "$REPO_ROOT"
# The atoms and lists carry the plugin descriptions users read in the app, so RULE ZERO covers the
# index data, not just the scripts.
em_dash_check "$REPO_ROOT/scripts" "$REPO_ROOT/atoms" "$REPO_ROOT/lists" \
    "$REPO_ROOT/index.json" "$REPO_ROOT/README.md" "$REPO_ROOT/CONTRIBUTING.md" \
    "$REPO_ROOT/keys/README.md" "$REPO_ROOT/CHANGELOG.md"
shellcheck_repo "$REPO_ROOT/scripts"

gate_summary || exit 1
