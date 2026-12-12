// SPDX-FileCopyrightText: Copyright (C) 2026 unlucio and the Bespok3d contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
// A plugin release pushes its atoms into this repo through the register-atoms action. Cloning with no
// branch lands them on the repo's default branch, which is not the branch assembly signs and the app
// reads, so the store keeps serving a stale index while every release looks green.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chmodSync, existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, dirname, join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

import { assemble } from './assemble.mjs'

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..')
const registerAtomsActionPath = join(repoRoot, '.github/actions/register-atoms')
const registerAtoms = readFileSync(join(registerAtomsActionPath, 'action.yml'), 'utf8')
const liveWidgetAtom = '{"name":"widget","download_url":"https://example.invalid/widget.b3"}'
const prereleaseWidgetAtom = '{"name":"widget","version":"1.0.0-pre","release_kind":"prerelease","download_url":"https://example.invalid/widget.b3"}'

function actionStep(name) {
  const start = registerAtoms.indexOf(`    - name: ${name}\n`)
  assert.notEqual(start, -1, `${name} is missing`)
  const end = registerAtoms.indexOf('    - name:', start + 1)
  const section = registerAtoms.slice(start, end < 0 ? undefined : end)
  const run = section.split('      run: |\n')[1]
  return { section, run: run?.split('\n').map((line) => line.replace(/^        /, '')).join('\n') }
}

function writeExecutable(path, contents) {
  writeFileSync(path, contents)
  chmodSync(path, 0o755)
}

function runContributorAtomSubmission(atomContents, { forkExists = true, forkParent = 'Bespok3d/main-index', existingBranch = '', releaseKind = 'live' } = {}) {
  const fixture = mkdtempSync(join(tmpdir(), 'register-atoms-'))
  const commands = join(fixture, 'commands')
  const atoms = join(fixture, 'dist')
  const log = join(fixture, 'commands.log')
  const forkMarker = join(fixture, 'fork-exists')
  mkdirSync(commands)
  mkdirSync(atoms)
  writeFileSync(join(atoms, 'widget.atom.json'), atomContents)
  writeFileSync(join(atoms, 'widget.b3'), 'package must not enter the index')
  if (forkExists) writeFileSync(forkMarker, '')
  writeExecutable(join(commands, 'git'), `#!/bin/bash
echo "git $*" >> "$ACTION_LOG"
case "$1" in
  clone) mkdir -p "$5/atoms" ;;
  diff) exit 1 ;;
  ls-remote) if [ -n "$EXISTING_BRANCH" ]; then printf '%s\\t%s\\n' "$EXISTING_BRANCH" "$3"; fi ;;
esac
`)
  writeExecutable(join(commands, 'gh'), `#!/bin/bash
echo "gh $*" >> "$ACTION_LOG"
case "$*" in
  'api user --jq .login') echo sample-publisher ;;
  'api user --jq .id') echo 1234 ;;
  'api repos/sample-publisher/main-index --jq .full_name') test -e "$FORK_MARKER" && echo sample-publisher/main-index ;;
  'api repos/sample-publisher/main-index --jq .parent.full_name') echo "$FORK_PARENT" ;;
  'repo fork Bespok3d/main-index --clone=false --remote=false') touch "$FORK_MARKER" ;;
esac
`)
  writeExecutable(join(commands, 'npm'), `#!/bin/bash
echo "npm $*" >> "$ACTION_LOG"
`)
  writeExecutable(join(commands, 'node'), `#!/bin/bash
case "$1" in
  */scripts/register-atoms.mjs) echo "register $2 $3 $4" >> "$ACTION_LOG"; exec "$REAL_NODE" "$@" ;;
esac
echo "assemble $*" >> "$ACTION_LOG"
test "$1" = scripts/assemble.mjs || exit 2
test -f atoms/widget.atom.json || exit 2
test ! -e atoms/widget.b3 || exit 2
grep -q unresolved atoms/widget.atom.json && exit 1
exit 0
`)
  try {
    return runActionStepInFixture({ fixture, commands, atoms, log, forkMarker, forkParent, existingBranch, releaseKind })
  } finally {
    rmSync(fixture, { recursive: true, force: true })
  }
}

function runActionStepInFixture({ fixture, commands, atoms, log, forkMarker, forkParent, existingBranch, releaseKind }) {
  const result = spawnSync('bash', ['-c', actionStep('Submit validated atoms from the contributor fork').run], {
    cwd: fixture,
    env: {
      ...process.env,
      PATH: `${commands}${delimiter}${process.env.PATH}`,
      ACTION_LOG: log,
      FORK_MARKER: forkMarker,
      FORK_PARENT: forkParent,
      EXISTING_BRANCH: existingBranch,
      GH_TOKEN: 'fixture-token',
      B3D_ATOMS_DIR: atoms,
      REAL_NODE: process.execPath,
      B3D_RELEASE_KIND: releaseKind,
      B3D_SELECTED_IDS: 'widget',
      B3D_ACTION_PATH: registerAtomsActionPath,
      GITHUB_REPOSITORY: 'sample-publisher/widgets',
      GITHUB_RUN_ID: '42',
      GITHUB_RUN_ATTEMPT: '1',
    },
    encoding: 'utf8',
  })
  const transcript = existsSync(log) ? readFileSync(log, 'utf8') : ''
  return { result, transcript }
}

test('direct remains the default and keeps its push with five rebase attempts', () => {
  assert.match(registerAtoms, /submission:\n(?:.|\n)*?default: direct/)
  const direct = actionStep('Commit the built atoms into the index')
  assert.match(direct.section, /if: inputs\.submission == 'direct'/)
  assert.match(direct.section, /MAIN_INDEX_TOKEN: \$\{\{ inputs\.token \}\}/)
  assert.match(direct.run, /git clone --branch "\$index_branch" "https:\/\/x-access-token:\$\{MAIN_INDEX_TOKEN\}@github.com\/Bespok3d\/main-index\.git"/)
  assert.match(direct.run, /for attempt in 1 2 3 4 5; do/)
  assert.match(direct.run, /git pull --rebase --no-edit origin "\$index_branch"/)
})

test('submission mode requires only its own token', () => {
  const validation = actionStep('Validate registration mode').run
  const run = (submission, maintainerToken, contributorToken) => spawnSync('bash', ['-c', validation], {
    env: { ...process.env, B3D_SUBMISSION: submission, MAIN_INDEX_TOKEN: maintainerToken, CONTRIBUTOR_TOKEN: contributorToken },
    encoding: 'utf8',
  })
  assert.equal(run('direct', 'maintainer', '').status, 0)
  assert.equal(run('pull-request', '', 'contributor').status, 0)
  assert.match(run('direct', '', '').stderr, /requires token/)
  assert.match(run('pull-request', '', '').stderr, /requires contributor-token/)
  assert.match(run('pull-request', 'maintainer', 'contributor').stderr, /must not receive the upstream token/)
  assert.match(run('other', '', '').stderr, /submission must be/)
})

test('a Live contributor release validates atoms, pushes only its fork branch, and targets upstream main', () => {
  const contributor = actionStep('Submit validated atoms from the contributor fork')
  assert.match(contributor.section, /if: inputs\.submission == 'pull-request'/)
  assert.match(contributor.section, /GH_TOKEN: \$\{\{ inputs\.contributor-token \}\}/)
  assert.doesNotMatch(contributor.section, /inputs\.token|MAIN_INDEX_TOKEN/)
  const { result, transcript } = runContributorAtomSubmission(liveWidgetAtom)
  assert.equal(result.status, 0, result.stderr)
  assert.match(transcript, /git clone --branch main https:\/\/github.com\/Bespok3d\/main-index\.git/)
  assert.match(transcript, /register \S+\/dist atoms live/)
  assert.match(transcript, /npm install --ignore-scripts/)
  assert.match(transcript, /git switch -c atom-submission\/sample-publisher-widgets-42-1/)
  assert.match(transcript, /git commit -s -m submit atoms from sample-publisher\/widgets/)
  assert.match(transcript, /git restore -- index\.json index\.json\.sig/)
  assert.match(transcript, /git push --force-with-lease=refs\/heads\/atom-submission\/sample-publisher-widgets-42-1: contributor HEAD:refs\/heads\/atom-submission\/sample-publisher-widgets-42-1/)
  assert.match(transcript, /gh api repos\/sample-publisher\/main-index --jq \.parent\.full_name/)
  assert.match(transcript, /gh pr create --repo Bespok3d\/main-index --base main --head sample-publisher:atom-submission\/sample-publisher-widgets-42-1/)
  assert.match(transcript, /--body Generated atoms from sample-publisher\/widgets\. Prospective index assembly passed\./)
  assert.match(transcript, /assemble scripts\/assemble\.mjs/)
  assert.ok(transcript.indexOf('assemble scripts/assemble.mjs') < transcript.indexOf('git push '))
  assert.ok(transcript.indexOf('assemble scripts/assemble.mjs') < transcript.indexOf('git restore -- index.json index.json.sig'))
  assert.ok(transcript.indexOf('assemble scripts/assemble.mjs') < transcript.indexOf('gh pr create'))
  assert.doesNotMatch(transcript, /git push origin|git push .*Bespok3d\/main-index/)
})

test('a prerelease contributor release clones dev and opens its PR to dev', () => {
  const { result, transcript } = runContributorAtomSubmission(prereleaseWidgetAtom, { releaseKind: 'prerelease' })
  assert.equal(result.status, 0, result.stderr)
  assert.match(transcript, /git clone --branch dev https:\/\/github.com\/Bespok3d\/main-index\.git/)
  assert.match(transcript, /register \S+\/dist atoms prerelease/)
  assert.match(transcript, /gh pr create --repo Bespok3d\/main-index --base dev --head sample-publisher:atom-submission\/sample-publisher-widgets-42-1/)
})

test('a contributor atom whose release kind differs from the requested one is refused before any write', () => {
  const { result, transcript } = runContributorAtomSubmission(prereleaseWidgetAtom, { releaseKind: 'live' })
  assert.notEqual(result.status, 0)
  assert.match(result.stderr, /selected atom identity mismatch: widget/)
  assert.doesNotMatch(transcript, /gh repo fork|git push |gh pr create/)
})

test('contributor mode creates an absent fork and refuses an unrelated repository', () => {
  const created = runContributorAtomSubmission(liveWidgetAtom, { forkExists: false })
  assert.equal(created.result.status, 0, created.result.stderr)
  assert.match(created.transcript, /gh repo fork Bespok3d\/main-index --clone=false --remote=false/)
  const unrelated = runContributorAtomSubmission(liveWidgetAtom, { forkParent: 'someone/other-index' })
  assert.notEqual(unrelated.result.status, 0)
  assert.match(unrelated.result.stderr, /is not a fork of Bespok3d\/main-index/)
  assert.doesNotMatch(unrelated.transcript, /git push |gh pr create/)
})

test('a repeated submission reuses only its run branch with a lease', () => {
  const { result, transcript } = runContributorAtomSubmission(liveWidgetAtom, { existingBranch: 'aabbccdd' })
  assert.equal(result.status, 0, result.stderr)
  assert.match(transcript, /git push --force-with-lease=refs\/heads\/atom-submission\/sample-publisher-widgets-42-1:aabbccdd contributor/)
})

test('unresolved service prevents the fork write and PR', () => {
  const unresolvedAtom = { name: 'widget', require: [{ service: 'missing-service', cardinality: 'one' }] }
  assert.throws(() => assemble([unresolvedAtom], []), /missing-service/)
  const { result, transcript } = runContributorAtomSubmission('{"name":"widget","download_url":"https://example.invalid/widget.b3","require":[{"service":"unresolved"}]}')
  assert.notEqual(result.status, 0)
  assert.match(transcript, /assemble scripts\/assemble\.mjs/)
  assert.doesNotMatch(transcript, /gh repo fork|git push |gh pr create/)
})

test('candidate atoms land on dev and Live atoms land on main', () => {
  assert.match(registerAtoms, /index_branch=dev/)
  assert.match(registerAtoms, /\[ "\$B3D_RELEASE_KIND" = live \] && index_branch=main/)
  assert.match(registerAtoms, /git clone --branch "\$index_branch" "https:\/\/x-access-token:/)
})

test('the push retry rebases onto the branch that was checked out', () => {
  assert.match(registerAtoms, /git pull --rebase --no-edit origin "\$index_branch"/)
})

test('candidate registration opens a PR to dev rather than updating its served index directly', () => {
  assert.match(registerAtoms, /git -C "\$workdir" switch -c "\$candidate_branch"/)
  assert.match(registerAtoms, /git push -u origin "\$candidate_branch"/)
  assert.match(registerAtoms, /gh pr create --repo Bespok3d\/main-index --base dev --head "\$candidate_branch"/)
})
