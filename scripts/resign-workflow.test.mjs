// SPDX-FileCopyrightText: Copyright (C) 2026 unlucio and the Bespok3d contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
// The re-sign workflow is what keeps a quiet index from expiring under the apps. It fails silently in
// three ways guarded here: a schedule that re-signs only the default branch, a lifetime shorter than
// the schedule, and an index published to a branch other than the one being re-signed.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { INDEX_LIFETIME_DAYS } from './assemble.mjs'

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..')
const workflow = readFileSync(join(repoRoot, '.github/workflows/resign.yml'), 'utf-8')
const DAYS_BETWEEN_WEEKLY_RUNS = 7

test('re-signing runs weekly and on demand', () => {
  assert.match(workflow, /schedule:\s*\n\s*- cron: '\d+ \d+ \* \* \d'/)
  assert.match(workflow, /workflow_dispatch:/)
})

test('both branches the apps read are re-signed', () => {
  assert.match(workflow, /branch: \[main, dev\]/)
  assert.match(workflow, /uses: \.\/\.github\/workflows\/publish-index\.yml/)
  assert.match(workflow, /branch: \$\{\{ matrix\.branch \}\}/)
})

test('a missed weekly run still leaves the index valid', () => {
  assert.ok(INDEX_LIFETIME_DAYS >= 3 * DAYS_BETWEEN_WEEKLY_RUNS)
})

test('each branch is re-signed in the same queue as its assembly, and a moved branch restarts re-signing', () => {
  assert.match(workflow, /group: index-\$\{\{ matrix\.branch \}\}/)
  assert.match(workflow, /rerun-workflow: resign\.yml/)
  assert.doesNotMatch(workflow, /GITHUB_REF_NAME|github\.ref_name/)
})
