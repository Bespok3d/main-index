// SPDX-FileCopyrightText: Copyright (C) 2026 unlucio and the Bespok3d contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
// The submission check reads the target branch and the pull request as data, through git only.
import { execFileSync, spawnSync } from 'node:child_process'

const MAX_GIT_OUTPUT_BYTES = 64 * 1024 * 1024

function gitOutput(repoDir, args) {
  return execFileSync('git', args, { cwd: repoDir, encoding: 'utf8', maxBuffer: MAX_GIT_OUTPUT_BYTES })
}

// The text of path at commit, or null when the commit holds no readable file there: none at all, or
// an entry such as a submodule that has no text.
export function fileAt(repoDir, commit, path) {
  const shown = spawnSync('git', ['show', `${commit}:${path}`], { cwd: repoDir, encoding: 'utf8', maxBuffer: MAX_GIT_OUTPUT_BYTES })
  return shown.status === 0 ? shown.stdout : null
}

// The paths of the files directly inside dir at commit.
export function filesIn(repoDir, commit, dir) {
  return gitOutput(repoDir, ['ls-tree', '--name-only', '-z', `${commit}:${dir}`])
    .split('\0')
    .filter((name) => name !== '')
    .map((name) => `${dir}/${name}`)
}

export function changedFiles(repoDir, baseSha, headSha) {
  return gitOutput(repoDir, ['diff', '--name-status', '--no-renames', '-z', `${baseSha}...${headSha}`])
}
