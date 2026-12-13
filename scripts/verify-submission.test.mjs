// SPDX-FileCopyrightText: Copyright (C) 2026 unlucio and the Bespok3d contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
// The check on a pull request from a fork passes a plugin released and signed by its author, and refuses
// every way a submission could list itself as Bespok3d's, list a package the app would not install, or
// slip in a change beyond its atom and its key. A throwaway git repo holds the base and the pull request,
// and a fake network serves the release and the author's publisher repository.
// Run with: node --test scripts/verify-submission.test.mjs

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import AdmZip from 'adm-zip'
import * as openpgp from 'openpgp'

import { importBuilderCore } from './assemble.mjs'
import { LIST_SIGNER_FINGERPRINT } from './list-signer.mjs'
import { verifySubmission } from './verify-submission.mjs'

const builder = await importBuilderCore()
const AUTHOR = 'someone'
const DOWNLOAD_URL = `https://github.com/${AUTHOR}/demo-plugin/releases/download/v0.1.0/demo-plugin-0.1.0.b3`
const SOURCE_FINGERPRINT = 'sha256:demo-source'
const VERIFY_SCRIPT = fileURLToPath(new URL('./verify-submission.mjs', import.meta.url))
const LIST_PUBLIC_KEY = readFileSync(new URL('../keys/bespok3d-list.pub.asc', import.meta.url), 'utf8')

async function throwawayKey() {
  const pair = await openpgp.generateKey({ type: 'ecc', userIDs: [{ name: 'throwaway test key' }], format: 'armored' })
  const fingerprint = (await openpgp.readKey({ armoredKey: pair.publicKey })).getFingerprint()
  return { ...pair, fingerprint }
}

const authorKey = await throwawayKey()
const strangerKey = await throwawayKey()

// What the builder writes into the atom of the demo package: every field it derives from the manifest,
// then where the package is.
function demoAtom(atomChanges = {}) {
  const derivedFields = builder.sharedEntryFields(demoManifest({}))
  return { ...derivedFields, require: [], download_url: DOWNLOAD_URL, fingerprint: SOURCE_FINGERPRINT, ...atomChanges }
}

function demoManifest(manifestChanges) {
  const files = [{ path: 'files/demo.cfg', sha256: '0'.repeat(64), mode: '644' }]
  return { name: 'demo-plugin', version: '0.1.0', publisher: authorKey.fingerprint, fingerprint: SOURCE_FINGERPRINT, files, ...manifestChanges }
}

async function demoPackage({ manifestChanges = {}, signingKey = authorKey.privateKey, signed = true } = {}) {
  const manifestBytes = Buffer.from(JSON.stringify(demoManifest(manifestChanges)))
  const zip = new AdmZip()
  zip.addFile('manifest.json', manifestBytes)
  if (signed) zip.addFile('manifest.json.sig', Buffer.from(await builder.signDetached(manifestBytes, signingKey)))
  zip.addFile('files/demo.cfg', Buffer.from('[demo]\n'))
  return zip.toBuffer()
}

function publisherRepoKeyUrl(fingerprint) {
  return `https://raw.githubusercontent.com/${AUTHOR}/bespok3d-publisher/HEAD/keys/${fingerprint.toLowerCase()}/key.asc`
}

// The contents API answers with the file's description, not the file, unless the raw file is asked for.
const CONTENTS_API_URL = /^https:\/\/api\.github\.com\/repos\/[^/]+\/[^/]+\/contents\//
const CONTENTS_DESCRIPTION = JSON.stringify({ type: 'file', encoding: 'base64' })

function fakeFetch(servedFiles) {
  return async function fetchServed(url, request) {
    const body = servedFiles[url]
    if (body === undefined) return new Response('not found', { status: 404 })
    const asksForRawFile = request?.headers?.Accept === 'application/vnd.github.raw'
    return CONTENTS_API_URL.test(url) && !asksForRawFile ? new Response(CONTENTS_DESCRIPTION) : new Response(body)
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

// A submodule entry has no text for git show to print, so it stands for a file the check cannot read.
const SUBMODULE_COMMIT = '1'.repeat(40)

function commitAll(repoDir, message, submodulePaths = []) {
  git(repoDir, ['add', '-A'])
  submodulePaths.forEach((path) => git(repoDir, ['update-index', '--add', '--cacheinfo', `160000,${SUBMODULE_COMMIT},${path}`]))
  git(repoDir, ['commit', '--allow-empty', '-q', '-m', message])
  return git(repoDir, ['rev-parse', 'HEAD'])
}

const PUBLISHED_LIST_URL = 'https://github.com/Bespok3d/main-list/releases/latest/download/index.json'
const PUBLISHED_LIST = { plugins: [{ name: 'list-plugin', provides: [{ service: 'list-service' }] }] }
const CONTENTS_LIST_URL = 'https://api.github.com/repos/Bespok3d/older-list/contents/index.json'
const CONTENTS_LIST = { plugins: [{ name: 'older-list-plugin', provides: [{ service: 'older-list-service' }] }] }

const BASE_FILES = {
  'atoms/listed-plugin.atom.json': JSON.stringify(demoAtom({ name: 'listed-plugin', provides: ['atom-service'] })),
  'keys/bespok3d-list.pub.asc': LIST_PUBLIC_KEY,
  'lists/.gitkeep': '',
  'lists/main.json': JSON.stringify({ name: 'Main', url: PUBLISHED_LIST_URL }),
  'lists/older.json': JSON.stringify({ name: 'Older', url: 'github:Bespok3d/older-list/index.json' }),
  'scripts/assemble.mjs': '// assembles\n',
}

const DEFAULT_SERVED = { [publisherRepoKeyUrl(authorKey.fingerprint)]: authorKey.publicKey }

// A throwaway repository holding the base and a pull request that writes `headFiles`, deletes
// `deletedPaths` and adds `submodulePaths`, handed to `useRepo(repoDir, baseSha, headSha)`.
async function withSubmissionRepo(headFiles, { deletedPaths = [], submodulePaths = [] }, useRepo) {
  const repoDir = mkdtempSync(join(tmpdir(), 'b3-submission-'))
  try {
    git(repoDir, ['init', '-q'])
    writeFiles(repoDir, BASE_FILES)
    const baseSha = commitAll(repoDir, 'base')
    writeFiles(repoDir, headFiles)
    deletedPaths.forEach((path) => rmSync(join(repoDir, path)))
    const headSha = commitAll(repoDir, 'submission', submodulePaths)
    return await useRepo(repoDir, baseSha, headSha)
  } finally {
    rmSync(repoDir, { recursive: true, force: true })
  }
}

// The problems the check finds in such a pull request, with `served` laid over what the network serves.
async function problemsOf(headFiles, { served = DEFAULT_SERVED, packageOptions = {}, targetBranch = 'dev', builderCore = builder, ...repoChanges } = {}) {
  const publishedLists = { [PUBLISHED_LIST_URL]: JSON.stringify(PUBLISHED_LIST), [CONTENTS_LIST_URL]: JSON.stringify(CONTENTS_LIST) }
  const networkFiles = { [DOWNLOAD_URL]: await demoPackage(packageOptions), ...publishedLists, ...served }
  const fetchImpl = fakeFetch(networkFiles)
  return withSubmissionRepo(headFiles, repoChanges, (repoDir, baseSha, headSha) => verifySubmission({ repoDir, baseSha, headSha, targetBranch, fetchImpl, builder: builderCore }))
}

function demoAtomFile(atomChanges) {
  return { 'atoms/demo-plugin.atom.json': JSON.stringify(demoAtom(atomChanges)) }
}

test('a plugin released and signed by its author passes', async () => {
  assert.deepEqual(await problemsOf(demoAtomFile()), [])
})

test('the release api url shape passes too', async () => {
  const apiUrl = `https://api.github.com/repos/${AUTHOR}/demo-plugin/releases/assets/1`
  const served = { ...DEFAULT_SERVED, [apiUrl]: await demoPackage() }
  assert.deepEqual(await problemsOf(demoAtomFile({ download_url: apiUrl }), { served }), [])
})

test('a first submission with its key in the bucket passes', async () => {
  const headFiles = { ...demoAtomFile(), [`keys/${AUTHOR}-publisher.pub.asc`]: authorKey.publicKey }
  assert.deepEqual(await problemsOf(headFiles, { served: {} }), [])
})

test('a change to the published lists or the signed index is refused', async () => {
  const problems = await problemsOf({ ...demoAtomFile(), 'lists/main.json': '{"x":1}', 'index.json': '{}' })
  assert.equal(problems.filter((problem) => /published lists or the signed index/.test(problem)).length, 2)
})

test('a submission that also changes another file is refused', async () => {
  const problems = await problemsOf({ ...demoAtomFile(), 'scripts/assemble.mjs': '// changed\n' })
  assert.match(problems.join('\n'), /scripts\/assemble\.mjs: an atom submission may only/)
})

test('a submission that deletes an atom is refused', async () => {
  const problems = await problemsOf(demoAtomFile(), { deletedPaths: ['atoms/listed-plugin.atom.json'] })
  assert.match(problems.join('\n'), /atoms\/listed-plugin\.atom\.json: an atom submission may only/)
})

test('a submission that replaces a key in the bucket is refused', async () => {
  const problems = await problemsOf({ ...demoAtomFile(), 'keys/bespok3d-list.pub.asc': authorKey.publicKey })
  assert.match(problems.join('\n'), /keys\/bespok3d-list\.pub\.asc: an atom submission may only/)
})

test('an atom that is not valid JSON is refused', async () => {
  assert.match((await problemsOf({ 'atoms/demo-plugin.atom.json': '{' })).join('\n'), /not valid JSON/)
})

test('an atom named unlike its file is refused', async () => {
  assert.match((await problemsOf(demoAtomFile({ name: 'other' }))).join('\n'), /named other/)
})

test('a collection or an adapter is refused', async () => {
  assert.match((await problemsOf(demoAtomFile({ kind: 'collection' }))).join('\n'), /only plugins can be submitted/)
  assert.match((await problemsOf(demoAtomFile({ kind: 'adapter' }))).join('\n'), /only plugins can be submitted/)
})

test('a publisher that is not a full fingerprint is refused', async () => {
  assert.match((await problemsOf(demoAtomFile({ publisher: authorKey.fingerprint.slice(24) }))).join('\n'), /not a full key fingerprint/)
  assert.match((await problemsOf(demoAtomFile({ publisher: [authorKey.fingerprint] }))).join('\n'), /not a full key fingerprint/)
})

test('the listed publisher written in capitals is the same publisher', async () => {
  const listedAtom = demoAtom({ name: 'listed-plugin', version: '0.2.0', publisher: authorKey.fingerprint.toUpperCase(), provides: ['atom-service'] })
  const manifestChanges = { name: 'listed-plugin', version: '0.2.0', provides: ['atom-service'] }
  const problems = await problemsOf({ 'atoms/listed-plugin.atom.json': JSON.stringify(listedAtom) }, { packageOptions: { manifestChanges } })
  assert.deepEqual(problems, [])
})

test('Bespok3d as the author is refused', async () => {
  assert.match((await problemsOf(demoAtomFile({ author: 'bespoked' }))).join('\n'), /the author is Bespok3d/)
  assert.match((await problemsOf(demoAtomFile({ author: 'Bespok 3D' }))).join('\n'), /the author is Bespok3d/)
  assert.match((await problemsOf(demoAtomFile({ author: ['bespoked'] }))).join('\n'), /the author is not a name/)
  assert.deepEqual(await problemsOf(demoAtomFile({ author: 'someone' }), { packageOptions: { manifestChanges: { author: 'someone' } } }), [])
})

test('a Staging build goes to dev, a Live release to either branch', async () => {
  const stagingAtom = demoAtomFile({ version: '0.1.0-pre' })
  const stagingPackage = { manifestChanges: { version: '0.1.0-pre' } }
  assert.match((await problemsOf(stagingAtom, { packageOptions: stagingPackage, targetBranch: 'main' })).join('\n'), /a Staging version \(-pre\) goes to dev, the Staging list, not main/)
  assert.deepEqual(await problemsOf(stagingAtom, { packageOptions: stagingPackage, targetBranch: 'dev' }), [])
  assert.deepEqual(await problemsOf(demoAtomFile(), { targetBranch: 'main' }), [])
})

test('the Bespok3d list key as publisher is refused', async () => {
  assert.match((await problemsOf(demoAtomFile({ publisher: LIST_SIGNER_FINGERPRINT.toUpperCase() }))).join('\n'), /Bespok3d list key/)
})

test('a new publisher for an atom already listed is refused', async () => {
  const headFiles = { 'atoms/listed-plugin.atom.json': JSON.stringify(demoAtom({ name: 'listed-plugin', publisher: strangerKey.fingerprint })) }
  assert.match((await problemsOf(headFiles)).join('\n'), /differs from the one this atom is already listed under/)
})

test('a download that is not a GitHub release, or is a Bespok3d one, is refused', async () => {
  assert.match((await problemsOf(demoAtomFile({ download_url: 'https://example.com/demo.b3' }))).join('\n'), /not a GitHub release url/)
  assert.match((await problemsOf(demoAtomFile({ download_url: 'https://github.com/Bespok3d/demo/releases/download/v1/demo.b3' }))).join('\n'), /is a Bespok3d release/)
})

test('a publisher whose key the author does not publish is refused', async () => {
  assert.match((await problemsOf(demoAtomFile(), { served: {} })).join('\n'), /no key with fingerprint/)
})

test('a published key file that holds a second key is refused', async () => {
  const served = { [publisherRepoKeyUrl(authorKey.fingerprint)]: `${authorKey.publicKey}\n${strangerKey.publicKey}` }
  assert.match((await problemsOf(demoAtomFile(), { served })).join('\n'), /no key with fingerprint/)
})

// Each url is served, so only the url check stands between it and a listing under the wrong account.
test('a download url the client would rewrite, or that is no release asset, is refused', async () => {
  const releasePath = 'releases/download/v0.1.0/demo-plugin-0.1.0.b3'
  const refusedUrls = [
    `https://github.com/victim/x/../../${AUTHOR}/demo-plugin/${releasePath}`,
    `https://github.com/victim/x/%2e%2e/%2e%2e/${AUTHOR}/demo-plugin/${releasePath}`,
    `https://github.com/${AUTHOR}\\demo-plugin/${releasePath}`,
    `https://GitHub.com/${AUTHOR}/demo-plugin/${releasePath}`,
    `https://github.com/${AUTHOR}/demo-plugin/raw/main/demo-plugin-0.1.0.b3`,
  ]
  const packageBytes = await demoPackage()
  const served = Object.fromEntries([...Object.entries(DEFAULT_SERVED), ...refusedUrls.map((url) => [url, packageBytes])])
  const victimKey = { [`keys/victim-publisher.pub.asc`]: authorKey.publicKey }
  const problems = await Promise.all(refusedUrls.map((url) => problemsOf({ ...demoAtomFile({ download_url: url }), ...victimKey }, { served })))
  problems.forEach((found) => assert.match(found.join('\n'), /download_url is not a GitHub release url/))
})

test('a release that cannot be downloaded is refused', async () => {
  const unreachable = `https://github.com/${AUTHOR}/demo-plugin/releases/download/v9/missing.b3`
  assert.match((await problemsOf(demoAtomFile({ download_url: unreachable }))).join('\n'), /cannot be downloaded/)
})

test('a download that is not a package is refused', async () => {
  const served = { ...DEFAULT_SERVED, [DOWNLOAD_URL]: 'plain text' }
  assert.match((await problemsOf(demoAtomFile(), { served })).join('\n'), /not a package/)
})

test('an unsigned package is refused', async () => {
  assert.match((await problemsOf(demoAtomFile(), { packageOptions: { signed: false } })).join('\n'), /not signed/)
})

test('a package signed by another key is refused', async () => {
  const problems = await problemsOf(demoAtomFile(), { packageOptions: { signingKey: strangerKey.privateKey } })
  assert.match(problems.join('\n'), /signature does not check out/)
})

test('a package holding another plugin, version, publisher or source is refused', async () => {
  const cases = [
    [{ name: 'other' }, /holds other/],
    [{ version: '0.0.9' }, /version 0\.0\.9/],
    [{ version: ['0.1.0'] }, /version 0\.1\.0, not 0\.1\.0/],
    [{ publisher: strangerKey.fingerprint }, /different publisher/],
    [{ fingerprint: 'sha256:other' }, /fingerprint differs/],
    [{ files: [] }, /lists no files/],
  ]
  const problems = await Promise.all(cases.map(([manifestChanges]) => problemsOf(demoAtomFile(), { packageOptions: { manifestChanges } })))
  cases.forEach(([, expected], position) => assert.match(problems[position].join('\n'), expected))
})

test('an atom field its signed package does not give is refused', async () => {
  assert.match((await problemsOf(demoAtomFile({ homepage: 'https://example.com' }))).join('\n'), /carries homepage, which this index's builder does not write from its signed package/)
  assert.match((await problemsOf(demoAtomFile({ hidden_note: 'trust me' }))).join('\n'), /carries hidden_note/)
  const packageOptions = { manifestChanges: { homepage: 'https://example.com' } }
  assert.deepEqual(await problemsOf(demoAtomFile({ homepage: 'https://example.com' }), { packageOptions }), [])
})

test('every field the builder derives must be in the atom as its signed package says', async () => {
  const cases = [
    [demoAtomFile({ provides: ['claimed-service'] }), {}, /its provides differs from what its signed package says/],
    [demoAtomFile(), { manifestChanges: { require: [{ service: 'list-service' }] } }, /its require differs/],
    [demoAtomFile({ description: 'Not what the package says.' }), {}, /its description differs/],
    [demoAtomFile({ title: undefined }), {}, /it leaves out title, which its signed package gives/],
    [demoAtomFile({ requires: { capabilities: [] }, printer_specific: true }), {}, /its printer_specific differs/],
  ]
  const problems = await Promise.all(cases.map(([headFiles, packageOptions]) => problemsOf(headFiles, { packageOptions })))
  cases.forEach(([, , expected], position) => assert.match(problems[position].join('\n'), expected))
})

test('a changelog link the release rewrote passes, and one left out is refused', async () => {
  const packageOptions = { manifestChanges: { changelog: 'CHANGELOG.md' } }
  const releasedChangelog = 'https://github.com/someone/demo-plugin/releases/download/v0.1.0/demo-plugin-0.1.0-CHANGELOG.md'
  assert.deepEqual(await problemsOf(demoAtomFile({ changelog_url: releasedChangelog }), { packageOptions }), [])
  assert.match((await problemsOf(demoAtomFile(), { packageOptions })).join('\n'), /it leaves out changelog_url/)
})

test('the release kind the publish step stamps on an atom passes only when it fits the version', async () => {
  assert.deepEqual(await problemsOf(demoAtomFile({ release_kind: 'live' })), [])
  assert.match((await problemsOf(demoAtomFile({ release_kind: 'prerelease' }))).join('\n'), /release_kind is not live, prerelease or draft, or does not match the version/)
  assert.match((await problemsOf(demoAtomFile({ release_kind: 'nightly' }))).join('\n'), /release_kind is not live/)
})

test('a doc or changelog link that is not text is refused', async () => {
  assert.match((await problemsOf(demoAtomFile({ doc_url: 5 }))).join('\n'), /doc_url is not a link/)
  assert.match((await problemsOf(demoAtomFile({ changelog_url: null }))).join('\n'), /changelog_url is not a link/)
})

test('a derived field with its keys in another order passes', async () => {
  const packageOptions = { manifestChanges: { config: { volume: 5, muted: false } } }
  assert.deepEqual(await problemsOf(demoAtomFile({ config: { muted: false, volume: 5 } }), { packageOptions }), [])
})

const ROOT_FLAG_FIELDS = ['declares_root', 'runas_classes']

// A builder that derives no root flag, the way the builders before the root flags do.
const flaglessBuilder = {
  ...builder,
  sharedEntryFields(manifest) {
    const derivedEntry = builder.sharedEntryFields(manifest)
    return Object.fromEntries(Object.entries(derivedEntry).filter(([field]) => !ROOT_FLAG_FIELDS.includes(field)))
  },
}

test('an atom saying its plugin does not run as root is refused when the builder derives no such flag', async () => {
  const options = { builderCore: flaglessBuilder }
  assert.match((await problemsOf(demoAtomFile({ declares_root: false, runas_classes: undefined }), options)).join('\n'), /carries declares_root/)
  assert.match((await problemsOf(demoAtomFile({ declares_root: undefined, runas_classes: [] }), options)).join('\n'), /carries runas_classes/)
})

// A builder that derives the root flags from the signed manifest, the way a newer builder does.
const rootDerivingBuilder = {
  ...builder,
  sharedEntryFields(manifest) {
    return { ...builder.sharedEntryFields(manifest), declares_root: true, runas_classes: ['root'] }
  },
}

test('a root flag must say what the signed package says', async () => {
  const options = { builderCore: rootDerivingBuilder }
  assert.match((await problemsOf(demoAtomFile({ declares_root: false }), options)).join('\n'), /its declares_root differs from what its signed package says about running as root/)
  assert.match((await problemsOf(demoAtomFile({ declares_root: true, runas_classes: [] }), options)).join('\n'), /its runas_classes differs/)
  assert.match((await problemsOf(demoAtomFile({ declares_root: undefined }), options)).join('\n'), /it leaves out declares_root/)
  assert.deepEqual(await problemsOf(demoAtomFile({ declares_root: true, runas_classes: ['root'] }), options), [])
})

test('an added key no atom of the pull request proves is refused', async () => {
  const problems = await problemsOf({ [`keys/${AUTHOR}-publisher.pub.asc`]: strangerKey.publicKey })
  assert.match(problems.join('\n'), /no atom in this pull request is released by someone and signed with this key/)
})

test('an added key file that is not exactly one public key is refused', async () => {
  const keyPath = `keys/${AUTHOR}-publisher.pub.asc`
  const privateKeyProblems = await problemsOf({ ...demoAtomFile(), [keyPath]: authorKey.privateKey })
  const twoKeyProblems = await problemsOf({ ...demoAtomFile(), [keyPath]: `${authorKey.publicKey}\n${strangerKey.publicKey}` })
  assert.match(privateKeyProblems.join('\n'), /not exactly one public key/)
  assert.match(twoKeyProblems.join('\n'), /not exactly one public key/)
})

test('the Bespok3d list key added under an account is refused', async () => {
  assert.match((await problemsOf({ [`keys/${AUTHOR}-publisher.pub.asc`]: LIST_PUBLIC_KEY })).join('\n'), /is the Bespok3d list key/)
})

test('a pull request that touches neither atoms nor keys is left to the ordinary review', async () => {
  assert.deepEqual(await problemsOf({ 'README.md': 'docs\n' }), [])
})

test('a new version of a listed plugin passes', async () => {
  const listedAtomPath = 'atoms/listed-plugin.atom.json'
  const headFiles = { [listedAtomPath]: JSON.stringify(demoAtom({ name: 'listed-plugin', version: '0.2.0', provides: ['atom-service'] })) }
  const problems = await problemsOf(headFiles, { packageOptions: { manifestChanges: { name: 'listed-plugin', version: '0.2.0', provides: ['atom-service'] } } })
  assert.deepEqual(problems, [])
})

test('a version that is not newer than the listed one, or not a release version, is refused', async () => {
  const listedAtomPath = 'atoms/listed-plugin.atom.json'
  const sameVersion = await problemsOf({ [listedAtomPath]: JSON.stringify(demoAtom({ name: 'listed-plugin', provides: ['atom-service'], fingerprint: 'sha256:rebuilt' })) })
  const olderVersion = await problemsOf({ [listedAtomPath]: JSON.stringify(demoAtom({ name: 'listed-plugin', version: '0.0.9', provides: ['atom-service'] })) })
  assert.match(sameVersion.join('\n'), /the version 0\.1\.0 is not newer than the listed 0\.1\.0/)
  assert.match(olderVersion.join('\n'), /the version 0\.0\.9 is not newer than the listed 0\.1\.0/)
  assert.match((await problemsOf(demoAtomFile({ version: 'v1' }))).join('\n'), /the version is not MAJOR\.MINOR\.PATCH/)
})

test('a service another listed atom provides is refused', async () => {
  assert.match((await problemsOf(demoAtomFile({ provides: ['atom-service'] }))).join('\n'), /provides atom-service, which another plugin already provides/)
})

test('a service a plugin on a published list provides is refused', async () => {
  const problems = await problemsOf(demoAtomFile({ provides: [{ service: 'list-service' }] }))
  assert.match(problems.join('\n'), /provides list-service, which another plugin already provides/)
})

test('two plugins in one pull request that provide the same service are both refused', async () => {
  const headFiles = { ...demoAtomFile({ provides: ['new-service'] }), 'atoms/second-plugin.atom.json': JSON.stringify(demoAtom({ name: 'second-plugin', provides: ['new-service'] })) }
  const problems = (await problemsOf(headFiles)).join('\n')
  assert.match(problems, /demo-plugin\.atom\.json: it provides new-service, which another plugin already provides/)
  assert.match(problems, /second-plugin\.atom\.json: it provides new-service, which another plugin already provides/)
})

test('a service one listed plugin hands over to a new plugin in the same pull request is not refused', async () => {
  const listedDownloadUrl = `https://github.com/${AUTHOR}/listed-plugin/releases/download/v0.2.0/listed-plugin-0.2.0.b3`
  const listedAtom = demoAtom({ name: 'listed-plugin', version: '0.2.0', download_url: listedDownloadUrl, provides: [] })
  const headFiles = { ...demoAtomFile({ provides: ['atom-service'] }), 'atoms/listed-plugin.atom.json': JSON.stringify(listedAtom) }
  const listedPackage = await demoPackage({ manifestChanges: { name: 'listed-plugin', version: '0.2.0' } })
  const packageOptions = { manifestChanges: { provides: ['atom-service'] } }
  assert.deepEqual(await problemsOf(headFiles, { packageOptions, served: { ...DEFAULT_SERVED, [listedDownloadUrl]: listedPackage } }), [])
})

test('conflicts the package agrees with pass', async () => {
  const packageOptions = { manifestChanges: { conflicts: ['listed-plugin'] } }
  assert.deepEqual(await problemsOf(demoAtomFile({ conflicts: ['listed-plugin'] }), { packageOptions }), [])
  assert.deepEqual(await problemsOf(demoAtomFile({ conflicts: [] })), [])
})

test('conflicts that differ from the package are refused', async () => {
  assert.match((await problemsOf(demoAtomFile({ conflicts: ['listed-plugin'] }))).join('\n'), /its package conflicts differ from the atom/)
  const packageOptions = { manifestChanges: { conflicts: ['listed-plugin'] } }
  assert.match((await problemsOf(demoAtomFile(), { packageOptions })).join('\n'), /its package conflicts differ from the atom/)
})

test('conflicts that are not a list of plugin names are refused', async () => {
  assert.match((await problemsOf(demoAtomFile({ conflicts: 'listed-plugin' }))).join('\n'), /conflicts is not a list of plugin names/)
  assert.match((await problemsOf(demoAtomFile({ conflicts: [{ name: 'listed-plugin' }] }))).join('\n'), /conflicts is not a list of plugin names/)
})

test('provides that is not a list of services is refused', async () => {
  assert.match((await problemsOf(demoAtomFile({ provides: 'list-service' }))).join('\n'), /provides is not a list of services/)
})

test('a new atom named like a plugin on a published list is refused', async () => {
  const headFiles = { 'atoms/list-plugin.atom.json': JSON.stringify(demoAtom({ name: 'list-plugin' })) }
  assert.match((await problemsOf(headFiles)).join('\n'), /the name list-plugin is already taken by a plugin on a published list/)
})

test('a service a plugin on a list in the older contents shape provides is refused', async () => {
  const problems = await problemsOf(demoAtomFile({ provides: ['older-list-service'] }))
  assert.match(problems.join('\n'), /provides older-list-service, which another plugin already provides/)
})

test('a published list that cannot be read fails the check', async () => {
  const problems = await problemsOf(demoAtomFile(), { served: { ...DEFAULT_SERVED, [PUBLISHED_LIST_URL]: undefined } })
  assert.match(problems.join('\n'), /lists\/main\.json: the published list cannot be read/)
})

test('an added key the check cannot read is refused, not a crash', async () => {
  const problems = await problemsOf(demoAtomFile(), { submodulePaths: [`keys/${AUTHOR}-publisher.pub.asc`] })
  assert.match(problems.join('\n'), /keys\/someone-publisher\.pub\.asc: the key file cannot be read/)
})

test('a pull request whose fork was deleted is still checked as one from outside', async () => {
  const runCheck = (repoDir, baseSha, headSha) =>
    spawnSync('node', [VERIFY_SCRIPT], {
      cwd: repoDir,
      encoding: 'utf8',
      env: { ...process.env, B3D_BASE_REPO: 'Bespok3d/main-index', B3D_HEAD_REPO: '', B3D_BASE_SHA: baseSha, B3D_HEAD_SHA: headSha, B3D_TARGET_BRANCH: 'dev' },
    })
  const checked = await withSubmissionRepo({ 'README.md': 'docs\n' }, {}, runCheck)
  assert.equal(checked.status, 0, checked.stderr)
  assert.match(checked.stdout, /The submission checks out/)
})
