# SPDX-FileCopyrightText: Copyright (C) 2026 unlucio and the Bespok3d contributors
# SPDX-License-Identifier: AGPL-3.0-or-later
# shellcheck shell=bash
# Sourced by the scripts that talk to GitHub over git. A token inside a remote URL lands in .git/config,
# in error messages and in the process list, so instead every git command of this shell sends the token
# as an HTTP header, carried by git's own environment configuration.

# Every later git call of this shell authenticates to github.com with the given token.
use_git_token() {
    local token="$1" credentials
    credentials="$(printf 'x-access-token:%s' "$token" | base64 | tr -d '\n')"
    # The runner masks the token, not its base64 form, so that form is masked here before git can echo it.
    echo "::add-mask::${credentials}"
    export GIT_CONFIG_COUNT=1
    export GIT_CONFIG_KEY_0="http.https://github.com/.extraheader"
    export GIT_CONFIG_VALUE_0="AUTHORIZATION: basic ${credentials}"
}
