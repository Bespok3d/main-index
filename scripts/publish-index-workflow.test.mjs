// SPDX-FileCopyrightText: Copyright (C) 2026 unlucio and the Bespok3d contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
// publish-index.yml is the only place the registry signing key is used. Guarded here: the key reaches
// one job only, that job runs nothing from this repo or npm, its gpg command makes a signature the
// builder accepts, the verify job proves the pair before the publish job commits it to the branch it
// assembled, and the publish job, the only one that may write, runs nothing from npm.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import * as openpgp from 'openpgp'

import { importBuilderCore } from './assemble.mjs'

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..')
const workflow = readFileSync(join(repoRoot, '.github/workflows/publish-index.yml'), 'utf-8')
const SIGN_STEP = '- name: Sign index.json with the registry key'
const RUN_BLOCK_INDENT = '          '
const THROWAWAY_RSA_BITS = 2048

function jobSection(jobName) {
  const jobsText = workflow.slice(workflow.indexOf('\njobs:\n'))
  const start = jobsText.indexOf(`\n  ${jobName}:\n`)
  assert.ok(start >= 0, `publish-index.yml has no ${jobName} job`)
  const rest = jobsText.slice(start + 1)
  const nextJob = rest.slice(1).search(/\n {2}\S/)

  return nextJob < 0 ? rest : rest.slice(0, nextJob + 1)
}

function signStepScript() {
  const stepText = workflow.slice(workflow.indexOf(SIGN_STEP))
  const runLines = stepText.slice(stepText.indexOf('run: |\n') + 'run: |\n'.length).split('\n')
  const blockEnd = runLines.findIndex((line) => line !== '' && !line.startsWith(RUN_BLOCK_INDENT))

  return runLines.slice(0, blockEnd).map((line) => line.slice(RUN_BLOCK_INDENT.length)).join('\n')
}

function runSignStep(workDir, signingKey) {
  return spawnSync('bash', ['-e', '-c', signStepScript()], {
    cwd: workDir,
    env: { ...process.env, REGISTRY_SIGNING_KEY: signingKey },
    encoding: 'utf-8',
  })
}

test('the signing key reaches the sign job and no other', () => {
  const keyUses = workflow.match(/secrets\.REGISTRY_SIGNING_KEY/g) ?? []
  assert.equal(keyUses.length, 1)
  assert.match(jobSection('sign'), /secrets\.REGISTRY_SIGNING_KEY/)
  assert.match(workflow, /^permissions: \{\}$/m)
})

test('the sign job runs nothing from this repo or npm and holds no token rights', () => {
  const signJob = jobSection('sign')
  assert.match(signJob, /permissions: \{\}/)
  assert.doesNotMatch(signJob, /actions\/checkout|setup-node|npm |node /)
  assert.match(signJob, /gpg --batch --yes --armor --detach-sign --digest-algo SHA512 --output index\.json\.sig index\.json/)
})

test('dependencies come from the lockfile with their install scripts switched off', () => {
  assert.match(jobSection('assemble'), /run: npm ci --ignore-scripts/)
  assert.match(jobSection('verify'), /run: npm ci --ignore-scripts/)
  assert.doesNotMatch(workflow, /npm install/)
})

test('the job that may write to the repository runs nothing from npm', () => {
  const publishJob = jobSection('publish')
  assert.match(publishJob, /contents: write/)
  assert.doesNotMatch(publishJob, /setup-node|npm |node /)
  assert.match(jobSection('verify'), /permissions:\n\s+contents: read\n\s+steps:/)
})

test('the pair is verified before it is committed to the branch that was assembled', () => {
  const publishJob = jobSection('publish')
  assert.match(jobSection('verify'), /needs: \[assemble, sign\]/)
  assert.match(jobSection('verify'), /ref: \$\{\{ needs\.assemble\.outputs\.source-sha \}\}/)
  assert.match(jobSection('verify'), /run: node scripts\/verify-index\.mjs/)
  assert.match(publishJob, /needs: \[assemble, sign, verify\]/)
  assert.match(publishJob, /ref: \$\{\{ needs\.assemble\.outputs\.source-sha \}\}/)
  assert.match(publishJob, /git push origin "HEAD:refs\/heads\/\$\{INDEX_BRANCH\}"/)
  assert.match(jobSection('assemble'), /ref: \$\{\{ inputs\.branch \}\}/)
})

test('the publish job commits only the bytes whose hashes the sign job recorded', () => {
  const signJob = jobSection('sign')
  const publishJob = jobSection('publish')
  assert.match(signJob, /index-sha256: \$\{\{ steps\.signed\.outputs\.index-sha256 \}\}/)
  assert.match(signJob, /signature-sha256: \$\{\{ steps\.signed\.outputs\.signature-sha256 \}\}/)
  assert.match(signJob, /id: signed\n[\s\S]*sha256sum index\.json \|[\s\S]*sha256sum index\.json\.sig \|/)
  assert.match(publishJob, /INDEX_SHA256: \$\{\{ needs\.sign\.outputs\.index-sha256 \}\}/)
  assert.match(publishJob, /SIGNATURE_SHA256: \$\{\{ needs\.sign\.outputs\.signature-sha256 \}\}/)
  const hashCheck = publishJob.indexOf('sha256sum --check --strict -')
  assert.ok(hashCheck > 0, 'the publish job checks the hashes')
  assert.ok(hashCheck < publishJob.indexOf('Commit the signed index.json'), 'the check runs before the commit')
  assert.match(publishJob, /git add -f index\.json index\.json\.sig\n/)
})

test('a rerun of the whole workflow may upload the same artifacts again', () => {
  const uploads = workflow.match(/uses: actions\/upload-artifact@[\s\S]*?(?=\n\n|\n {6}- )/g) ?? []
  assert.equal(uploads.length, 2)
  uploads.forEach((upload) => assert.match(upload, /overwrite: true/))
})

test('the bot pushes with the token as a header, never inside the remote URL', () => {
  const publishJob = jobSection('publish')
  assert.match(publishJob, /persist-credentials: false/)
  assert.match(publishJob, /use_git_token "\$GH_TOKEN"\n\s+if git push/)
  assert.doesNotMatch(workflow, /x-access-token/)
})

test('a branch that moved during the run starts a fresh run; one that stood still fails the run', () => {
  const publishJob = jobSection('publish')
  assert.match(publishJob, /if \[ "\$\(git rev-parse FETCH_HEAD\)" = "\$SOURCE_SHA" \]; then\n[^\n]*\n\s+exit 1/)
  assert.match(publishJob, /gh workflow run "\$RERUN_WORKFLOW" --repo "\$GITHUB_REPOSITORY" --ref "\$INDEX_BRANCH"/)
  assert.match(publishJob, /actions: write/)
})

test('the sign step makes a signature the builder verifies against the key that made it', async () => {
  const workDir = await mkdtemp(join(tmpdir(), 'publish-index-sign-'))
  const { privateKey, publicKey } = await openpgp.generateKey({
    type: 'rsa',
    rsaBits: THROWAWAY_RSA_BITS,
    userIDs: [{ name: 'publish-index test key' }],
    format: 'armored',
  })
  const indexBytes = '{"schema_version": 1}\n'
  await writeFile(join(workDir, 'index.json'), indexBytes)

  const signRun = runSignStep(workDir, privateKey)

  assert.equal(signRun.status, 0, signRun.stderr)
  const signature = await readFile(join(workDir, 'index.json.sig'), 'utf-8')
  const builder = await importBuilderCore()
  assert.equal(await builder.verifyDetached(Buffer.from(indexBytes, 'utf-8'), signature, publicKey), true)
  await rm(workDir, { recursive: true, force: true })
})

test('the sign step refuses to run without a key and writes no signature', async () => {
  const workDir = await mkdtemp(join(tmpdir(), 'publish-index-sign-'))
  await writeFile(join(workDir, 'index.json'), '{}\n')

  const signRun = runSignStep(workDir, '')

  assert.notEqual(signRun.status, 0)
  assert.match(signRun.stdout, /REGISTRY_SIGNING_KEY is not set/)
  await assert.rejects(() => readFile(join(workDir, 'index.json.sig')))
  await rm(workDir, { recursive: true, force: true })
})
