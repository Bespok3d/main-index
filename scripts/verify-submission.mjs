// SPDX-FileCopyrightText: Copyright (C) 2026 unlucio and the Bespok3d contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
// The check a pull request from a fork must pass before a maintainer merges it, and the one a Live
// release of the org's own must pass before its pull request into main merges. It runs from the target
// branch's own code and reads the pull request's files as data with git, never running them, so a
// submission cannot change the check that judges it.
import { importBuilderCore } from './assemble.mjs'
import { accountOfKeyPath, bucketKeyPath, classifyChanges, parseNameStatus } from './submission-files.mjs'
import { atomFormProblem, releaseAccountOf } from './submission-atom.mjs'
import { jsonOrNull } from './json-or-null.mjs'
import { changedFiles, fileAt } from './submission-git.mjs'
import { fetchBytes, packageProblem, publisherKeyFor, solePublicKeyFingerprint } from './submission-package.mjs'
import { listedProviders, serviceProblem } from './submission-services.mjs'
import { LIST_SIGNER_FINGERPRINT } from './list-signer.mjs'
import { withGitHubToken } from './github-api-fetch.mjs'
import { verifyOrgRelease } from './submission-org.mjs'

const NO_PROVIDERS = { atoms: [], listed: [], submitted: [], problems: [] }

function parsedAtom(text) {
  if (text === null) return { atom: null, problem: 'the file cannot be read' }
  const atom = jsonOrNull(text)
  return atom === null ? { atom, problem: 'the file is not valid JSON' } : { atom }
}

function baseAtomAt(context, path) {
  const text = fileAt(context.repoDir, context.baseSha, path)
  return text === null ? null : parsedAtom(text).atom
}

async function releasedPackageProblem(atom, context) {
  const account = releaseAccountOf(atom.download_url)
  const armoredKey = await publisherKeyFor(account, atom.publisher, context)
  if (armoredKey === null) return `no key with fingerprint ${atom.publisher} is published by ${account}`
  const packageBytes = await fetchBytes(atom.download_url, context.fetchImpl)
  if (packageBytes === null) return 'its download_url cannot be downloaded'
  return packageProblem(packageBytes, atom, armoredKey, context.builder)
}

async function atomProblem(path, context) {
  const { atom, problem } = parsedAtom(fileAt(context.repoDir, context.headSha, path))
  if (problem !== undefined) return { problem }
  const baseAtom = baseAtomAt(context, path)
  const formProblem = atomFormProblem(path, atom, baseAtom, context.targetBranch) ?? serviceProblem(atom, baseAtom === null, context.providers, context.builder)
  if (formProblem !== null) return { problem: formProblem }
  const account = releaseAccountOf(atom.download_url).toLowerCase()
  return { problem: await releasedPackageProblem(atom, context), account, publisher: atom.publisher.toLowerCase() }
}

async function checkedAtom(path, context) {
  return { path, ...(await atomProblem(path, context)) }
}

function bucketKeyReader(context, addedKeys) {
  return function bucketKey(account) {
    const path = bucketKeyPath(account)
    return addedKeys.get(path) ?? fileAt(context.repoDir, context.baseSha, path)
  }
}

// An added bucket key is only listed for the account whose released, signed package it checks out.
async function keyProblem(path, armoredKey, checkedAtoms) {
  if (armoredKey === null) return 'the key file cannot be read'
  const fingerprint = await solePublicKeyFingerprint(armoredKey)
  if (fingerprint === null) return 'the key file is not exactly one public key'
  if (fingerprint === LIST_SIGNER_FINGERPRINT) return 'the key file is the Bespok3d list key'
  const account = accountOfKeyPath(path)
  const proven = checkedAtoms.some((checked) => checked.problem === null && checked.account === account && checked.publisher === fingerprint)
  return proven ? null : `no atom in this pull request is released by ${account} and signed with this key`
}

function described(path, problem) {
  return problem === null ? [] : [`${path}: ${problem}`]
}

// Every reason the pull request from baseSha to headSha may not be merged as a submission. Empty when
// it may. `targetBranch` is the branch it goes to. `fetchImpl` and `builder` are passed in so the check
// runs offline in the tests.
export async function verifySubmission({ repoDir, baseSha, headSha, targetBranch, fetchImpl, builder }) {
  const { problems, atomPaths, keyPaths } = classifyChanges(parseNameStatus(changedFiles(repoDir, baseSha, headSha)))
  const addedKeys = new Map(keyPaths.map((path) => [path, fileAt(repoDir, headSha, path)]))
  const context = { repoDir, baseSha, headSha, targetBranch, fetchImpl, builder }
  const providers = atomPaths.length === 0 ? NO_PROVIDERS : await listedProviders(context, atomPaths)
  const sources = { ...context, providers, bucketKey: bucketKeyReader(context, addedKeys) }
  const checkedAtoms = await Promise.all(atomPaths.map((path) => checkedAtom(path, sources)))
  const keyProblems = await Promise.all(keyPaths.map((path) => keyProblem(path, addedKeys.get(path), checkedAtoms)))
  return [
    ...problems,
    ...providers.problems,
    ...checkedAtoms.flatMap((checked) => described(checked.path, checked.problem)),
    ...keyPaths.flatMap((path, position) => described(path, keyProblems[position])),
  ]
}

function requiredEnv(name) {
  const value = process.env[name]
  if (value === undefined || value === '') throw new Error(`${name} is not set`)
  return value
}

function pullRequestFromEnv(builder) {
  return {
    repoDir: process.cwd(),
    baseSha: requiredEnv('B3D_BASE_SHA'),
    headSha: requiredEnv('B3D_HEAD_SHA'),
    targetBranch: requiredEnv('B3D_TARGET_BRANCH'),
    fetchImpl: withGitHubToken(fetch, process.env.GITHUB_TOKEN),
    builder,
  }
}

// B3D_RELEASE_LOGIN is the account MAIN_INDEX_TOKEN belongs to. A branch name proves nothing, since
// that token may name its branch anything, so the account decides. Until the login is set, no pull
// request can show it is not the release token's, and each one into main is held to an org release.
function releaseTokenLogin() {
  const login = (process.env.B3D_RELEASE_LOGIN ?? '').toLowerCase()
  if (login === '') console.error('MAIN_INDEX_TOKEN_LOGIN is not set, so this pull request is checked as an org release.')
  return login
}

function releaseTokenIsInvolved() {
  const releaseLogin = releaseTokenLogin()
  if (releaseLogin === '') return true
  const involvedLogins = [requiredEnv('B3D_PR_AUTHOR'), requiredEnv('B3D_TRIGGERED_BY')]
  return involvedLogins.some((login) => login.toLowerCase() === releaseLogin)
}

function isOrgRelease() {
  return requiredEnv('B3D_TARGET_BRANCH') === 'main' && releaseTokenIsInvolved()
}

// The head repository is empty when the fork it came from has been deleted; that pull request is still
// checked as one from outside. A pull request of this repository into main that the release token
// opened, or whose newest change it made, is an org release: that token may merge it once this is
// green, so it is held to what a release writes. Any other one is maintainer work that a person merges.
async function problemsOfPullRequest() {
  const fromThisRepo = (process.env.B3D_HEAD_REPO ?? '') === requiredEnv('B3D_BASE_REPO')
  if (fromThisRepo && !isOrgRelease()) return null
  const pullRequest = pullRequestFromEnv(await importBuilderCore())
  return fromThisRepo ? verifyOrgRelease(pullRequest) : verifySubmission(pullRequest)
}

async function main() {
  const problems = await problemsOfPullRequest()
  if (problems === null) {
    console.log('The pull request is maintainer work from this repository: no submission to check.')
    return
  }
  problems.forEach((problem) => console.error(problem))
  if (problems.length > 0) process.exit(1)
  console.log('The submission checks out.')
}

if (process.argv[1]?.endsWith('/verify-submission.mjs')) await main()
