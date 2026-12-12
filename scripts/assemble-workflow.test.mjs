// SPDX-FileCopyrightText: Copyright (C) 2026 unlucio and the Bespok3d contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
// The assembly workflow is the only thing that turns updated atoms into the index.json the app reads,
// so the two ways it can silently stop doing that are guarded here rather than discovered as a 404 in
// the store: watching a branch the atoms never land on, and resyncing a rejected push to a hardcoded
// branch that is not the one being assembled.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..')
const workflow = readFileSync(join(repoRoot, '.github/workflows/assemble.yml'), 'utf-8')
const registerAtoms = readFileSync(join(repoRoot, '.github/actions/register-atoms/action.yml'), 'utf-8')
const prospectiveWorkflow = readFileSync(join(repoRoot, '.github/workflows/pr-assemble.yml'), 'utf-8')

function pushBranches() {
  const match = workflow.match(/^\s*branches:\s*\[([^\]]*)\]/m)
  assert.ok(match, 'assemble.yml declares no push branches')

  return match[1].split(',').map((branch) => branch.trim())
}

// The branch a plugin's release job puts its atom on, read off the action that puts it there, so the
// two halves of one mechanism cannot drift apart: teaching register-atoms a different branch without
// teaching assembly the same one is what leaves index.json frozen while atoms keep arriving.
test('assembly watches Live and candidate atom branches', () => {
  assert.deepEqual(pushBranches(), ['main', 'dev'])
  assert.match(registerAtoms, /index_branch=dev/)
  assert.match(registerAtoms, /\[ "\$B3D_RELEASE_KIND" = live \] && index_branch=main/)
  assert.match(registerAtoms, /git clone --branch "\$index_branch"/)
  assert.match(registerAtoms, /gh pr create --repo Bespok3d\/main-index --base dev/)
  assert.match(registerAtoms, /git pull --rebase --no-edit origin "\$index_branch"/)
})

test('pull requests to dev and main validate prospective assembly with the npm builder', () => {
  assert.match(prospectiveWorkflow, /pull_request:\n\s+branches: \[dev, main\]/)
  assert.match(prospectiveWorkflow, /node-version: '26'/)
  assert.match(prospectiveWorkflow, /run: npm install/)
  assert.doesNotMatch(prospectiveWorkflow, /b3-builder\/\.github\/actions\/core/)
  assert.match(prospectiveWorkflow, /env -u REGISTRY_SIGNING_KEY node scripts\/assemble\.mjs/)
  assert.match(prospectiveWorkflow, /test -s index\.json/)
  assert.doesNotMatch(prospectiveWorkflow, /(?:prerelease|draft)-index\.json/)
  assert.match(workflow, /git add -f index\.json index\.json\.sig\s/)
})

test('a rejected push resyncs to the branch being assembled, not a hardcoded main', () => {
  assert.match(workflow, /git reset --hard "origin\/\$GITHUB_REF_NAME"/)
  assert.doesNotMatch(workflow, /git reset --hard origin\/main/)
})

test('prospective assembly runs without secrets or publication', () => {
  assert.match(prospectiveWorkflow, /permissions:\n\s+contents: read/)
  assert.doesNotMatch(prospectiveWorkflow, /secrets\.|contributor-token|gh pr create|git push|verify-index|REGISTRY_SIGNING_KEY: \$\{\{/)
})
