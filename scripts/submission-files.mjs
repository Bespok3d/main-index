// SPDX-FileCopyrightText: Copyright (C) 2026 unlucio and the Bespok3d contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
// Which files a pull request from a fork may carry. The register-atoms action writes only
// atoms/<name>.atom.json and, on a first submission, the contributor's key bucket file. A submission
// that also changes anything else could hide a change to the code that assembles the index, so it is
// refused, and a maintainer reviews such a change on its own.
const ATOM_FILE = /^atoms\/([a-zA-Z0-9][a-zA-Z0-9._-]*)\.atom\.json$/
const BUCKET_KEY_FILE = /^keys\/([a-z0-9-]+)-publisher\.pub\.asc$/
const PUBLISHED_FILE = /^(lists\/|index\.json(\.sig)?$)/
const SUBMISSION_AREA = /^(atoms|keys)\//

// `git diff --name-status --no-renames -z` output as [{ status, path }].
export function parseNameStatus(diffOutput) {
  const fields = diffOutput.split('\0').filter((field) => field !== '')
  return fields.flatMap((field, position) => (position % 2 === 0 ? [{ status: field, path: fields[position + 1] }] : []))
}

export function atomNameOfPath(path) {
  return ATOM_FILE.exec(path)?.[1] ?? null
}

export function bucketKeyPath(account) {
  return `keys/${account}-publisher.pub.asc`
}

export function accountOfKeyPath(path) {
  return BUCKET_KEY_FILE.exec(path)?.[1] ?? null
}

function isSubmittedAtom(change) {
  return ATOM_FILE.test(change.path) && (change.status === 'A' || change.status === 'M')
}

function isAddedBucketKey(change) {
  return BUCKET_KEY_FILE.test(change.path) && change.status === 'A'
}

function publishedFileProblem(change) {
  return `${change.path}: a pull request from a fork cannot change the published lists or the signed index`
}

function strayFileProblem(change) {
  return `${change.path}: an atom submission may only add or change atoms/<name>.atom.json and add keys/<account>-publisher.pub.asc`
}

// The problems with the set of files, plus the atoms and keys to check one by one. A change to the
// published lists or the signed index is refused on every pull request from a fork. Beyond that, a pull
// request that touches neither atoms/ nor keys/ is not a submission and gets the ordinary review.
export function classifyChanges(changes) {
  const published = changes.filter((change) => PUBLISHED_FILE.test(change.path))
  const submits = changes.some((change) => SUBMISSION_AREA.test(change.path))
  const strays = submits ? changes.filter((change) => !PUBLISHED_FILE.test(change.path) && !isSubmittedAtom(change) && !isAddedBucketKey(change)) : []
  return {
    problems: [...published.map(publishedFileProblem), ...strays.map(strayFileProblem)],
    atomPaths: changes.filter(isSubmittedAtom).map((change) => change.path),
    keyPaths: changes.filter(isAddedBucketKey).map((change) => change.path),
  }
}
