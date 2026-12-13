// SPDX-FileCopyrightText: Copyright (C) 2026 unlucio and the Bespok3d contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
// What an atom from a fork must say before its package is even downloaded. The app shows an entry as
// an official Bespok3d plugin when its publisher is not a full fingerprint or is the list key, it
// looks the publisher's key up under the account in download_url, and it shows the author's name
// beside the plugin, so these fields are held here.
import { LIST_SIGNER_FINGERPRINT } from './list-signer.mjs'
import { atomReleaseKind } from './release-kind.mjs'
import { atomNameOfPath } from './submission-files.mjs'
import { isNewerVersion, isReleaseVersion } from './submission-version.mjs'

const FULL_KEY_FINGERPRINT = /^[0-9a-f]{40}$/i
// The two release asset url shapes: the asset API url and the browser url. The account is read from
// the first path segment, so it must be the account the download really comes from.
const RELEASE_URL_SHAPES = [
  /^https:\/\/api\.github\.com\/repos\/([A-Za-z0-9-]+)\/[A-Za-z0-9._-]+\/releases\/assets\/\d+$/,
  /^https:\/\/github\.com\/([A-Za-z0-9-]+)\/[A-Za-z0-9._-]+\/releases\/download\/[^?#]+$/,
]
const ORG_ACCOUNT = 'bespok3d'
// The names the org authors its own plugins under, compared without case, spaces or punctuation.
const ORG_AUTHOR_NAMES = ['bespoked', 'bespok3d']

// A url the download client would rewrite, such as one holding `..` or a backslash, is not the url it
// fetches, so the account in its text could name someone else's release.
function isFetchedAsWritten(downloadUrl) {
  try {
    return new URL(downloadUrl).href === downloadUrl
  } catch {
    return false
  }
}

export function releaseAccountOf(downloadUrl) {
  if (typeof downloadUrl !== 'string' || !isFetchedAsWritten(downloadUrl)) return null
  const match = RELEASE_URL_SHAPES.map((shape) => shape.exec(downloadUrl)).find((found) => found !== null)
  return match === undefined ? null : match[1]
}

function isAtomObject(atom) {
  return atom !== null && typeof atom === 'object' && !Array.isArray(atom)
}

function publisherProblem(atom, baseAtom) {
  if (typeof atom.publisher !== 'string' || !FULL_KEY_FINGERPRINT.test(atom.publisher)) return 'the publisher is not a full key fingerprint'
  if (atom.publisher.toLowerCase() === LIST_SIGNER_FINGERPRINT) return 'the publisher is the Bespok3d list key'
  if (baseAtom !== null && String(baseAtom.publisher).toLowerCase() !== atom.publisher.toLowerCase()) return 'the publisher differs from the one this atom is already listed under'
  return null
}

function versionProblem(atom, baseAtom) {
  if (!isReleaseVersion(atom.version)) return 'the version is not MAJOR.MINOR.PATCH, or that with -pre or -pre.N'
  if (baseAtom !== null && !isNewerVersion(atom.version, baseAtom.version)) return `the version ${atom.version} is not newer than the listed ${baseAtom.version}`
  return null
}

// A Staging build reaches users of the Live index only through main, so it belongs on dev.
function branchProblem(atom, targetBranch) {
  return targetBranch === 'main' && atom.version.includes('-pre') ? 'a Staging version (-pre) goes to dev, the Staging list, not main' : null
}

function authorProblem(atom) {
  if (atom.author === undefined) return null
  if (typeof atom.author !== 'string') return 'the author is not a name'
  const comparedName = atom.author.toLowerCase().replace(/[^a-z0-9]/g, '')
  return ORG_AUTHOR_NAMES.includes(comparedName) ? 'the author is Bespok3d' : null
}

// The app refuses to install a plugin beside one it conflicts with, both ways, by these names.
function conflictsProblem(atom) {
  if (atom.conflicts === undefined) return null
  const isNameList = Array.isArray(atom.conflicts) && atom.conflicts.every((name) => typeof name === 'string')
  return isNameList ? null : 'conflicts is not a list of plugin names'
}

// The app reads the doc and changelog links as text, so any other value breaks the plugin's page.
const LINK_FIELDS = ['doc_url', 'changelog_url']

function linkProblem(atom) {
  const brokenLink = LINK_FIELDS.find((field) => field in atom && typeof atom[field] !== 'string')
  return brokenLink === undefined ? null : `${brokenLink} is not a link`
}

// The index is published with each atom's release kind, which must agree with its version.
function releaseKindProblem(atom) {
  try {
    atomReleaseKind(atom)
    return null
  } catch {
    return 'release_kind is not live, prerelease or draft, or does not match the version'
  }
}

function downloadProblem(atom) {
  const account = releaseAccountOf(atom.download_url)
  if (account === null) return 'download_url is not a GitHub release url'
  if (account.toLowerCase() === ORG_ACCOUNT) return 'download_url is a Bespok3d release'
  return null
}

// Why this atom may not be listed from a fork, or null. `baseAtom` is the atom of the same file on the
// target branch, or null for a new one; `targetBranch` is the branch the pull request goes to.
export function atomFormProblem(path, atom, baseAtom, targetBranch) {
  if (!isAtomObject(atom)) return 'the file is not an atom object'
  const fileName = atomNameOfPath(path)
  if (atom.name !== fileName) return `the atom is named ${atom.name}, not ${fileName} as its file is`
  if (atom.kind !== undefined) return 'only plugins can be submitted; collections and adapters are listed by the org'
  return publisherProblem(atom, baseAtom) ?? versionProblem(atom, baseAtom) ?? branchProblem(atom, targetBranch) ?? authorProblem(atom) ?? conflictsProblem(atom) ?? linkProblem(atom)
    ?? releaseKindProblem(atom) ?? downloadProblem(atom)
}
