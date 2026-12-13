// SPDX-FileCopyrightText: Copyright (C) 2026 unlucio and the Bespok3d contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
// A submitted version must be newer than the listed one, so no pull request sets a plugin back.
// Run with: node --test scripts/submission-version.test.mjs

import { test } from 'node:test'
import assert from 'node:assert/strict'

import { isNewerVersion, isReleaseVersion } from './submission-version.mjs'

test('a higher major, minor or patch is newer', () => {
  assert.equal(isNewerVersion('1.0.0', '0.9.9'), true)
  assert.equal(isNewerVersion('0.2.0', '0.1.9'), true)
  assert.equal(isNewerVersion('0.1.10', '0.1.9'), true)
})

test('the same or a lower version is not newer', () => {
  assert.equal(isNewerVersion('0.1.0', '0.1.0'), false)
  assert.equal(isNewerVersion('0.1.0', '0.2.0'), false)
})

test('a live release is newer than its Staging builds, and a later build newer than an earlier one', () => {
  assert.equal(isNewerVersion('0.2.0', '0.2.0-pre.3'), true)
  assert.equal(isNewerVersion('0.2.0-pre.3', '0.2.0'), false)
  assert.equal(isNewerVersion('0.2.0-pre.2', '0.2.0-pre.1'), true)
  assert.equal(isNewerVersion('0.2.0-pre.1', '0.2.0-pre'), true)
})

test('a version in another form is never newer', () => {
  assert.equal(isNewerVersion('latest', '0.1.0'), false)
  assert.equal(isNewerVersion('0.2.0', 'v0.1.0'), false)
  assert.equal(isReleaseVersion('0.1.0-beta'), false)
  assert.equal(isReleaseVersion('0.1.0-pre.0'), false)
})
