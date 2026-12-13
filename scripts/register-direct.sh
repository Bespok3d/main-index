#!/usr/bin/env bash
# SPDX-FileCopyrightText: Copyright (C) 2026 unlucio and the Bespok3d contributors
# SPDX-License-Identifier: AGPL-3.0-or-later
# Register an org repository's built atoms in Bespok3d/main-index through a pull request. The
# register-atoms action runs this when submission is direct. A candidate pull request into dev waits
# for a maintainer. A Live pull request into main is merged here, and only once the trusted submission
# check has passed on it, so no release changes the main catalog unchecked and no human step is added.
# Environment:
#   GH_TOKEN            MAIN_INDEX_TOKEN: contents write and pull requests write on Bespok3d/main-index
#   B3D_RELEASE_KIND    live goes to main, prerelease and draft to dev
#   B3D_SELECTED_IDS    space-separated atom IDs this release registers
#   B3D_ATOMS_DIR       the builder's output dir holding the *.atom.json files
#   GITHUB_REPOSITORY, GITHUB_RUN_ID, GITHUB_RUN_ATTEMPT  set by the runner
set -euo pipefail
shopt -s nullglob

readonly UPSTREAM=Bespok3d/main-index
readonly SUBMISSION_CHECK=submission
# The submission check runs as a GitHub Actions job; only that app's result counts.
readonly GITHUB_ACTIONS_APP_ID=15368
# The check installs the index tooling and downloads every package it verifies, so it gets fifteen
# minutes to report.
readonly CHECK_ATTEMPTS=90
readonly CHECK_PAUSE_SECONDS=10
script_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=/dev/null
source "$script_dir/git-token-auth.sh"

# The newest submission check on the commit: its conclusion once it has finished, nothing before.
submission_conclusion() {
    local head_sha="$1"
    gh api "repos/${UPSTREAM}/commits/${head_sha}/check-runs?check_name=${SUBMISSION_CHECK}&app_id=${GITHUB_ACTIONS_APP_ID}" \
        --jq '.check_runs | max_by(.id) | if . == null or .status != "completed" then "" else .conclusion end'
}

wait_for_submission_check() {
    local head_sha="$1" attempt conclusion
    for attempt in $(seq 1 "$CHECK_ATTEMPTS"); do
        conclusion="$(submission_conclusion "$head_sha")" || {
            echo "the submission check cannot be read from GitHub" >&2
            return 1
        }
        [ "$conclusion" = success ] && return 0
        [ -z "$conclusion" ] || { echo "the submission check ended ${conclusion}" >&2; return 1; }
        echo "waiting for the submission check (attempt ${attempt})"
        sleep "$CHECK_PAUSE_SECONDS"
    done
    echo "the submission check did not report within $((CHECK_ATTEMPTS * CHECK_PAUSE_SECONDS)) seconds" >&2
    return 1
}

merge_checked() {
    local pull_request="$1" head_sha="$2"
    wait_for_submission_check "$head_sha" &&
        gh pr merge "$pull_request" --repo "$UPSTREAM" --merge --match-head-commit "$head_sha" --delete-branch
}

# A release that did not merge closes its pull request and branch, so a rerun of the release opens a
# clean one instead of a second one beside it, and the stale one cannot be merged later by hand.
merge_when_checked() {
    local pull_request="$1" head_sha
    head_sha="$(git rev-parse HEAD)"
    merge_checked "$pull_request" "$head_sha" && return 0
    gh pr close "$pull_request" --repo "$UPSTREAM" --delete-branch \
        --comment "Closed by its release, which could not merge it: see the release's run log." ||
        echo "could not close ${pull_request}" >&2
    echo "not merged: see ${pull_request}" >&2
    return 1
}

main() {
    local atoms repo_name index_branch branch_kind branch pull_request
    atoms=("$B3D_ATOMS_DIR"/*.atom.json)
    [ ${#atoms[@]} -gt 0 ] || { echo "no *.atom.json in ${B3D_ATOMS_DIR}; nothing to register" >&2; exit 1; }
    repo_name="${GITHUB_REPOSITORY##*/}"
    index_branch=dev
    branch_kind=candidate
    if [ "$B3D_RELEASE_KIND" = live ]; then
        index_branch=main
        branch_kind=release
    fi
    branch="${branch_kind}/${repo_name}-${GITHUB_RUN_ID}-${GITHUB_RUN_ATTEMPT}"
    use_git_token "$GH_TOKEN"
    # Global, not local: the EXIT trap runs after main has returned.
    scratch="$(mktemp -d)"
    trap 'rm -rf "$scratch"' EXIT
    git clone --branch "$index_branch" "https://github.com/${UPSTREAM}.git" "$scratch/main-index"
    read -r -a selected_ids <<< "$B3D_SELECTED_IDS"
    node "$script_dir/register-atoms.mjs" "$B3D_ATOMS_DIR" "$scratch/main-index/atoms" "$B3D_RELEASE_KIND" "${selected_ids[@]}"
    cd "$scratch/main-index"
    git switch -c "$branch"
    git config user.name "bespok3d-bot"
    git config user.email "bot@bespok3d.local"
    git add atoms/
    if git diff --cached --quiet; then
        echo "atoms unchanged; nothing to register"
        exit 0
    fi
    git commit -m "update atoms from ${repo_name}"
    git push -u origin "$branch"
    if [ "$index_branch" = dev ]; then
        gh pr create --repo "$UPSTREAM" --base dev --head "$branch" \
            --title "Candidate atoms from ${repo_name}" \
            --body "Merge to assemble the signed dev catalog for Staging."
        exit 0
    fi
    pull_request="$(gh pr create --repo "$UPSTREAM" --base main --head "$branch" \
        --title "Release atoms from ${repo_name}" \
        --body "Live release of ${repo_name}. Merged by its release once the submission check passes.")"
    merge_when_checked "$pull_request"
}

main "$@"
