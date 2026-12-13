// SPDX-FileCopyrightText: Copyright (C) 2026 unlucio and the Bespok3d contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
// The app shows an entry as an official Bespok3d plugin when its publisher is not a full fingerprint or
// is the list key itself, so registration refuses both from a contributor and keeps the org's path.
// Run with: node --test scripts/register-atoms.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { LIST_SIGNER_FINGERPRINT } from './list-signer.mjs'
import { registerAtoms } from './register-atoms.mjs'

const CONTRIBUTOR_KEY = 'EBEA5883B6B78915F54CE04155D4A458DD7E71BA'

function registerWidget(publisher, submission) {
  const fixture = mkdtempSync(join(tmpdir(), 'register-atoms-unit-'))
  const built = join(fixture, 'dist')
  const index = join(fixture, 'atoms')
  mkdirSync(built)
  writeFileSync(join(built, 'widget.atom.json'), JSON.stringify({ name: 'widget', publisher, download_url: 'https://example.invalid/widget.b3' }))
  try {
    registerAtoms(built, index, 'live', ['widget'], submission)
    return readdirSync(index)
  } finally {
    rmSync(fixture, { recursive: true, force: true })
  }
}

test('a contributor publishing under their own full fingerprint is registered', () => {
  assert.deepEqual(registerWidget(CONTRIBUTOR_KEY, 'pull-request'), ['widget.atom.json'])
})

test('a contributor cannot publish under the list key, in any letter case', () => {
  assert.throws(() => registerWidget(LIST_SIGNER_FINGERPRINT.toUpperCase(), 'pull-request'), /cannot publish under the Bespok3d list key: widget/)
})

test('the org keeps registering under the list key directly', () => {
  assert.deepEqual(registerWidget(LIST_SIGNER_FINGERPRINT, 'direct'), ['widget.atom.json'])
})

test('a publisher that is not a full fingerprint is refused on both paths', () => {
  const publishers = [undefined, 'sample-publisher', CONTRIBUTOR_KEY.slice(0, 16), `${CONTRIBUTOR_KEY}00`]
  const submissions = publishers.flatMap((publisher) => [[publisher, 'direct'], [publisher, 'pull-request']])
  submissions.forEach(([publisher, submission]) => {
    assert.throws(() => registerWidget(publisher, submission), /publisher is not a full key fingerprint: widget/)
  })
})

test('an unknown submission mode is refused', () => {
  assert.throws(() => registerWidget(CONTRIBUTOR_KEY, 'side-door'), /submission must be direct or pull-request/)
})
