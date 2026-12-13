// SPDX-FileCopyrightText: Copyright (C) 2026 unlucio and the Bespok3d contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
// The check on an org release passes an atom the list key signed and released by the org, plus the
// org's own list references, and refuses anything else the release token could try to land on main. A
// throwaway key stands in for the list key on the target branch, and a fake network serves the release.
// Run with: node --test scripts/submission-org.test.mjs

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import AdmZip from 'adm-zip'
import * as openpgp from 'openpgp'

import { importBuilderCore } from './assemble.mjs'
import { verifyOrgRelease } from './submission-org.mjs'

const builder = await importBuilderCore()
const DOWNLOAD_URL = 'https://github.com/Bespok3d/demo-plugin/releases/download/plugin-demo-plugin-v0.2.0/demo-plugin-0.2.0.b3'
const SOURCE_FINGERPRINT = 'sha256:demo-source'
const VERIFY_SCRIPT = fileURLToPath(new URL('./verify-submission.mjs', import.meta.url))

async function throwawayKey() {
  const pair = await openpgp.generateKey({ type: 'ecc', userIDs: [{ name: 'throwaway test key' }], format: 'armored' })
  const fingerprint = (await openpgp.readKey({ armoredKey: pair.publicKey })).getFingerprint()
  return { ...pair, fingerprint }
}

const listKey = await throwawayKey()
const strangerKey = await throwawayKey()

function demoManifest() {
  const files = [{ path: 'files/demo.cfg', sha256: '0'.repeat(64), mode: '644' }]
  return { name: 'demo-plugin', version: '0.2.0', publisher: listKey.fingerprint, fingerprint: SOURCE_FINGERPRINT, files }
}

// What the builder writes into the atom of the demo package: every field it derives from the manifest,
// then where the package is.
function demoAtom(atomChanges = {}) {
  const derivedFields = builder.sharedEntryFields(demoManifest())
  return { ...derivedFields, require: [], download_url: DOWNLOAD_URL, fingerprint: SOURCE_FINGERPRINT, ...atomChanges }
}

async function demoPackage(signingKey) {
  const manifestBytes = Buffer.from(JSON.stringify(demoManifest()))
  const zip = new AdmZip()
  zip.addFile('manifest.json', manifestBytes)
  zip.addFile('manifest.json.sig', Buffer.from(await builder.signDetached(manifestBytes, signingKey)))
  zip.addFile('files/demo.cfg', Buffer.from('[demo]\n'))
  return zip.toBuffer()
}

function fakeFetch(servedFiles) {
  return async function fetchServed(url) {
    const body = servedFiles[url]
    return body === undefined ? new Response('not found', { status: 404 }) : new Response(body)
  }
}

function git(repoDir, args) {
  return execFileSync('git', ['-c', 'user.name=test', '-c', 'user.email=test@example.invalid', ...args], { cwd: repoDir, encoding: 'utf8' }).trim()
}

function writeFiles(repoDir, files) {
  Object.entries(files).forEach(([path, text]) => {
    mkdirSync(dirname(join(repoDir, path)), { recursive: true })
    writeFileSync(join(repoDir, path), text)
  })
}

function commitAll(repoDir, message) {
  git(repoDir, ['add', '-A'])
  git(repoDir, ['commit', '--allow-empty', '-q', '-m', message])
  return git(repoDir, ['rev-parse', 'HEAD'])
}

const BASE_FILES = {
  'atoms/demo-plugin.atom.json': JSON.stringify(demoAtom({ version: '0.1.0' })),
  'atoms/outside-plugin.atom.json': JSON.stringify(demoAtom({ name: 'outside-plugin', publisher: strangerKey.fingerprint })),
  'atoms/unreadable-plugin.atom.json': '{ not json',
  'keys/bespok3d-list.pub.asc': listKey.publicKey,
  'lists/demo-plugin.json': JSON.stringify({ name: 'Demo', url: 'https://github.com/Bespok3d/demo-plugin/releases/latest/download/index.json' }),
}

// A throwaway repository holding the base and a release that writes `headFiles` and deletes
// `deletedPaths`, handed to `useRepo(repoDir, baseSha, headSha)`.
async function withReleaseRepo(headFiles, deletedPaths, useRepo) {
  const repoDir = mkdtempSync(join(tmpdir(), 'b3-org-release-'))
  try {
    git(repoDir, ['init', '-q'])
    writeFiles(repoDir, BASE_FILES)
    const baseSha = commitAll(repoDir, 'base')
    writeFiles(repoDir, headFiles)
    deletedPaths.forEach((path) => rmSync(join(repoDir, path)))
    const headSha = commitAll(repoDir, 'release')
    return await useRepo(repoDir, baseSha, headSha)
  } finally {
    rmSync(repoDir, { recursive: true, force: true })
  }
}

async function problemsOf(headFiles, { signingKey = listKey.privateKey, served = {}, deletedPaths = [] } = {}) {
  const fetchImpl = fakeFetch({ [DOWNLOAD_URL]: await demoPackage(signingKey), ...served })
  const problems = await withReleaseRepo(headFiles, deletedPaths, (repoDir, baseSha, headSha) => verifyOrgRelease({ repoDir, baseSha, headSha, fetchImpl, builder }))
  return problems.join('\n')
}

function atomFile(atomChanges) {
  return { 'atoms/demo-plugin.atom.json': JSON.stringify(demoAtom(atomChanges)) }
}

function listFile(name, list) {
  return { [`lists/${name}.json`]: JSON.stringify(list) }
}

test('an atom the list key signed and the org released passes, with its list reference', async () => {
  const list = { name: 'Demo plugin', url: 'https://github.com/Bespok3d/demo-plugin/releases/latest/download/index.json' }
  assert.equal(await problemsOf({ ...atomFile(), ...listFile('demo-plugin', list) }), '')
})

test('a collection of the org passes with no package to download', async () => {
  const collection = { name: 'demo-collection', kind: 'collection', version: '1.0.0', publisher: listKey.fingerprint, members: ['demo-plugin'] }
  assert.equal(await problemsOf({ 'atoms/demo-collection.atom.json': JSON.stringify(collection) }), '')
})

test('any file beyond atoms and list references is refused', async () => {
  const problems = await problemsOf({ ...atomFile(), 'scripts/assemble.mjs': '// rewritten\n', 'keys/someone-publisher.pub.asc': 'key\n' })
  assert.match(problems, /scripts\/assemble\.mjs: a release may only add or change/)
  assert.match(problems, /keys\/someone-publisher\.pub\.asc: a release may only add or change/)
})

test('deleting an atom is refused', async () => {
  assert.match(await problemsOf({}, { deletedPaths: ['atoms/outside-plugin.atom.json'] }), /atoms\/outside-plugin\.atom\.json: a release may only add or change/)
})

test('an atom published under another key is refused', async () => {
  assert.match(await problemsOf(atomFile({ publisher: strangerKey.fingerprint })), /the publisher is not the Bespok3d list key/)
})

test('taking over an atom listed under another publisher is refused', async () => {
  const headFiles = { 'atoms/outside-plugin.atom.json': JSON.stringify(demoAtom({ name: 'outside-plugin', version: '0.3.0' })) }
  assert.match(await problemsOf(headFiles), /the atom is already listed under another publisher/)
})

test('a Staging build or an older version is refused on main', async () => {
  assert.match(await problemsOf(atomFile({ version: '0.2.0-pre.1' })), /the version is not a Live MAJOR\.MINOR\.PATCH/)
  assert.match(await problemsOf(atomFile({ version: '0.0.9' })), /the version 0\.0\.9 is not newer than the listed 0\.1\.0/)
})

test('replacing a listed atom that cannot be read is refused', async () => {
  const headFiles = { 'atoms/unreadable-plugin.atom.json': JSON.stringify(demoAtom({ name: 'unreadable-plugin' })) }
  assert.match(await problemsOf(headFiles), /atoms\/unreadable-plugin\.atom\.json: the listed atom cannot be read/)
})

test('an atom named unlike its file is refused', async () => {
  assert.match(await problemsOf(atomFile({ name: 'other-plugin' })), /the atom is named other-plugin, not demo-plugin/)
})

test('a release outside the org is refused', async () => {
  const outsideUrl = 'https://github.com/someone/demo-plugin/releases/download/v0.2.0/demo-plugin-0.2.0.b3'
  assert.match(await problemsOf(atomFile({ download_url: outsideUrl })), /download_url is not a Bespok3d release/)
})

test('a package signed by another key or not downloadable is refused', async () => {
  assert.match(await problemsOf(atomFile(), { signingKey: strangerKey.privateKey }), /its package signature does not check out against the publisher key/)
  assert.match(await problemsOf(atomFile(), { served: { [DOWNLOAD_URL]: undefined } }), /its download_url cannot be downloaded/)
})

test('a list reference to anything but the org repository it is named after is refused', async () => {
  const elsewhere = { name: 'Demo', url: 'https://github.com/someone/demo-plugin/releases/latest/download/index.json' }
  assert.match(await problemsOf(listFile('demo-plugin', elsewhere)), /the list url is not https:\/\/github\.com\/Bespok3d\/demo-plugin\//)
  assert.match(await problemsOf(listFile('demo-plugin', { ...elsewhere, extra: true })), /is not exactly \{ name, url \}/)
  const nameless = { name: ' ', url: 'https://github.com/Bespok3d/demo-plugin/releases/latest/download/index.json' }
  assert.match(await problemsOf(listFile('demo-plugin', nameless)), /the list reference has no name/)
})

const RELEASE_LOGIN = 'index-bot'
const MAINTAINER_LOGIN = 'a-maintainer'

function runCheck(targetBranch, { author, triggeredBy = author, releaseLogin = RELEASE_LOGIN }) {
  return function runFromThisRepo(repoDir, baseSha, headSha) {
    const env = {
      ...process.env,
      B3D_BASE_REPO: 'Bespok3d/main-index',
      B3D_HEAD_REPO: 'Bespok3d/main-index',
      B3D_PR_AUTHOR: author,
      B3D_TRIGGERED_BY: triggeredBy,
      B3D_RELEASE_LOGIN: releaseLogin,
      B3D_BASE_SHA: baseSha,
      B3D_HEAD_SHA: headSha,
      B3D_TARGET_BRANCH: targetBranch,
    }
    return spawnSync('node', [VERIFY_SCRIPT], { cwd: repoDir, encoding: 'utf8', env })
  }
}

function assertCheckedAsOrgRelease(checked) {
  assert.equal(checked.status, 1, checked.stdout)
  assert.match(checked.stderr, /README\.md: a release may only add or change/)
}

test('a pull request the release token opened into main is checked as an org release, whatever its branch', async () => {
  const checked = await withReleaseRepo({ 'README.md': 'docs\n' }, [], runCheck('main', { author: 'Index-Bot' }))
  assertCheckedAsOrgRelease(checked)
})

test('a change the release token pushed onto a maintainer pull request into main is checked as an org release', async () => {
  const checked = await withReleaseRepo({ 'README.md': 'docs\n' }, [], runCheck('main', { author: MAINTAINER_LOGIN, triggeredBy: RELEASE_LOGIN }))
  assertCheckedAsOrgRelease(checked)
})

test('while the release login is unset every pull request of this repository into main is an org release', async () => {
  const checked = await withReleaseRepo({ 'README.md': 'docs\n' }, [], runCheck('main', { author: MAINTAINER_LOGIN, releaseLogin: '' }))
  assertCheckedAsOrgRelease(checked)
  assert.match(checked.stderr, /MAIN_INDEX_TOKEN_LOGIN is not set/)
})

test('a maintainer pull request, or any one into dev, is left to the maintainer who merges it', async () => {
  const intoDev = await withReleaseRepo({ 'README.md': 'docs\n' }, [], runCheck('dev', { author: RELEASE_LOGIN }))
  assert.equal(intoDev.status, 0, intoDev.stderr)
  assert.match(intoDev.stdout, /no submission to check/)
  const promotion = await withReleaseRepo({ 'README.md': 'docs\n' }, [], runCheck('main', { author: MAINTAINER_LOGIN }))
  assert.equal(promotion.status, 0, promotion.stderr)
  assert.match(promotion.stdout, /no submission to check/)
})
