// SPDX-FileCopyrightText: Copyright (C) 2026 unlucio and the Bespok3d contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
// A download named by a submission cannot crash the check or fill the runner's memory: every failure is
// a download that cannot be had.
// Run with: node --test scripts/submission-package.test.mjs

import { test } from 'node:test'
import assert from 'node:assert/strict'

import { fetchBytes } from './submission-package.mjs'

const PACKAGE_URL = 'https://github.com/someone/demo-plugin/releases/download/v0.1.0/demo-plugin-0.1.0.b3'
const OVERSIZED_LENGTH = String(257 * 1024 * 1024)
const ONE_MEBIBYTE = new Uint8Array(1024 * 1024)
const OVERSIZED_MEBIBYTES = 257

function unannouncedOversizedBody() {
  return new ReadableStream({
    start(controller) {
      Array.from({ length: OVERSIZED_MEBIBYTES }).forEach(() => controller.enqueue(ONE_MEBIBYTE))
      controller.close()
    },
  })
}

function brokenOffBody() {
  return new ReadableStream({
    start(controller) {
      controller.enqueue(new TextEncoder().encode('pack'))
      controller.error(new Error('terminated'))
    },
  })
}

function servedOnce(response) {
  return async function fetchServed() {
    return response
  }
}

test('a served body is returned as bytes', async () => {
  assert.deepEqual(await fetchBytes(PACKAGE_URL, servedOnce(new Response('package'))), Buffer.from('package'))
})

test('a body announced as larger than any package is not downloaded', async () => {
  const oversized = new Response('package', { headers: { 'content-length': OVERSIZED_LENGTH } })
  assert.equal(await fetchBytes(PACKAGE_URL, servedOnce(oversized)), null)
})

test('a body larger than any package that announces no length stops being read at the limit', async () => {
  assert.equal(await fetchBytes(PACKAGE_URL, servedOnce(new Response(unannouncedOversizedBody()))), null)
})

test('a body that breaks off while it is read is a download that cannot be had', async () => {
  assert.equal(await fetchBytes(PACKAGE_URL, servedOnce(new Response(brokenOffBody()))), null)
})

test('a request that fails at once is a download that cannot be had', async () => {
  function failingFetch() {
    throw new TypeError('invalid url')
  }
  assert.equal(await fetchBytes(PACKAGE_URL, failingFetch), null)
})

test('an empty body is an empty download', async () => {
  assert.deepEqual(await fetchBytes(PACKAGE_URL, servedOnce(new Response(null))), Buffer.alloc(0))
})

test('every download carries a time limit', async () => {
  const requests = []
  function recordingFetch(url, request) {
    requests.push(request)
    return new Response('package')
  }
  await fetchBytes(PACKAGE_URL, recordingFetch)
  assert.ok(requests[0].signal instanceof AbortSignal)
})
