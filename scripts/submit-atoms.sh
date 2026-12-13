#!/usr/bin/env bash
# SPDX-FileCopyrightText: Copyright (C) 2026 unlucio and the Bespok3d contributors
# SPDX-License-Identifier: AGPL-3.0-or-later
# Submit a contributor's built atoms to Bespok3d/main-index as a pull request from the contributor's
# own fork. The register-atoms action runs this when submission is pull-request; nothing here holds a
# token that can write upstream. Environment:
#   GH_TOKEN                the contributor's token (classic, public_repo and workflow scopes)
#   B3D_RELEASE_KIND        live goes to main, prerelease to dev; the action refuses draft
#   B3D_SELECTED_IDS        space-separated atom IDs this release submits
#   B3D_ATOMS_DIR           the builder's output dir holding the *.atom.json files
#   B3D_PUBLISHER_KEY_FILE  optional armored public key to add to the key bucket
#   GITHUB_REPOSITORY       the contributor's source repository, owner/name
set -euo pipefail
shopt -s nullglob

readonly UPSTREAM=Bespok3d/main-index
# GitHub creates a fork asynchronously and documents up to five minutes before its git objects can be
# reached, so the first push to a new fork is retried for that long.
readonly PUSH_ATTEMPTS=30
readonly PUSH_PAUSE_SECONDS=10
# $endCursor is a GraphQL variable that gh fills while paginating, not a shell expansion.
# shellcheck disable=SC2016
readonly FORKS_QUERY='query($endCursor: String) { viewer { repositories(first: 100, isFork: true, ownerAffiliations: OWNER, after: $endCursor) { nodes { nameWithOwner parent { nameWithOwner } } pageInfo { hasNextPage endCursor } } } }'
script_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=/dev/null
source "$script_dir/git-token-auth.sh"

# The fork can carry any name, so it is found by its parent, not guessed as <login>/main-index.
existing_fork() {
    gh api graphql --paginate -f query="$FORKS_QUERY" \
        --jq ".data.viewer.repositories.nodes[] | select(.parent.nameWithOwner == \"${UPSTREAM}\") | .nameWithOwner" | sed -n 1p
}

create_fork() {
    gh api --method POST "repos/${UPSTREAM}/forks" -F default_branch_only=true --jq .full_name
}

require_upstream_parent() {
    local fork_repo="$1"
    [ "$(gh api "repos/${fork_repo}" --jq .parent.full_name)" = "$UPSTREAM" ] || { echo "${fork_repo} is not a fork of ${UPSTREAM}" >&2; return 1; }
}

# One branch per source repository, release kind and set of atoms, so a rerun or a newer release of the
# same atoms updates the pull request already open instead of opening another.
submission_branch() {
    local sorted_ids
    sorted_ids="$(tr ' ' '\n' <<< "$B3D_SELECTED_IDS" | sed '/^$/d' | sort | paste -sd- -)"
    echo "atom-submission/${GITHUB_REPOSITORY//\//-}-${B3D_RELEASE_KIND}-${sorted_ids}"
}

# A key already in the bucket is only ever replaced by a maintainer. Keys are compared by fingerprint,
# so the same key exported again with other armor headers still matches.
add_publisher_key() {
    local key_file="$1" owner bucket_key key_fingerprint
    [ -n "$key_file" ] || return 0
    owner="$(tr '[:upper:]' '[:lower:]' <<< "${GITHUB_REPOSITORY%%/*}")"
    bucket_key="$(node scripts/bucket-key-path.mjs "$owner")"
    key_fingerprint="$(node scripts/key-fingerprint.mjs "$key_file")"
    if [ -e "$bucket_key" ]; then
        [ "$(node scripts/key-fingerprint.mjs "$bucket_key")" = "$key_fingerprint" ] || { echo "${bucket_key} already holds a different key; ask a maintainer to replace it" >&2; return 1; }
        return 0
    fi
    cp "$key_file" "$bucket_key"
}

# Only a fork this run just created can still be unreachable, so only then is a failed push retried.
push_branch() {
    local branch="$1" push_attempts="$2" attempt existing_head
    for attempt in $(seq 1 "$push_attempts"); do
        existing_head="$(git ls-remote contributor "refs/heads/${branch}" 2> /dev/null | cut -f1)" || existing_head=""
        git push "--force-with-lease=refs/heads/${branch}:${existing_head}" contributor "HEAD:refs/heads/${branch}" && return 0
        [ "$attempt" = "$push_attempts" ] && break
        echo "push to the new fork failed; it may still be getting created (attempt ${attempt})"
        sleep "$PUSH_PAUSE_SECONDS"
    done
    echo "push to the fork failed after ${push_attempts} attempts" >&2
    return 1
}

open_pull_request() {
    local branch="$1" fork_owner="$2"
    gh pr list --repo "$UPSTREAM" --head "$branch" --state open --json number,headRepositoryOwner \
        --jq ".[] | select(.headRepositoryOwner.login == \"${fork_owner}\") | .number" | sed -n 1p
}

main() {
    local atoms_dir key_file atoms index_branch login login_id branch fork_repo fork_owner push_attempts pull_request
    atoms_dir="$(realpath "$B3D_ATOMS_DIR")"
    key_file=""
    [ -z "${B3D_PUBLISHER_KEY_FILE:-}" ] || key_file="$(realpath "$B3D_PUBLISHER_KEY_FILE")"
    atoms=("$atoms_dir"/*.atom.json)
    [ ${#atoms[@]} -gt 0 ] || { echo "no *.atom.json in ${B3D_ATOMS_DIR}; nothing to submit" >&2; exit 1; }
    index_branch=dev
    [ "$B3D_RELEASE_KIND" = live ] && index_branch=main
    login="$(gh api user --jq .login)"
    login_id="$(gh api user --jq .id)"
    [ -n "$login" ] || { echo "contributor token has no GitHub owner" >&2; exit 1; }
    # Global, not local: the EXIT trap runs after main has returned.
    scratch="$(mktemp -d)"
    trap 'rm -rf "$scratch"' EXIT
    git clone --branch "$index_branch" "https://github.com/${UPSTREAM}.git" "$scratch/main-index"
    branch="$(submission_branch)"
    cd "$scratch/main-index"
    git switch -c "$branch"
    read -r -a selected_ids <<< "$B3D_SELECTED_IDS"
    B3D_SUBMISSION=pull-request node "$script_dir/register-atoms.mjs" "$atoms_dir" atoms "$B3D_RELEASE_KIND" "${selected_ids[@]}"
    env -u GH_TOKEN npm ci --ignore-scripts
    add_publisher_key "$key_file"
    env -u GH_TOKEN -u REGISTRY_SIGNING_KEY node scripts/assemble.mjs
    git restore -- index.json index.json.sig
    git config user.name "$login"
    git config user.email "${login_id}+${login}@users.noreply.github.com"
    git add atoms/ keys/
    if git diff --cached --quiet; then
        echo "atoms unchanged; nothing to submit"
        exit 0
    fi
    git commit -s -m "submit atoms from ${GITHUB_REPOSITORY}"
    fork_repo="$(existing_fork)"
    push_attempts=1
    if [ -z "$fork_repo" ]; then
        fork_repo="$(create_fork)"
        push_attempts="$PUSH_ATTEMPTS"
    fi
    require_upstream_parent "$fork_repo"
    fork_owner="${fork_repo%%/*}"
    use_git_token "$GH_TOKEN"
    git remote add contributor "https://github.com/${fork_repo}.git"
    push_branch "$branch" "$push_attempts"
    pull_request="$(open_pull_request "$branch" "$fork_owner")"
    if [ -n "$pull_request" ]; then
        echo "updated the open pull request #${pull_request}"
        exit 0
    fi
    gh pr create --repo "$UPSTREAM" --base "$index_branch" --head "${fork_owner}:${branch}" \
        --title "Submit atoms from ${GITHUB_REPOSITORY}" \
        --body "Generated atoms from ${GITHUB_REPOSITORY}. Prospective index assembly passed."
}

main "$@"
