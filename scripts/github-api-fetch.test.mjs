// SPDX-FileCopyrightText: Copyright (C) 2026 unlucio and the Bespok3d contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
// Run with: node --test scripts/github-api-fetch.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { withGitHubToken } from './github-api-fetch.mjs'

const TOKEN = 'workflow-token'

// The headers each request reached the network with.
function recordingFetch(sentHeaders) {
  return function recordedFetch(url, request) {
    sentHeaders.push(request?.headers ?? {})
    return Promise.resolve({ ok: true })
  }
}

async function headersSentTo(url, token = TOKEN) {
  const sentHeaders = []
  await withGitHubToken(recordingFetch(sentHeaders), token)(url, { headers: { Accept: 'application/vnd.github.raw' } })
  return sentHeaders[0]
}

test('a GitHub API request logs in with the token and keeps its headers', async () => {
  const headers = await headersSentTo('https://api.github.com/repos/someone/plugins/releases/assets/1')
  assert.equal(headers.Authorization, `Bearer ${TOKEN}`)
  assert.equal(headers.Accept, 'application/vnd.github.raw')
})

test('the token never goes to another host', async () => {
  const otherHosts = [
    'https://raw.githubusercontent.com/someone/bespok3d-publisher/HEAD/key.asc',
    'https://github.com/someone/plugins/releases/download/v1.0.0/demo.b3',
    'https://api.github.com.example.invalid/repos/someone/plugins',
    'http://api.github.com/repos/someone/plugins',
    'not a url',
  ]
  const sent = await Promise.all(otherHosts.map((url) => headersSentTo(url)))
  sent.forEach((headers) => assert.equal(headers.Authorization, undefined))
})

test('without a token every request goes out as it was', async () => {
  const headers = await headersSentTo('https://api.github.com/repos/someone/plugins', '')
  assert.equal(headers.Authorization, undefined)
})
