// SPDX-FileCopyrightText: Copyright (C) 2026 unlucio and the Bespok3d contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
// The submission check runs with the default branch's code on a pull request from a fork. It stays safe
// only while it never checks out, installs or runs the pull request, holds no secret and no write access,
// and keeps the pull request's values out of the shell text. Each of those is held here.
// Run with: node --test scripts/submission-workflow.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { execFileSync, spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..')
const workflow = readFileSync(join(repoRoot, '.github/workflows/submission-check.yml'), 'utf-8')
const FETCH_STEP_NAME = "Fetch the pull request's commits as data"

// The shell script of the step that fetches the pull request.
function fetchStep() {
  const section = workflow.split(`      - name: ${FETCH_STEP_NAME}\n`)[1].split('      - name:')[0]
  return section.split('        run: |\n')[1].split('\n').map((line) => line.replace(/^ {10}/, '')).join('\n')
}

function git(repoDir, args) {
  return execFileSync('git', ['-c', 'user.name=test', '-c', 'user.email=test@example.invalid', ...args], { cwd: repoDir, encoding: 'utf8' }).trim()
}

// Runs the fetch step against a stand-in for GitHub whose pull request 1 points at a fresh commit, with
// `expectedHead(pushedHead)` as the head the event announced.
function fetchStepRun(expectedHead) {
  const workDir = mkdtempSync(join(tmpdir(), 'b3-fetch-step-'))
  try {
    const upstreamDir = join(workDir, 'upstream')
    const checkoutDir = join(workDir, 'checkout')
    git(workDir, ['init', '-q', upstreamDir])
    git(upstreamDir, ['commit', '--allow-empty', '-q', '-m', 'submission'])
    const pushedHead = git(upstreamDir, ['rev-parse', 'HEAD'])
    git(upstreamDir, ['update-ref', 'refs/pull/1/head', pushedHead])
    git(workDir, ['init', '-q', checkoutDir])
    git(checkoutDir, ['remote', 'add', 'origin', upstreamDir])
    const env = { ...process.env, PR_NUMBER: '1', B3D_HEAD_SHA: expectedHead(pushedHead) }
    return spawnSync('bash', ['-e', '-c', fetchStep()], { cwd: checkoutDir, env, encoding: 'utf8' })
  } finally {
    rmSync(workDir, { recursive: true, force: true })
  }
}

test('it runs from the target branch on pull requests to dev and main', () => {
  assert.match(workflow, /on:\s*\n\s*pull_request_target:\s*\n\s*types: \[[^\]]*\]\s*\n\s*branches: \[dev, main\]/)
  assert.doesNotMatch(workflow, /^\s*pull_request:/m)
})

test('it runs again when a pull request is moved to the other branch', () => {
  assert.match(workflow, /types: \[opened, synchronize, reopened, edited\]/)
})

test('only a pull request into main reports the submission check a Live release waits for', () => {
  assert.match(workflow, /\n {4}name: \$\{\{ github\.event\.pull_request\.base\.ref == 'main' && 'submission' \|\| 'submission-dev' \}\}\n/)
})

// pull_request_target runs from the default branch; the target branch may not hold the scripts yet,
// so the checkout names no ref and takes the default branch's code.
test('it checks out the default branch only, without keeping a token', () => {
  assert.doesNotMatch(workflow, /^\s*ref:/m)
  assert.match(workflow, /persist-credentials: false/)
  assert.equal(workflow.match(/actions\/checkout@/g).length, 1)
  assert.doesNotMatch(workflow, /ref: \$\{\{ (github\.event\.pull_request\.head|github\.head_ref)/)
})

test('it holds read access and no secret', () => {
  assert.match(workflow, /^permissions:\s*\n\s*contents: read\s*$/m)
  assert.doesNotMatch(workflow, /secrets\./)
  assert.doesNotMatch(workflow, /:\s*write/)
})

test('the check logs in to the GitHub API with the read-only workflow token', () => {
  const checkStep = workflow.split('      - name: Check the submission\n')[1]
  assert.match(checkStep, /^ {10}GITHUB_TOKEN: \$\{\{ github\.token \}\}$/m)
})

test('install scripts never run', () => {
  assert.match(workflow, /npm ci --ignore-scripts/)
})

test('no workflow expression is written into a shell line', () => {
  const runLines = workflow.split('\n').filter((line) => /^\s*run:/.test(line))
  assert.ok(runLines.length > 0)
  runLines.forEach((line) => assert.doesNotMatch(line, /\$\{\{/))
})

test('it runs the submission check with the pull request as data', () => {
  assert.match(fetchStep(), /git fetch --no-tags origin "pull\/\$\{PR_NUMBER\}\/head"/)
  assert.match(workflow, /run: node scripts\/verify-submission\.mjs/)
  assert.match(workflow, /B3D_HEAD_REPO: \$\{\{ github\.event\.pull_request\.head\.repo\.full_name \}\}/)
  assert.match(workflow, /B3D_PR_AUTHOR: \$\{\{ github\.event\.pull_request\.user\.login \}\}/)
  assert.match(workflow, /B3D_TRIGGERED_BY: \$\{\{ github\.event\.sender\.login \}\}/)
  assert.match(workflow, /B3D_RELEASE_LOGIN: \$\{\{ vars\.MAIN_INDEX_TOKEN_LOGIN \}\}/)
  assert.match(workflow, /B3D_TARGET_BRANCH: \$\{\{ github\.event\.pull_request\.base\.ref \}\}/)
})

test('the fetched pull request is the commit the event announced', () => {
  assert.equal(fetchStepRun((pushedHead) => pushedHead).status, 0)
})

test('a pull request that moved on after the run started is not checked in its place', () => {
  const moved = fetchStepRun(() => '0'.repeat(40))
  assert.equal(moved.status, 1)
  assert.match(moved.stdout, /moved on after this run started/)
})
