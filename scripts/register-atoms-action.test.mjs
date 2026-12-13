// SPDX-FileCopyrightText: Copyright (C) 2026 unlucio and the Bespok3d contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
// A plugin release pushes its atoms into this repo through the register-atoms action. Cloning with no
// branch lands them on the repo's default branch, which is not the branch assembly signs and the app
// reads, so the store keeps serving a stale index while every release looks green. A contributor's
// release goes through scripts/submit-atoms.sh, run here against fake git, gh, npm, node and sleep.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chmodSync, existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, dirname, join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import * as openpgp from 'openpgp'

import { assemble } from './assemble.mjs'

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..')
const registerAtomsActionPath = join(repoRoot, '.github/actions/register-atoms')
const registerAtoms = readFileSync(join(registerAtomsActionPath, 'action.yml'), 'utf8')
const submitAtomsScript = join(repoRoot, 'scripts/submit-atoms.sh')
const CONTRIBUTOR_KEY = 'ebea5883b6b78915f54ce04155d4a458dd7e71ba'
const LIST_KEY = '679939555819fb5f6423dc68c4388e76bfa9b4e0'
const LIVE_BRANCH = 'atom-submission/sample-publisher-widgets-live-widget'

function widgetAtom(changes = {}) {
  return JSON.stringify({ name: 'widget', publisher: CONTRIBUTOR_KEY, download_url: 'https://github.com/sample-publisher/widgets/releases/download/v1.0.0/widget.b3', ...changes })
}

const liveWidgetAtom = widgetAtom()
const prereleaseWidgetAtom = widgetAtom({ version: '1.0.0-pre', release_kind: 'prerelease' })

async function armoredPublicKey() {
  const pair = await openpgp.generateKey({ type: 'ecc', userIDs: [{ name: 'throwaway test key' }], format: 'armored' })
  return pair.publicKey.trim()
}

const PUBLISHER_KEY = await armoredPublicKey()
const OTHER_KEY = await armoredPublicKey()
const PUBLISHER_KEY_REEXPORTED = PUBLISHER_KEY.replace('-----BEGIN PGP PUBLIC KEY BLOCK-----\n', '-----BEGIN PGP PUBLIC KEY BLOCK-----\nComment: exported again\n')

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

const FAKE_GIT = `#!/bin/bash
echo "git $*" >> "$ACTION_LOG"
case "$1" in
  clone) mkdir -p "$5/atoms" "$5/keys" "$5/scripts"; ln -s "$REPO_ROOT/scripts/key-fingerprint.mjs" "$REPO_ROOT/scripts/bucket-key-path.mjs" "$5/scripts/"; if [ -n "$UPSTREAM_KEY" ]; then echo "$UPSTREAM_KEY" > "$5/keys/sample-publisher-publisher.pub.asc"; fi ;;
  add) echo "staged keys: $(ls keys)" >> "$ACTION_LOG" ;;
  diff) exit 1 ;;
  ls-remote) if [ -n "$EXISTING_BRANCH" ]; then printf '%s\\t%s\\n' "$EXISTING_BRANCH" "$3"; fi ;;
  push) failures=$(cat "$PUSH_COUNTER" 2>/dev/null || echo 0); echo $((failures + 1)) > "$PUSH_COUNTER"; [ "$failures" -ge "$PUSH_FAILURES" ] || exit 1 ;;
esac
`

const FAKE_GH = `#!/bin/bash
echo "gh $*" >> "$ACTION_LOG"
case "$*" in
  'api user --jq .login') echo sample-publisher ;;
  'api user --jq .id') echo 1234 ;;
  'api graphql'*) if test -e "$FORK_MARKER"; then echo "$FORK_NAME"; fi ;;
  'api --method POST repos/Bespok3d/main-index/forks -F default_branch_only=true --jq .full_name') touch "$FORK_MARKER"; echo "$FORK_NAME" ;;
  "api repos/$FORK_NAME --jq .parent.full_name") echo "$FORK_PARENT" ;;
  'pr list'*) echo "$OPEN_PULL_REQUEST" ;;
esac
`

const FAKE_NODE = `#!/bin/bash
case "$1" in
  */scripts/register-atoms.mjs) echo "register $2 $3 $4 as $B3D_SUBMISSION" >> "$ACTION_LOG"; exec "$REAL_NODE" "$@" ;;
  scripts/key-fingerprint.mjs|scripts/bucket-key-path.mjs) exec "$REAL_NODE" "$@" ;;
esac
echo "assemble $*" >> "$ACTION_LOG"
test "$1" = scripts/assemble.mjs || exit 2
test -f atoms/widget.atom.json || exit 2
test ! -e atoms/widget.b3 || exit 2
grep -q unresolved atoms/widget.atom.json && exit 1
exit 0
`

function writeFakeCommands(commands) {
  mkdirSync(commands)
  writeExecutable(join(commands, 'git'), FAKE_GIT)
  writeExecutable(join(commands, 'gh'), FAKE_GH)
  writeExecutable(join(commands, 'node'), FAKE_NODE)
  writeExecutable(join(commands, 'npm'), '#!/bin/bash\necho "npm $*" >> "$ACTION_LOG"\n')
  writeExecutable(join(commands, 'sleep'), '#!/bin/bash\necho "sleep $*" >> "$ACTION_LOG"\n')
}

const SUBMISSION_DEFAULTS = {
  forkExists: true,
  forkName: 'sample-publisher/main-index',
  forkParent: 'Bespok3d/main-index',
  existingBranch: '',
  releaseKind: 'live',
  pushFailures: 0,
  openPullRequest: '',
  runId: '42',
  publisherKey: '',
  upstreamKey: '',
}

function runContributorAtomSubmission(atomContents, options = {}) {
  const fixture = mkdtempSync(join(tmpdir(), 'register-atoms-'))
  const atoms = join(fixture, 'dist')
  mkdirSync(atoms)
  writeFileSync(join(atoms, 'widget.atom.json'), atomContents)
  writeFileSync(join(atoms, 'widget.b3'), 'package must not enter the index')
  writeFakeCommands(join(fixture, 'commands'))
  try {
    return runSubmitScriptInFixture(fixture, { ...SUBMISSION_DEFAULTS, ...options })
  } finally {
    rmSync(fixture, { recursive: true, force: true })
  }
}

function submissionEnvironment(fixture, settings) {
  const forkMarker = join(fixture, 'fork-exists')
  if (settings.forkExists) writeFileSync(forkMarker, '')
  if (settings.publisherKey) writeFileSync(join(fixture, 'publisher.pub.asc'), `${settings.publisherKey}\n`)
  return {
    ...process.env,
    PATH: `${join(fixture, 'commands')}${delimiter}${process.env.PATH}`,
    ACTION_LOG: join(fixture, 'commands.log'),
    FORK_MARKER: forkMarker,
    FORK_NAME: settings.forkName,
    FORK_PARENT: settings.forkParent,
    EXISTING_BRANCH: settings.existingBranch,
    PUSH_COUNTER: join(fixture, 'push-count'),
    PUSH_FAILURES: String(settings.pushFailures),
    OPEN_PULL_REQUEST: settings.openPullRequest,
    UPSTREAM_KEY: settings.upstreamKey,
    GH_TOKEN: 'fixture-token',
    B3D_ATOMS_DIR: join(fixture, 'dist'),
    B3D_PUBLISHER_KEY_FILE: settings.publisherKey ? 'publisher.pub.asc' : '',
    REAL_NODE: process.execPath,
    REPO_ROOT: repoRoot,
    B3D_RELEASE_KIND: settings.releaseKind,
    B3D_SELECTED_IDS: 'widget',
    GITHUB_REPOSITORY: 'sample-publisher/widgets',
    GITHUB_RUN_ID: settings.runId,
    GITHUB_RUN_ATTEMPT: '1',
  }
}

function runSubmitScriptInFixture(fixture, settings) {
  const env = submissionEnvironment(fixture, settings)
  const result = spawnSync('bash', [submitAtomsScript], { cwd: fixture, env, encoding: 'utf8' })
  const transcript = existsSync(env.ACTION_LOG) ? readFileSync(env.ACTION_LOG, 'utf8') : ''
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
  const run = (submission, maintainerToken, contributorToken, releaseKind = 'live') => spawnSync('bash', ['-c', validation], {
    env: { ...process.env, B3D_SUBMISSION: submission, MAIN_INDEX_TOKEN: maintainerToken, CONTRIBUTOR_TOKEN: contributorToken, B3D_RELEASE_KIND: releaseKind },
    encoding: 'utf8',
  })
  assert.equal(run('direct', 'maintainer', '').status, 0)
  assert.equal(run('pull-request', '', 'contributor').status, 0)
  assert.match(run('direct', '', '').stderr, /requires token/)
  assert.match(run('pull-request', '', '').stderr, /requires contributor-token/)
  assert.match(run('pull-request', 'maintainer', 'contributor').stderr, /must not receive the upstream token/)
  assert.match(run('other', '', '').stderr, /submission must be/)
  const directWithKey = spawnSync('bash', ['-c', validation], {
    env: { ...process.env, B3D_SUBMISSION: 'direct', MAIN_INDEX_TOKEN: 'maintainer', CONTRIBUTOR_TOKEN: '', B3D_PUBLISHER_KEY_FILE: 'key.asc', B3D_RELEASE_KIND: 'live' },
    encoding: 'utf8',
  })
  assert.match(directWithKey.stderr, /publisher-key-file is only for pull-request submission/)
})

test('a draft release is refused for pull-request submission and kept for direct', () => {
  const validation = actionStep('Validate registration mode')
  assert.match(validation.section, /B3D_RELEASE_KIND: \$\{\{ inputs\.release-kind \}\}/)
  const run = (submission, maintainerToken, contributorToken, releaseKind) => spawnSync('bash', ['-c', validation.run], {
    env: { ...process.env, B3D_SUBMISSION: submission, MAIN_INDEX_TOKEN: maintainerToken, CONTRIBUTOR_TOKEN: contributorToken, B3D_RELEASE_KIND: releaseKind },
    encoding: 'utf8',
  })
  const contributorDraft = run('pull-request', '', 'contributor', 'draft')
  assert.notEqual(contributorDraft.status, 0)
  assert.match(contributorDraft.stderr, /a draft release cannot be submitted/)
  assert.equal(run('pull-request', '', 'contributor', 'prerelease').status, 0)
  assert.equal(run('direct', 'maintainer', '', 'draft').status, 0)
})

test('the contributor step runs the submission script with only the contributor token', () => {
  const contributor = actionStep('Submit validated atoms from the contributor fork')
  assert.match(contributor.section, /if: inputs\.submission == 'pull-request'/)
  assert.match(contributor.section, /GH_TOKEN: \$\{\{ inputs\.contributor-token \}\}/)
  assert.match(contributor.section, /scripts\/submit-atoms\.sh/)
  assert.doesNotMatch(contributor.section, /inputs\.token|MAIN_INDEX_TOKEN/)
})

test('a Live contributor release validates atoms, pushes only its fork branch, and targets upstream main', () => {
  const { result, transcript } = runContributorAtomSubmission(liveWidgetAtom)
  assert.equal(result.status, 0, result.stderr)
  assert.match(transcript, /git clone --branch main https:\/\/github.com\/Bespok3d\/main-index\.git/)
  assert.match(transcript, /register \S+\/dist atoms live as pull-request/)
  assert.match(transcript, /npm install --ignore-scripts/)
  assert.match(transcript, new RegExp(`git switch -c ${LIVE_BRANCH}`))
  assert.match(transcript, /git commit -s -m submit atoms from sample-publisher\/widgets/)
  assert.match(transcript, /git restore -- index\.json index\.json\.sig/)
  assert.match(transcript, new RegExp(`git push --force-with-lease=refs/heads/${LIVE_BRANCH}: contributor HEAD:refs/heads/${LIVE_BRANCH}`))
  assert.match(transcript, /gh api repos\/sample-publisher\/main-index --jq \.parent\.full_name/)
  assert.match(transcript, new RegExp(`gh pr create --repo Bespok3d/main-index --base main --head sample-publisher:${LIVE_BRANCH}`))
  assert.match(transcript, /--body Generated atoms from sample-publisher\/widgets\. Prospective index assembly passed\./)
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
  assert.match(transcript, /gh pr create --repo Bespok3d\/main-index --base dev --head sample-publisher:atom-submission\/sample-publisher-widgets-prerelease-widget/)
})

test('a contributor atom whose release kind differs from the requested one is refused before any write', () => {
  const { result, transcript } = runContributorAtomSubmission(prereleaseWidgetAtom, { releaseKind: 'live' })
  assert.notEqual(result.status, 0)
  assert.match(result.stderr, /selected atom identity mismatch: widget/)
  assert.doesNotMatch(transcript, /forks|git push |gh pr create/)
})

test('a contributor atom declaring the Bespok3d list key is refused before any write', () => {
  const { result, transcript } = runContributorAtomSubmission(widgetAtom({ publisher: LIST_KEY }))
  assert.notEqual(result.status, 0)
  assert.match(result.stderr, /cannot publish under the Bespok3d list key: widget/)
  assert.doesNotMatch(transcript, /forks|git push |gh pr create/)
})

test('a contributor atom whose publisher is not a full fingerprint is refused before any write', () => {
  const { result, transcript } = runContributorAtomSubmission(widgetAtom({ publisher: 'sample-publisher' }))
  assert.notEqual(result.status, 0)
  assert.match(result.stderr, /publisher is not a full key fingerprint: widget/)
  assert.doesNotMatch(transcript, /forks|git push |gh pr create/)
})

test('contributor mode creates an absent fork and refuses an unrelated repository', () => {
  const created = runContributorAtomSubmission(liveWidgetAtom, { forkExists: false })
  assert.equal(created.result.status, 0, created.result.stderr)
  assert.match(created.transcript, /gh api --method POST repos\/Bespok3d\/main-index\/forks/)
  const unrelated = runContributorAtomSubmission(liveWidgetAtom, { forkParent: 'someone/other-index' })
  assert.notEqual(unrelated.result.status, 0)
  assert.match(unrelated.result.stderr, /is not a fork of Bespok3d\/main-index/)
  assert.doesNotMatch(unrelated.transcript, /git push |gh pr create/)
})

test('a fork with another name is found by its parent and used', () => {
  const { result, transcript } = runContributorAtomSubmission(liveWidgetAtom, { forkName: 'sample-publisher/b3-index' })
  assert.equal(result.status, 0, result.stderr)
  assert.match(transcript, /git remote add contributor https:\/\/x-access-token:fixture-token@github\.com\/sample-publisher\/b3-index\.git/)
  assert.doesNotMatch(transcript, /forks/)
})

test('a push to a fork that is still being created is retried', () => {
  const { result, transcript } = runContributorAtomSubmission(liveWidgetAtom, { forkExists: false, pushFailures: 2 })
  assert.equal(result.status, 0, result.stderr)
  assert.equal(transcript.match(/git push /g).length, 3)
  assert.equal(transcript.match(/^sleep /gm).length, 2)
  assert.match(transcript, /gh pr create/)
})

test('a failed push to a fork that already existed fails at once, without waiting', () => {
  const { result, transcript } = runContributorAtomSubmission(liveWidgetAtom, { pushFailures: 1 })
  assert.notEqual(result.status, 0)
  assert.match(result.stderr, /push to the fork failed after 1 attempts/)
  assert.equal(transcript.match(/git push /g).length, 1)
  assert.doesNotMatch(transcript, /^sleep /m)
  assert.doesNotMatch(transcript, /gh pr create/)
})

test('a rerun of the same release updates the branch and pull request already open', () => {
  const first = runContributorAtomSubmission(liveWidgetAtom, { runId: '42' })
  const rerun = runContributorAtomSubmission(liveWidgetAtom, { runId: '43', existingBranch: 'aabbccdd', openPullRequest: '71' })
  assert.equal(first.result.status, 0, first.result.stderr)
  assert.equal(rerun.result.status, 0, rerun.result.stderr)
  assert.match(first.transcript, new RegExp(`git switch -c ${LIVE_BRANCH}`))
  assert.match(rerun.transcript, new RegExp(`git push --force-with-lease=refs/heads/${LIVE_BRANCH}:aabbccdd contributor`))
  assert.match(rerun.result.stdout, /updated the open pull request #71/)
  assert.doesNotMatch(rerun.transcript, /gh pr create/)
})

test('a publisher key file is added to the key bucket under the source owner', () => {
  const { result, transcript } = runContributorAtomSubmission(liveWidgetAtom, { publisherKey: PUBLISHER_KEY })
  assert.equal(result.status, 0, result.stderr)
  assert.match(transcript, /git add atoms\/ keys\//)
  assert.match(transcript, /staged keys: sample-publisher-publisher\.pub\.asc/)
})

test('the script takes the key bucket path from the one the submission check uses', () => {
  const script = readFileSync(submitAtomsScript, 'utf8')
  assert.doesNotMatch(script, /-publisher\.pub\.asc/)
  assert.match(script, /node scripts\/bucket-key-path\.mjs "\$owner"/)
})

test('a publisher key file never replaces a different key already in the bucket', () => {
  const same = runContributorAtomSubmission(liveWidgetAtom, { publisherKey: PUBLISHER_KEY, upstreamKey: PUBLISHER_KEY })
  assert.equal(same.result.status, 0, same.result.stderr)
  const different = runContributorAtomSubmission(liveWidgetAtom, { publisherKey: PUBLISHER_KEY, upstreamKey: OTHER_KEY })
  assert.notEqual(different.result.status, 0)
  assert.match(different.result.stderr, /already holds a different key/)
  assert.doesNotMatch(different.transcript, /git push |gh pr create/)
})

test('the same publisher key exported again with other armor headers matches the bucket', () => {
  const { result } = runContributorAtomSubmission(liveWidgetAtom, { publisherKey: PUBLISHER_KEY_REEXPORTED, upstreamKey: PUBLISHER_KEY })
  assert.equal(result.status, 0, result.stderr)
})

test('a publisher key file that is not one public key is refused before any write', () => {
  const { result, transcript } = runContributorAtomSubmission(liveWidgetAtom, { publisherKey: 'not a key' })
  assert.notEqual(result.status, 0)
  assert.match(result.stderr, /is not exactly one armored public key/)
  assert.doesNotMatch(transcript, /git push |gh pr create/)
})

test('unresolved service prevents the fork write and PR', () => {
  const unresolvedAtom = { name: 'widget', require: [{ service: 'missing-service', cardinality: 'one' }] }
  assert.throws(() => assemble([unresolvedAtom], []), /missing-service/)
  const { result, transcript } = runContributorAtomSubmission(widgetAtom({ require: [{ service: 'unresolved' }] }))
  assert.notEqual(result.status, 0)
  assert.match(transcript, /assemble scripts\/assemble\.mjs/)
  assert.doesNotMatch(transcript, /forks|git push |gh pr create/)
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
