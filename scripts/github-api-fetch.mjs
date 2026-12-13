// SPDX-FileCopyrightText: Copyright (C) 2026 unlucio and the Bespok3d contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
// The GitHub API lets a run without a token make only a few calls an hour, shared by every run on the
// runner's address, so the submission check and the sub-list sweep log in with a token. The token goes
// to the GitHub API alone: a submission or a sub-list names the urls they download, and any other host
// could keep it.
const GITHUB_API_ORIGIN = 'https://api.github.com'

function isGitHubApi(url) {
  try {
    return new URL(url).origin === GITHUB_API_ORIGIN
  } catch {
    return false
  }
}

// fetchImpl, logging in with token on requests to the GitHub API. fetchImpl itself when there is no token.
// A redirect off the API keeps the token out too: fetch drops Authorization when it follows a redirect to
// another origin.
export function withGitHubToken(fetchImpl, token) {
  if (!token) return fetchImpl
  return function githubFetch(url, request) {
    if (!isGitHubApi(url)) return fetchImpl(url, request)
    return fetchImpl(url, { ...request, headers: { ...request?.headers, Authorization: `Bearer ${token}` } })
  }
}
