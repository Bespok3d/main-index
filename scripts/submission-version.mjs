// SPDX-FileCopyrightText: Copyright (C) 2026 unlucio and the Bespok3d contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
// A listed plugin only moves forward. A pull request that set an atom back to an older release would
// hand every user that release again, so its version must be newer than the one already listed. The
// versions are the ones the release workflow writes: MAJOR.MINOR.PATCH, a Staging build ending -pre or
// -pre.N.
const RELEASE_VERSION = /^(\d+)\.(\d+)\.(\d+)(?:-pre(?:\.([1-9]\d*))?)?$/

// [major, minor, patch, live, pre number], ordered so a live release outranks every Staging build of the
// same number, or null for a version in another form.
function versionRank(version) {
  if (typeof version !== 'string') return null
  const parts = RELEASE_VERSION.exec(version)
  if (parts === null) return null
  const isLive = !version.includes('-pre')
  return [Number(parts[1]), Number(parts[2]), Number(parts[3]), isLive ? 1 : 0, Number(parts[4] ?? 0)]
}

function firstDifference(candidateRank, listedRank) {
  return candidateRank.map((part, position) => part - listedRank[position]).find((difference) => difference !== 0) ?? 0
}

export function isReleaseVersion(version) {
  return versionRank(version) !== null
}

export function isNewerVersion(candidate, listed) {
  const candidateRank = versionRank(candidate)
  const listedRank = versionRank(listed)
  if (candidateRank === null || listedRank === null) return false
  return firstDifference(candidateRank, listedRank) > 0
}
