// SPDX-FileCopyrightText: Copyright (C) 2026 unlucio and the Bespok3d contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
// The check a release of the org's own must pass before it merges into main. A Live release opens its
// pull request with the release token and merges it once this check is green, so a pull request that
// token opened or last changed cannot land anything else: only atoms the org key signed, released by
// the org, and the list references of the org's own repositories.
import { atomNameOfPath, parseNameStatus } from './submission-files.mjs'
import { releaseAccountOf } from './submission-atom.mjs'
import { jsonOrNull } from './json-or-null.mjs'
import { changedFiles, fileAt } from './submission-git.mjs'
import { fetchBytes, packageProblem, solePublicKeyFingerprint } from './submission-package.mjs'
import { isNewerVersion, isReleaseVersion } from './submission-version.mjs'

const LIST_KEY_PATH = 'keys/bespok3d-list.pub.asc'
const ORG_ACCOUNT = 'bespok3d'
const LIST_FILE = /^lists\/([A-Za-z0-9._-]+)\.json$/
// A collection names atoms that are already listed and has no package of its own to check.
const COLLECTION_KIND = 'collection'

function isAddedOrChanged(change) {
  return change.status === 'A' || change.status === 'M'
}

function isOrgReleaseFile(change) {
  return isAddedOrChanged(change) && (atomNameOfPath(change.path) !== null || LIST_FILE.test(change.path))
}

function strayFileProblem(change) {
  return `${change.path}: a release may only add or change atoms/<name>.atom.json and lists/<repo>.json`
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function publisherProblem(atom, baseAtom, listFingerprint) {
  if (String(atom.publisher).toLowerCase() !== listFingerprint) return 'the publisher is not the Bespok3d list key'
  if (baseAtom !== null && String(baseAtom.publisher).toLowerCase() !== listFingerprint) return 'the atom is already listed under another publisher'
  return null
}

function versionProblem(atom, baseAtom) {
  if (!isReleaseVersion(atom.version) || atom.version.includes('-pre')) return 'the version is not a Live MAJOR.MINOR.PATCH'
  if (baseAtom !== null && !isNewerVersion(atom.version, baseAtom.version)) return `the version ${atom.version} is not newer than the listed ${baseAtom.version}`
  return null
}

function atomFormProblem(path, atom, baseAtom, listFingerprint) {
  if (!isPlainObject(atom)) return 'the file is not an atom object'
  const fileName = atomNameOfPath(path)
  if (atom.name !== fileName) return `the atom is named ${atom.name}, not ${fileName} as its file is`
  return publisherProblem(atom, baseAtom, listFingerprint) ?? versionProblem(atom, baseAtom)
}

async function releasedPackageProblem(atom, context) {
  if (releaseAccountOf(atom.download_url)?.toLowerCase() !== ORG_ACCOUNT) return 'download_url is not a Bespok3d release'
  const packageBytes = await fetchBytes(atom.download_url, context.fetchImpl)
  if (packageBytes === null) return 'its download_url cannot be downloaded'
  return packageProblem(packageBytes, atom, context.listKey, context.builder)
}

// A listed atom that cannot be read must not pass as a new one, which skips the publisher and version
// checks against what is listed.
async function atomProblem(path, context) {
  const atom = jsonOrNull(fileAt(context.repoDir, context.headSha, path) ?? '')
  const baseText = fileAt(context.repoDir, context.baseSha, path)
  const baseAtom = baseText === null ? null : jsonOrNull(baseText)
  if (baseText !== null && !isPlainObject(baseAtom)) return 'the listed atom cannot be read'
  const formProblem = atomFormProblem(path, atom, baseAtom, context.listFingerprint)
  if (formProblem !== null) return formProblem
  return atom.kind === COLLECTION_KIND ? null : releasedPackageProblem(atom, context)
}

function expectedListUrl(repoName) {
  return `https://github.com/Bespok3d/${repoName}/releases/latest/download/index.json`
}

// The reference b3-builder writes for a repository's sub-list: its display name and the latest-release
// index.json of the org repository the file is named after.
function listProblem(path, context) {
  const list = jsonOrNull(fileAt(context.repoDir, context.headSha, path) ?? '')
  if (!isPlainObject(list) || Object.keys(list).sort().join() !== 'name,url') return 'the list reference is not exactly { name, url }'
  if (typeof list.name !== 'string' || list.name.trim() === '') return 'the list reference has no name'
  const expectedUrl = expectedListUrl(LIST_FILE.exec(path)[1])
  return String(list.url).toLowerCase() === expectedUrl.toLowerCase() ? null : `the list url is not ${expectedUrl}`
}

async function fileProblem(path, context) {
  return LIST_FILE.test(path) ? listProblem(path, context) : atomProblem(path, context)
}

// Every reason the pull request from baseSha to headSha may not be merged as an org release. Empty when
// it may. The list key is read from the target branch, which list-signer.test.mjs holds to the real one.
// `fetchImpl` and `builder` are passed in so the check runs offline in the tests.
export async function verifyOrgRelease({ repoDir, baseSha, headSha, fetchImpl, builder }) {
  const changes = parseNameStatus(changedFiles(repoDir, baseSha, headSha))
  const releasePaths = changes.filter(isOrgReleaseFile).map((change) => change.path)
  const listKey = fileAt(repoDir, baseSha, LIST_KEY_PATH)
  const context = { repoDir, baseSha, headSha, fetchImpl, builder, listKey, listFingerprint: await solePublicKeyFingerprint(listKey) }
  const problems = await Promise.all(releasePaths.map((path) => fileProblem(path, context)))
  return [
    ...changes.filter((change) => !isOrgReleaseFile(change)).map(strayFileProblem),
    ...releasePaths.flatMap((path, position) => (problems[position] === null ? [] : [`${path}: ${problems[position]}`])),
  ]
}
